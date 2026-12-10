from dataclasses import replace
from types import SimpleNamespace
from unittest import TestCase
from unittest.mock import Mock, patch

from fastapi.testclient import TestClient
from postgrest.exceptions import APIError

from app.api.audit_dependencies import get_optional_audit
from app.api.configuration_dependencies import get_branch_service, get_category_service
from app.api.dependencies import get_auth_service, get_authenticated_profile
from app.core.supabase_auth import InvalidIdentityError
from app.main import app
from app.models.user import UserProfile
from app.repositories.branch_repository import BranchRepository
from app.repositories.category_repository import CategoryRepository
from app.services.branch_service import BranchService
from app.services.category_service import CategoryService

ORIGIN = "https://example.test"
BRANCHES = "/api/v1/branches"
CATEGORIES = "/api/v1/categories"
CATEGORY = {"id_categoria": 5, "nombre": "Categoría de prueba", "experiencia_minima_anos": 0}
BRANCH = dict(id_sucursal=2, nombre="Centro", direccion="Dirección de prueba",
              horario_atencion="Texto histórico", telefonos=[], horarios=[])
PHONE = dict(id_telefono=7, id_sucursal=2, telefono="(02) 234-5678")


class ConfigurationTests(TestCase):
    def setUp(self):
        self.repository = Mock(spec=BranchRepository)
        self.repository.list.return_value = [BRANCH]
        self.repository.get.return_value = BRANCH
        self.repository.write.return_value = BRANCH
        self.categories = Mock(spec=CategoryRepository)
        self.categories.list.return_value = [CATEGORY]
        self.categories.get.return_value = CATEGORY
        self.categories.write.return_value = CATEGORY
        self.profile = UserProfile(15, "Persona de prueba", "test@example.test", "empleado", "activo", "Administrador", "Centro")
        self.settings = SimpleNamespace(configuration_writes_enabled=True, audit_enabled=True, frontend_origins=[ORIGIN])
        self.previous = app.dependency_overrides.copy()
        app.dependency_overrides.update({
            get_authenticated_profile: lambda: self.profile,
            get_optional_audit: lambda: None,
            get_branch_service: lambda: BranchService(self.repository),
            get_category_service: lambda: CategoryService(self.categories),
        })
        self.addCleanup(self.restore)
        for module in ("app.api.dependencies", "app.api.configuration_dependencies"):
            self.enterContext(patch(f"{module}.get_settings", return_value=self.settings))
        self.client = TestClient(app, base_url=ORIGIN, headers={"Origin": ORIGIN})
        self.addCleanup(self.client.close)

    def restore(self):
        app.dependency_overrides.clear()
        app.dependency_overrides.update(self.previous)

    def test_list_search_detail_and_missing_branch(self):
        self.assertEqual(self.client.get(BRANCHES, params={"q": "Centro", "limit": 3}).json(), [BRANCH])
        self.repository.list.assert_called_once_with("Centro", 0, 3)
        self.assertEqual(self.client.get(BRANCHES + "/2").json(), BRANCH)
        self.repository.get.return_value = None
        self.assertEqual(self.client.get(BRANCHES + "/2/phones").status_code, 404)
        self.assertEqual(self.client.get(BRANCHES + "/2").status_code, 404)

    def test_create_and_update_use_verified_actor_and_normalized_values(self):
        response = self.client.post(BRANCHES, json={"nombre": " Centro ", "direccion": " Dirección de prueba "})
        self.assertEqual(response.status_code, 201, response.text)
        self.repository.write.assert_called_once_with("create", 15, values={"nombre": "Centro", "direccion": "Dirección de prueba"})
        response = self.client.patch(BRANCHES + "/2", json={"direccion": "Otra dirección"})
        self.assertEqual(response.status_code, 200)
        self.repository.write.assert_called_with("edit", 15, 2, values={"direccion": "Otra dirección"})

    def test_invalid_and_nonexistent_branch(self):
        for body in ({}, {"nombre": "   ", "direccion": "Centro"}, {"nombre": "Centro"}):
            self.assertEqual(self.client.post(BRANCHES, json=body).status_code, 422)
        for body in ({}, {"direccion": None}, {"estado": "inactivo"}):
            self.assertEqual(self.client.patch(BRANCHES + "/2", json=body).status_code, 422)
        self.repository.write.assert_not_called()
        self.repository.write.side_effect = APIError({"message": "missing branch", "code": "AR404"})
        self.assertEqual(self.client.patch(BRANCHES + "/999", json={"direccion": "Centro"}).status_code, 404)

    def test_phone_create_update_delete_and_duplicate(self):
        self.repository.write.return_value = PHONE
        path = BRANCHES + "/2/phones"
        self.assertEqual(self.client.post(path, json={"telefono": PHONE["telefono"]}).json(), PHONE)
        self.repository.write.assert_called_with("add_phone", 15, 2, None, {"telefono": PHONE["telefono"]})
        self.assertEqual(self.client.patch(path + "/7", json={"telefono": "2345678"}).status_code, 200)
        self.assertEqual(self.client.delete(path + "/7").status_code, 204)
        self.repository.write.assert_called_with("remove_phone", 15, 2, 7)
        self.repository.write.side_effect = APIError({"message": "duplicate", "code": "23505"})
        self.assertEqual(self.client.post(path, json={"telefono": "2345678"}).status_code, 409)

    def test_phone_invalid_missing_branch_and_cross_branch(self):
        for phone in ("not-a-phone", "+---", "1"):
            self.assertEqual(self.client.post(BRANCHES + "/2/phones", json={"telefono": phone}).status_code, 422)
        self.repository.write.side_effect = APIError({"message": "not in branch", "code": "AR404"})
        self.assertEqual(self.client.post(BRANCHES + "/99/phones", json={"telefono": "2345678"}).status_code, 404)
        self.assertEqual(self.client.patch(BRANCHES + "/99/phones/7", json={"telefono": "2345678"}).status_code, 404)
        self.repository.write.assert_called_with("edit_phone", 15, 99, 7, {"telefono": "2345678"})

    def test_roles_and_inactive_state_cannot_be_overridden(self):
        original = self.profile
        for role in ("Cajero", "Vendedor", "Mantenimiento", "Entrega y recepción"):
            self.profile = replace(original, rol=role)
            self.assertEqual(self.client.patch(BRANCHES + "/2", json={"nombre": "Nombre"}, headers={"X-Role": "owner"}).status_code, 403)
        self.profile = replace(original, tipo_perfil="cliente", rol=None)
        self.assertEqual(self.client.get(BRANCHES).status_code, 403)
        self.profile = replace(original, estado="inactivo")
        self.assertEqual(self.client.get(BRANCHES).status_code, 403)
        del app.dependency_overrides[get_authenticated_profile]
        self.assertEqual(self.client.get(BRANCHES).status_code, 401)
        self.repository.write.assert_not_called()

    def test_missing_gate_audit_origin_or_persistence_blocks_write(self):
        values = {"nombre": "Centro", "direccion": "Dirección"}
        self.settings.configuration_writes_enabled = False
        self.assertEqual(self.client.post(BRANCHES, json=values).status_code, 503)
        self.settings.configuration_writes_enabled, self.settings.audit_enabled = True, False
        self.assertEqual(self.client.post(BRANCHES, json=values).status_code, 503)
        self.settings.audit_enabled = True
        self.assertEqual(self.client.post(BRANCHES, json=values, headers={"Origin": "https://foreign.test"}).status_code, 403)
        self.repository.write.assert_not_called()
        self.repository.write.side_effect = APIError({"message": "audit not found", "code": "42P01"})
        self.assertEqual(self.client.post(BRANCHES, json=values).status_code, 503)

    def test_invalid_session_and_denied_access_event(self):
        audit = Mock()
        app.dependency_overrides[get_optional_audit] = lambda: audit
        self.profile = replace(self.profile, rol="Cajero")
        response = self.client.post(BRANCHES, json={"nombre": "Centro", "direccion": "Prueba"})
        self.assertEqual(response.status_code, 403)
        event = audit.record.call_args.args[0]
        self.assertEqual((event.module, event.action, event.result), ("branches", "edit", "denied"))
        self.assertIsNone(event.after)
        auth = Mock()
        auth.get_profile.side_effect = InvalidIdentityError()
        del app.dependency_overrides[get_authenticated_profile]
        app.dependency_overrides[get_auth_service] = lambda: auth
        self.client.cookies.set("autoruta_session", "invalid.synthetic.token")
        self.assertEqual(self.client.get(BRANCHES).status_code, 401)
        self.repository.list.assert_not_called()

    def test_schedule_overnight_closed_and_full_day(self):
        path = BRANCHES + "/2/schedules"
        rows = [
            {"dia_semana": 1, "hora_apertura": "08:00", "hora_cierre": "12:00"},
            {"dia_semana": 3, "cerrado": True},
            {"dia_semana": 5, "hora_apertura": "00:00", "hora_cierre": "24:00"},
            {"dia_semana": 7, "hora_apertura": "22:00", "hora_cierre": "02:00"},
        ]
        stored = [dict(hora_apertura=None, hora_cierre=None, cerrado=False) | row |
                  {"id_horario": idx, "id_sucursal": 2} for idx, row in enumerate(rows, 10)]
        self.repository.write.return_value = {"horarios": stored}
        self.assertEqual(self.client.get(path).json(), {"revision": [], "horarios": []})
        response = self.client.put(path, json={"revision": [], "horarios": rows})
        self.assertEqual(response.status_code, 200, response.text)
        self.assertEqual(response.json()["revision"], [10, 11, 12, 13])
        self.assertEqual(self.repository.write.call_args.args, ("replace_schedules", 15, 2))
        self.repository.write.assert_called_once()

    def test_invalid_schedule_payload_never_writes(self):
        path = BRANCHES + "/2/schedules"
        valid = {"dia_semana": 1, "hora_apertura": "09:00", "hora_cierre": "10:00"}
        bad = [
            [valid | {"dia_semana": 8}], [valid | {"hora_cierre": None}], [valid | {"cerrado": True}],
            [valid | {"hora_cierre": "09:00:00"}], [valid | {"hora_apertura": "24:00"}], [valid, valid],
            [valid, valid | {"hora_apertura": "14:00", "hora_cierre": "18:00"}],
            [valid | {"dia_semana": 7, "hora_apertura": "22:00", "hora_cierre": "09:30"}, valid],
            [valid, {"dia_semana": 1, "cerrado": True}],
        ]
        for rows in bad:
            with self.subTest(rows=rows):
                self.assertEqual(self.client.put(path, json={"revision": [], "horarios": rows}).status_code, 422)
        self.repository.write.assert_not_called()

    def test_schedule_conflict_and_failure_do_not_confirm_partial_write(self):
        path = BRANCHES + "/2/schedules"
        payload = {"revision": [4], "horarios": [{"dia_semana": 1, "cerrado": True}]}
        self.repository.write.side_effect = APIError({"message": "stale", "code": "AR409"})
        self.assertEqual(self.client.put(path, json=payload).status_code, 409)
        self.repository.write.side_effect = APIError({"message": "transaction aborted", "code": "42P01"})
        self.assertEqual(self.client.put(path, json=payload).status_code, 503)
        self.assertEqual(self.repository.write.call_count, 2)
        self.repository.get.assert_not_called()

    def test_category_list_detail_create_and_change_experience(self):
        self.assertEqual(self.client.get(CATEGORIES).json(), [CATEGORY])
        self.assertEqual(self.client.get(CATEGORIES + "/5").json(), CATEGORY)
        response = self.client.post(CATEGORIES, json={"nombre": " Categoría de prueba ", "experiencia_minima_anos": 0})
        self.assertEqual(response.status_code, 201, response.text)
        self.categories.write.assert_called_with(15, None, {"nombre": CATEGORY["nombre"], "experiencia_minima_anos": 0})
        self.assertEqual(self.client.patch(CATEGORIES + "/5", json={"experiencia_minima_anos": 2}).status_code, 200)
        self.categories.write.assert_called_with(15, 5, {"experiencia_minima_anos": 2})

    def test_category_rejects_invalid_or_duplicate_and_reports_missing(self):
        for name, years in (("   ", 0), ("P", -1), ("P", 1.5), ("P", True), ("P", "2")):
            self.assertEqual(self.client.post(CATEGORIES, json={"nombre": name, "experiencia_minima_anos": years}).status_code, 422)
        self.categories.write.assert_not_called()
        self.categories.write.side_effect = APIError({"message": "duplicate", "code": "23505"})
        self.assertEqual(self.client.post(CATEGORIES, json={"nombre": "P", "experiencia_minima_anos": 0}).status_code, 409)
        self.categories.get.return_value = None
        self.assertEqual(self.client.get(CATEGORIES + "/99").status_code, 404)
        self.categories.write.side_effect = APIError({"message": "missing", "code": "AR404"})
        self.assertEqual(self.client.patch(CATEGORIES + "/99", json={"nombre": "P"}).status_code, 404)
