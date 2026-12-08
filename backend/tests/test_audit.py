from datetime import datetime, timezone
from unittest import TestCase
from unittest.mock import Mock

from fastapi.testclient import TestClient
from postgrest.exceptions import APIError

from app.api.audit_dependencies import get_optional_audit
from app.api.dependencies import get_authenticated_profile
from app.main import app
from app.models.audit import AuditEvent
from app.models.user import UserProfile
from app.repositories.audit_repository import AuditRepository
from app.services.audit_service import AuditService


class AuditTests(TestCase):
    def setUp(self):
        self.repo = Mock(spec=AuditRepository)
        self.audit = AuditService(self.repo)
        self.role = "Administrador"
        self.previous = app.dependency_overrides.copy()
        app.dependency_overrides[get_optional_audit] = lambda: self.audit
        app.dependency_overrides[get_authenticated_profile] = lambda: UserProfile(
            8, "Sintético", "audit@example.test", "empleado", "activo", self.role, "Centro",
        )
        self.addCleanup(self.restore)
        self.client = TestClient(app)
        self.addCleanup(self.client.close)

    def restore(self):
        app.dependency_overrides.clear()
        app.dependency_overrides.update(self.previous)

    def test_write_filters_secrets_and_keeps_operational_diffs(self):
        event = AuditEvent(
            "employees", "assign_role", "success", "empleado", 8, "empleado", 11,
            {"id_rol": 3, "refresh_token": "secret"}, {"id_rol": 4, "password": "secret"},
        )
        self.assertTrue(self.audit.record(event))
        sent, _ = self.repo.append.call_args.args
        self.assertEqual((sent["before"], sent["after"]), ({"id_rol": 3}, {"id_rol": 4}))
        self.repo.append.side_effect = APIError({"code": "42P01", "message": "missing table"})
        self.assertFalse(self.audit.record(event))

    def test_configuration_audit_keeps_allowed_diffs_and_omits_contact_data(self):
        event = AuditEvent("branches", "replace_schedules", "success", "empleado", 8, "sucursal", 2,
                           {"horarios": []},
                           {"telefono": "12345", "horarios": [
                               {"dia_semana": 1, "hora_apertura": "08:00", "hora_cierre": "12:00",
                                "cerrado": False, "password": "secret"},
                           ]})
        self.assertTrue(self.audit.record(event))
        sent, _ = self.repo.append.call_args.args
        self.assertEqual(sent["before"], {"horarios": []})
        self.assertNotIn("telefono", sent["after"])
        self.assertNotIn("password", sent["after"]["horarios"][0])

    def test_admin_read_filters_validation_and_append_only_routes(self):
        self.repo.list.return_value = [dict(
            id="60c8bc13-6cc2-47d9-bd8b-709bba64ca25", occurred_at=datetime.now(timezone.utc), module="employees", action="assign_role",
            result="success", actor_kind="empleado", actor_id=8, entity_kind="empleado",
            entity_id=11, before={"id_rol": 3, "password": "secret"}, after={"id_rol": 4},
        )]
        path = "/api/v1/audit-events"
        result = self.client.get(path, params={"actor_id": 8, "action": "assign_role", "limit": 5})
        self.assertEqual(result.status_code, 200, result.text)
        self.assertEqual(self.repo.list.call_args.args[0].actor_id, 8)
        self.assertNotIn("secret", result.text)
        self.assertEqual(self.client.get(path, params={"limit": 101}).status_code, 422)
        for method in ("POST", "PATCH", "DELETE"):
            self.assertEqual(self.client.request(method, path).status_code, 405)
        self.repo.list.side_effect = APIError({"code": "42P01", "message": "missing table"})
        self.assertEqual(self.client.get(path).status_code, 503)
        self.role = "Cajero"
        self.assertEqual(self.client.get(path).status_code, 403)
        self.assertEqual(self.repo.append.call_args.args[0]["result"], "denied")
