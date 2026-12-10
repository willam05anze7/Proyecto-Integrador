from datetime import datetime, timedelta
from decimal import Decimal
from types import SimpleNamespace
from unittest import TestCase
from unittest.mock import Mock
from uuid import uuid4

from fastapi import FastAPI
from fastapi.testclient import TestClient

from app.api.audit_dependencies import get_optional_audit
from app.api.dependencies import get_auth_service
from app.api.routes import reservations
from app.core.security import SESSION_COOKIE_NAME
from app.models.pricing import QuoteLine
from app.models.reservation import ReservationConflict
from app.models.user import UserProfile
from app.schemas.reservation import ReservationCreate
from app.services.pricing_service import ADVANCE_RATE, LA_PAZ
from app.services.reservation_service import ReservationService


def period():
    start = (datetime.now(LA_PAZ) + timedelta(days=3)).replace(microsecond=0)
    return {"fecha_inicio": start.isoformat(), "fecha_fin": (start + timedelta(hours=5)).isoformat()}


class ReservationServiceTests(TestCase):
    def setUp(self):
        self.repo = Mock()
        self.repo.lookup.side_effect = [None, {"id_categoria": 6, "cliente_revision": "100"}]
        self.customers = Mock()
        self.customers.check_eligibility.return_value = SimpleNamespace(elegible=True)
        self.pricing = Mock()
        quote = self.pricing.quote.return_value
        quote.fingerprint = "a" * 64
        quote.reservation_fingerprint = quote.fingerprint
        quote.season_id = 3
        quote.as_response.return_value = {
            "total": Decimal("100"), "advance": Decimal("30"), "fingerprint": quote.fingerprint, "lines": [],
            "reservation_fingerprint": quote.reservation_fingerprint,
        }
        quote.lines = [QuoteLine("Extra", 2, Decimal("4.00"), Decimal("8.00"), 2)]
        quote.daily_km = quote.excess_km_rate = None
        self.service = ReservationService(self.repo, self.customers, self.pricing)
        self.profile = UserProfile(7, "Cliente", "cliente@example.invalid", "cliente", "activo")
        self.request = ReservationCreate(
            **period(), id_vehiculo=4, clave=uuid4(), huella_cotizacion="a" * 64,
            terminos_aceptados=True, version_terminos="v1",
            extras=[{"id_extra": 2, "cantidad": 2}],
        )

    def test_uses_customer_and_pricing_services_and_only_trusted_amounts(self):
        self.service.create(self.profile, self.request, mobile=True)
        self.customers.check_eligibility.assert_called_once_with(
            7, 6, self.request.fecha_fin.date(), rental_start=self.request.fecha_inicio.date())
        self.pricing.quote.assert_called_once()
        args, values = self.repo.write.call_args
        self.assertEqual(args, (self.profile, "create"))
        self.assertEqual(values["id_cliente"], 7)
        self.assertEqual(values["canal"], "movil")
        self.assertEqual(values["id_temporada"], 3)
        self.assertEqual(values["extras_cotizados"], [{"id_extra": 2, "cantidad": 2, "precio_cobrado": "4.00"}])
        self.assertEqual(values["cotizacion"]["advance"], "30")
        self.assertEqual(ADVANCE_RATE, Decimal("0.30"))

    def test_quote_change_does_not_write(self):
        self.pricing.quote.return_value.reservation_fingerprint = "b" * 64
        with self.assertRaises(ReservationConflict):
            self.service.create(self.profile, self.request, mobile=False)
        self.repo.write.assert_not_called()

    def test_ineligible_customer_does_not_write(self):
        self.customers.check_eligibility.return_value = SimpleNamespace(elegible=False, motivo="Licencia vencida")
        with self.assertRaisesRegex(ReservationConflict, "Licencia vencida"):
            self.service.create(self.profile, self.request, mobile=False)
        self.repo.write.assert_not_called()
        self.pricing.quote.assert_not_called()

    def test_retries_retrieve_the_reservation_before_checking_tariffs_or_dates_again(self):
        self.repo.lookup.side_effect = [{"id_reserva": 1}]
        self.assertEqual(self.service.create(self.profile, self.request, mobile=False), {"id_reserva": 1})
        self.pricing.quote.assert_not_called()


