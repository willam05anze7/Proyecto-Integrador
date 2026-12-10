from datetime import date, datetime, timedelta, timezone
from types import SimpleNamespace
from unittest import TestCase
from unittest.mock import Mock, patch

from fastapi.testclient import TestClient

from app.api.dependencies import get_authenticated_profile
from app.main import app
from app.models.delivery import ReservationForHandover
from app.models.user import UserProfile
from app.repositories.customer_repository import CustomerRepository
from app.repositories.handover_adapters import HandoverAdapters
from app.services.customer_service import CustomerService
from app.services.delivery_checks import customer_checks


class CustomerIntegrationTests(TestCase):
    def test_scope_and_deferred_sections_in_history(self):
        repository = Mock()
        repository.history_rentals.return_value = [{"id_alquiler": 3}]
        history = CustomerService(repository).history(12, 7)
        repository.history_rentals.assert_called_once_with(12, 7, 100)
        self.assertEqual(history.alquileres, [{"id_alquiler": 3}])
        self.assertIsNone(history.facturas)
        self.assertIn("garantias", history.no_disponible)

    def test_repository_history_filters_by_branch_in_database(self):
        db = Mock()
        CustomerRepository(db).history_rentals(12, 7, 10)
        query = db.table.return_value.select.return_value
        query.eq.assert_called_once_with("reserva.id_cliente", 12)
        query.eq.return_value.eq.assert_called_once_with("id_sucursal", 7)

    def test_expired_and_unverified_licenses(self):
        repository = Mock()
        repository.get.return_value = SimpleNamespace(
            estado="activo", fecha_nacimiento=date(1990, 1, 1), numero_licencia="LIC",
            vencimiento_licencia=date(2028, 1, 1),
        )
        repository.get_category_min_experience.return_value = 2
        service = CustomerService(repository)
        self.assertFalse(service.check_eligibility(1, 2, date(2028, 1, 2)).elegible)
        # Sin fecha de expedición la experiencia no es verificable.
        prospective = service.check_eligibility(1, 2, date(2027, 1, 2))
        self.assertFalse(prospective.elegible)
        self.assertFalse(prospective.verificable)
        # Con expedición: la categoría exige 2 años antes de la recogida.
        repository.get.return_value.fecha_expedicion_licencia = date(2025, 1, 1)
        self.assertTrue(service.check_eligibility(1, 2, date(2027, 1, 5), rental_start=date(2027, 1, 2)).elegible)
        short = service.check_eligibility(1, 2, date(2026, 12, 30), rental_start=date(2026, 12, 28))
        self.assertFalse(short.elegible)
        self.assertTrue(short.verificable)
        # Mínimo de 1 año aunque la categoría pida 0.
        repository.get_category_min_experience.return_value = 0
        repository.get.return_value.fecha_expedicion_licencia = "2026-06-01"
        self.assertFalse(service.check_eligibility(1, 2, date(2027, 1, 2), rental_start=date(2027, 1, 1)).elegible)
        self.assertTrue(service.check_eligibility(1, 2, date(2027, 6, 3), rental_start=date(2027, 6, 1)).elegible)

    def test_handover_uses_declared_customer_without_approving_roster(self):
        adapter = HandoverAdapters(Mock(), actor=11, branch=7)
        start = datetime(2027, 1, 1, tzinfo=timezone.utc)
        booking = ReservationForHandover(1, "r1", "confirmada", 2, 3, 4, start, start + timedelta(days=2), 7, 7, "r1")
        row = SimpleNamespace(id_cliente=2, estado="bloqueado", numero_licencia="LIC",
                              fecha_nacimiento=date(1990, 1, 1), vencimiento_licencia=date(2026, 12, 1))
        with patch.object(adapter, "_read", return_value=None), patch(
            "app.repositories.handover_adapters.CustomerRepository"
        ) as repository:
            repository.return_value.get.return_value = row
            eligibility = adapter.eligibility(booking)
        checks = {check.code: check.status for check in customer_checks(booking, eligibility)}
        self.assertEqual(checks["cliente_habilitado"], "incumplido")
        self.assertEqual(checks["vigencia_licencia"], "incumplido")
        self.assertEqual(checks["documentos"], "no_verificable")
        self.assertEqual(checks["antiguedad_licencia"], "no_verificable")

    def test_profile_patch_requires_web_origin(self):
        app.dependency_overrides[get_authenticated_profile] = lambda: UserProfile(
            7, "Cliente", "example@example.test", "cliente", "activo",
        )
        try:
            with TestClient(app) as client:
                response = client.patch("/api/v1/customers/me", json={"nombre": "Ana"})
            self.assertEqual(response.status_code, 403)
        finally:
            app.dependency_overrides.pop(get_authenticated_profile, None)
