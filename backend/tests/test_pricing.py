from dataclasses import replace
from decimal import Decimal
from unittest import TestCase
from unittest.mock import Mock, call
from uuid import UUID

from app.models.finance import advance_required
from app.models.pricing import PricingConflictError, PricingRuleError
from app.models.user import UserProfile
from app.schemas.pricing import QuoteInput
from app.services.authorization import allows
from app.services.pricing_service import PricingService


class PricingServiceTests(TestCase):
    def test_advance_uses_the_next_cent_only_when_needed(self):
        for total, required in [
            ("100.00", "30.00"), ("100.01", "30.01"),
            ("857.25", "257.18"), ("1500.00", "450.00"),
        ]:
            with self.subTest(total=total):
                self.assertEqual(str(advance_required(Decimal(total))), required)

    def setUp(self):
        self.repository = Mock()
        self.repository.vehicle_pricing.return_value = {
            "id_vehiculo": 4,
            "id_categoria": 2,
            "monto_garantia": "900.00",
            "rates": {"tarifa_dia": "100.00", "tarifa_semana": "600.00", "tarifa_mes": "2000.00"},
            "category_name": "SUV",
        }
        self.repository.season_for_date.return_value = [{
            "id_temporada": 1, "nombre": "Alta", "fecha_inicio": "2027-01-01",
            "fecha_fin": "2027-01-31", "porcentaje_incremento": "10",
        }]
        self.repository.extras.return_value = [{"id_extra": 3, "nombre": "GPS", "costo_unitario": "40.00"}]
        self.repository.mileage_plan.return_value = {
            "id": "ef8c31e6-433c-40ee-b1f6-f90af98d8a8b", "nombre": "Estándar",
            "kilometros_diarios": 100, "costo_diario": "5.00", "costo_kilometro_adicional": "1.25",
            "activo": True,
        }
        self.service = PricingService(self.repository)

    def quote_input(self, **changes):
        data = {
            "id_vehiculo": 4,
            "fecha_inicio": "2027-01-01T10:00:00",
            "fecha_fin": "2027-01-09T10:00:00",
            "extras": [{"id_extra": 3, "cantidad": 2}],
            "id_plan_kilometraje": "ef8c31e6-433c-40ee-b1f6-f90af98d8a8b",
            "kilometros_estimados": 850,
        }
        return QuoteInput.model_validate(data | changes)

    def test_quote_uses_category_rates_season_extras_and_kilometer_plan_with_decimal_math(self):
        quote = self.service.quote(self.quote_input())
        self.assertEqual(quote.days, 8)
        self.assertEqual(quote.base, Decimal("700.00"))
        self.assertEqual(quote.season, Decimal("70.00"))
        self.assertEqual(quote.extras, Decimal("80.00"))
        self.assertEqual(quote.mileage_plan, Decimal("40.00"))
        self.assertEqual(quote.excess_kilometers, Decimal("62.50"))
        self.assertEqual(quote.subtotal, Decimal("952.50"))
        self.assertEqual(quote.guarantee, Decimal("900.00"))
        self.assertEqual(quote.fingerprint, self.service.quote(self.quote_input()).fingerprint)
        self.assertEqual(
            self.repository.season_for_date.call_args_list,
            [call("2027-01-01"), call("2027-01-01")],
        )

    def test_quote_applies_exact_cashier_limit_and_rejects_unapproved_larger_discount(self):
        quote = self.service.quote(self.quote_input(), actor_id=22, actor_role="billing",
                                   discount_percent=Decimal("10"))
        self.assertEqual(quote.discount, Decimal("95.25"))
        self.assertEqual(quote.total, Decimal("857.25"))
        self.assertEqual(quote.advance, Decimal("257.18"))
        with self.assertRaises(PricingRuleError):
            self.service.quote(self.quote_input(), actor_id=22, actor_role="billing",
                               discount_percent=Decimal("10.01"))
        with self.assertRaises(PricingRuleError):
            self.service.quote(self.quote_input(), actor_id=22, actor_role="counter",
                               discount_percent=Decimal("5"))

    def test_approved_discount_is_bound_to_requester_and_exact_quote(self):
        request_id = UUID("cf6a6038-55e8-4908-9d6d-04f485785f4a")
        basis = self.service._quote_basis(self.quote_input())
        self.repository.discount_request.return_value = {
            "id": str(request_id), "solicitante": 22, "porcentaje": "15.00",
            "subtotal": str(basis.subtotal), "huella_cotizacion": basis.fingerprint,
            "estado": "aprobada",
        }
        quote = self.service.quote(
            self.quote_input(), actor_id=22, actor_role="counter",
            discount_request_id=request_id,
        )
        self.assertEqual(quote.discount, Decimal("142.88"))
        self.assertEqual(quote.total, Decimal("809.62"))
        self.assertEqual(quote.discount_request_id, request_id)
        self.repository.discount_request.return_value["huella_cotizacion"] = "0" * 64
        with self.assertRaises(PricingConflictError):
            self.service.quote(
                self.quote_input(), actor_id=22, actor_role="counter",
                discount_request_id=request_id,
            )

    def test_season_overlap_and_missing_category_rate_fail_explicitly(self):
        self.repository.season_for_date.return_value = [
            {"nombre": "A", "porcentaje_incremento": "5"},
            {"nombre": "B", "porcentaje_incremento": "10"},
        ]
        with self.assertRaises(PricingConflictError):
            self.service.quote(self.quote_input())
        self.repository.season_for_date.return_value = []
        self.repository.vehicle_pricing.return_value["rates"] = None
        with self.assertRaises(PricingRuleError):
            self.service.quote(self.quote_input())

    def test_role_permissions_restrict_pricing_and_discount_approval(self):
        base = UserProfile(22, "Empleado", "staff@example.test", "empleado", "activo", "Cajero", "Centro")
        self.assertTrue(allows(base, "pricing", "read"))
        self.assertTrue(allows(base, "pricing", "discount"))
        self.assertFalse(allows(base, "pricing", "edit"))
        self.assertFalse(allows(base, "pricing", "approve_discount"))
        seller = replace(base, rol="Vendedor")
        self.assertTrue(allows(seller, "pricing", "request_discount"))
        self.assertFalse(allows(seller, "pricing", "edit"))
        self.assertFalse(allows(replace(base, estado="inactivo"), "pricing", "discount"))