class ReservationHTTPTests(TestCase):
    def setUp(self):
        app = FastAPI()
        app.include_router(reservations.router)
        self.repo = Mock()
        self.auth = Mock()
        self.service = Mock()
        app.dependency_overrides[reservations.repository] = lambda: self.repo
        app.dependency_overrides[reservations.service] = lambda: self.service
        app.dependency_overrides[get_auth_service] = lambda: self.auth
        app.dependency_overrides[get_optional_audit] = lambda: None
        app.dependency_overrides[reservations.require_writes] = lambda: None
        self.client = TestClient(app)

    def test_public_availability_accepts_filters_and_converts_timezone(self):
        self.repo.availability.return_value = [2]
        response = self.client.get("/reservations/availability", params={
            **period(), "id_vehiculo": 2, "id_sucursal": 7,
        })
        self.assertEqual(response.status_code, 200, response.text)
        self.assertEqual(response.json(), [2])
        self.assertEqual(self.repo.availability.call_args.kwargs["p_vehicle"], 2)
        self.assertNotIn("-04:00", self.repo.availability.call_args.kwargs["p_start"])

    def test_unauthenticated_read_rejected(self):
        self.assertEqual(self.client.get("/reservations").status_code, 401)
        self.service.list.assert_not_called()

    def test_mobile_uses_verified_customer_access_token(self):
        self.auth.get_access_token_profile.return_value = UserProfile(
            7, "Cliente", "cliente@example.invalid", "cliente", "activo",
        )
        self.service.list.return_value = []
        response = self.client.get("/reservations", headers={"Authorization": "Bearer test-token"})
        self.assertEqual(response.status_code, 200)
        self.auth.get_access_token_profile.assert_called_once_with("test-token")
        self.auth.get_profile.assert_not_called()

    def test_qr_payment_verifies_advance_for_the_customer(self):
        from postgrest.exceptions import APIError
        self.client.app.dependency_overrides[reservations.require_qr_payments] = lambda: None
        self.client.cookies.set(SESSION_COOKIE_NAME, "session")
        self.auth.get_profile.return_value = UserProfile(3, "Cliente", "c@example.invalid", "cliente", "activo")
        key = str(uuid4())
        self.repo.qr_payment.return_value = {
            "ok": True, "concept": "adelanto", "already": False, "reservation_id": 44,
            "reservation_state": "confirmada", "message": "Pago verificado. La reserva quedó confirmada.",
            "amount": "348.00", "currency": "BOB",
        }
        origin = {"Origin": "http://localhost:3000"}
        response = self.client.post("/reservations/44/qr-payment",
                                    json={"concepto": "adelanto", "clave": key}, headers=origin)
        self.assertEqual(response.status_code, 200, response.text)
        self.assertEqual(response.json()["reservation_state"], "confirmada")
        self.repo.qr_payment.assert_called_once()
        self.assertEqual(self.repo.qr_payment.call_args.args[1:], (44, "adelanto", key, "qr"))
        cash = self.client.post("/reservations/44/qr-payment",
                                json={"concepto": "adelanto", "clave": key, "metodo": "efectivo"}, headers=origin)
        self.assertEqual(cash.status_code, 403)
        self.repo.qr_payment.assert_called_once()

        self.repo.qr_payment.side_effect = APIError({
            "code": "QR403", "message": "La garantía se paga en la sucursal, con el cajero."})
        response = self.client.post("/reservations/44/qr-payment",
                                    json={"concepto": "garantia", "clave": key}, headers=origin)
        self.assertEqual(response.status_code, 403)
        self.assertIn("cajero", response.json()["detail"])
        self.assertEqual(self.client.post("/reservations/44/qr-payment", json={"concepto": "otro", "clave": key},
                                          headers=origin).status_code, 422)

    def test_rental_close_collects_then_settles_only_after_return(self):
        self.client.app.dependency_overrides[reservations.require_qr_payments] = lambda: None
        self.client.cookies.set(SESSION_COOKIE_NAME, "session")
        origin = {"Origin": "http://localhost:3000"}
        body = {"clave": str(uuid4()), "metodo": "efectivo", "modo": "descontar",
                "cargos": {str(uuid4()): "0"}}
        self.auth.get_profile.return_value = UserProfile(3, "Cliente", "c@example.invalid", "cliente", "activo")
        self.assertEqual(self.client.post("/reservations/47/close", json=body, headers=origin).status_code, 403)
        self.repo.close_collect.assert_not_called()

        self.auth.get_profile.return_value = UserProfile(7, "Caja", "caja@example.invalid", "empleado", "activo")
        self.repo.close_collect.return_value = {"ok": True, "paid": [{"kind": "final", "amount": "542.50"}]}
        self.repo.close_view.return_value = {"return_registered": False, "settled": False}
        response = self.client.post("/reservations/47/close", json=body, headers=origin)
        self.assertEqual(response.status_code, 200, response.text)
        self.assertFalse(response.json()["closed"])
        self.repo.close_settle.assert_not_called()

        self.repo.close_view.return_value = {"return_registered": True, "settled": False}
        invoice = {"invoice_id": 9, "total": "802.50", "currency": "BOB", "issued_at": "2026-12-10T12:00:00Z", "customer_id": 3}
        self.repo.close_settle.return_value = {"message": "Alquiler cerrado.", "returned": "660.00", "deducted": "140.00",
                                               "credit_amount": "0", "invoice": invoice}
        response = self.client.post("/reservations/47/close", json=body, headers=origin)
        self.assertTrue(response.json()["closed"])
        self.assertEqual(response.json()["returned"], "660.00")
        self.assertEqual(response.json()["invoice"], invoice)
        self.assertEqual(self.client.post("/reservations/47/close", json={**body, "cargos": {str(uuid4()): "-5"}},
                                          headers=origin).status_code, 422)

    def test_counter_sends_reservation_notice_and_customers_cannot(self):
        self.client.cookies.set(SESSION_COOKIE_NAME, "session")
        origin = {"Origin": "http://localhost:3000"}
        self.auth.get_profile.return_value = UserProfile(3, "Cliente", "c@example.invalid", "cliente", "activo")
        self.assertEqual(self.client.post("/reservations/44/notify", json={"tipo": "pickup_reminder"},
                                          headers=origin).status_code, 403)
        self.repo.send_notice.assert_not_called()

        self.auth.get_profile.return_value = UserProfile(8, "Mostrador", "m@example.invalid", "empleado", "activo")
        self.repo.send_notice.return_value = {"sent": True, "notice_id": str(uuid4()), "kind": "pickup_reminder",
                                              "reservation_id": 44}
        response = self.client.post("/reservations/44/notify", json={"tipo": "pickup_reminder"}, headers=origin)
        self.assertEqual(response.status_code, 200, response.text)
        self.assertTrue(response.json()["sent"])
        self.assertEqual(self.repo.send_notice.call_args.args[1:], (44, "pickup_reminder"))
        self.assertEqual(self.client.post("/reservations/44/notify", json={"tipo": "spam"},
                                          headers=origin).status_code, 422)

    def test_publishing_terms_requires_admin_and_a_valid_web_origin(self):
        self.client.cookies.set(SESSION_COOKIE_NAME, "session")
        terms = {"version": "2026-12", "text": "Texto de la versión"}
        self.repo.publish_terms.return_value = terms
        url = "/reservations/terms"
        self.auth.get_profile.return_value = UserProfile(
            7, "Vendedor", "seller@example.invalid", "empleado", "activo", "Vendedor",
        )
        origin = {"Origin": "http://localhost:3000"}
        self.assertEqual(self.client.post(url, json=terms, headers=origin).status_code, 403)
        self.auth.get_profile.return_value = UserProfile(
            9, "Administrador", "owner@example.invalid", "empleado", "activo", "Administrador",
        )
        self.assertEqual(self.client.post(url, json=terms).status_code, 403)
        self.repo.publish_terms.assert_not_called()

        result = self.client.post(url, json={**terms, "recargo_diario_joven": "15.50"}, headers=origin)
        self.assertEqual(result.status_code, 201, result.text)
        self.assertEqual(result.json(), terms)
        self.repo.publish_terms.assert_called_once_with(9, **terms, recargo_diario_joven="15.50")
