from types import SimpleNamespace
from unittest import TestCase
from unittest.mock import Mock, patch

from fastapi.testclient import TestClient
from postgrest.exceptions import APIError

from app.api.dependencies import get_account_provisioning, get_authenticated_profile, get_identity_provider
from app.api.routes.users import get_user_management_service
from app.core.supabase_auth import IdentityProviderUnavailableError, SupabaseAuth
from app.main import app
from app.models.managed_user import CatalogOption, ManagedUser
from app.models.user import UserProfile
from app.repositories.account_provisioning_repository import AccountProvisioningRepository
from app.repositories.user_management_repository import UserManagementRepository
from app.services.account_provisioning import AccountProvisioning
from app.services.auth_service import AuthService, ProfileAccessDeniedError
from app.services.authorization import allows, belongs_to_branch, owns_resource
from app.repositories.user_repository import UserRepository
from app.services.user_management_service import UserManagementService


ORIGIN = "https://autoruta.test"
EMPLOYEE = {"nombre": "Staff Test", "usuario": "staff", "email": "staff@example.test", "id_rol": 2, "id_sucursal": 8}
CUSTOMER = {
    "nombre": "Cliente", "apellido": "Prueba", "email": "customer@example.test",
    "password": "isolated-password-123", "telefono": "+5911234567", "tipo_documento": "CI",
    "numero_documento": "TEST-123", "fecha_nacimiento": "2000-01-02", "tipo_cliente": "local",
}


class AccountRoutesTests(TestCase):
    def setUp(self):
        self.actor = UserProfile(1, "A", "a@example.test", "empleado", "activo", "Administrador", "Central", 8)
        self.users = Mock(spec=UserManagementRepository)
        self.users.list_roles.return_value = [CatalogOption(2, "Administrador"), CatalogOption(4, "Mantenimiento")]
        self.users.list_branches.return_value = [CatalogOption(8, "Central")]
        self.employee = ManagedUser(5, "Staff Test", "staff", "staff@example.test", "Administrador", "Central", 2, 8, "activo")
        self.users.get_user.return_value = self.employee
        self.users.list_users.return_value = [self.employee]
        self.tickets = Mock(spec=AccountProvisioningRepository)
        self.tickets.prepare.return_value = "test-ticket"
        self.tickets.finish.return_value = 5
        self.identity = Mock(spec=SupabaseAuth)
        old = app.dependency_overrides.copy()
        app.dependency_overrides.update({
            get_authenticated_profile: lambda: self.actor,
            get_user_management_service: lambda: UserManagementService(self.users),
            get_account_provisioning: lambda: AccountProvisioning(self.tickets),
            get_identity_provider: lambda: self.identity,
        })
        self.addCleanup(self.restore, old)
        settings = SimpleNamespace(frontend_origins=[ORIGIN], account_writes_enabled=True, supabase_service_role_key="synthetic")
        for location in ("app.api.dependencies.get_settings", "app.api.routes.users.get_settings"):
            self.enterContext(patch(location, return_value=settings))
        self.client = TestClient(app, base_url=ORIGIN, headers={"Origin": ORIGIN})
        self.addCleanup(self.client.close)

    def restore(self, old):
        app.dependency_overrides.clear()
        app.dependency_overrides.update(old)

    def test_roles_and_scope(self):
        for role in ("Cajero", "Vendedor", "Mantenimiento", "Entrega y recepción", "Inválido"):
            with self.subTest(role=role):
                self.actor = UserProfile(1, "A", "a@example.test", "empleado", "activo", role, "Central", 8)
                self.assertEqual(self.client.get("/api/v1/users", headers={"X-Role": "owner"}).status_code, 403)
                self.assertEqual(self.client.patch("/api/v1/users/5", json={"nombre": "Nuevo"}).status_code, 403)
        self.assertTrue(belongs_to_branch(self.actor, 8))
        self.assertFalse(belongs_to_branch(self.actor, 9))
        self.assertTrue(owns_resource(self.actor, "empleado", 1))
        self.assertFalse(owns_resource(self.actor, "cliente", 1))
        self.assertFalse(allows(self.actor, "unknown", "read"))

    def test_list_search_detail_and_options(self):
        self.assertEqual(self.client.get("/api/v1/users?q=Staff&limit=2").status_code, 200)
        self.users.list_users.assert_called_once_with("Staff", 0, 2)
        self.assertEqual(self.client.get("/api/v1/users/options").json()["roles"][0]["id"], 2)
        result = self.client.get("/api/v1/users/5")
        self.assertEqual(result.status_code, 200)
        self.assertNotIn("password", result.json())
        self.users.get_user.return_value = None
        self.assertEqual(self.client.get("/api/v1/users/5").status_code, 404)

    def test_employee_invited_and_link_receipt_checked(self):
        result = self.client.post("/api/v1/users", json=EMPLOYEE)
        self.assertEqual(result.status_code, 201)
        self.assertEqual(result.json()["id_usuario"], 5)
        self.tickets.prepare.assert_called_once_with("employee", EMPLOYEE["email"], EMPLOYEE, 1)
        self.identity.invite.assert_called_once_with(EMPLOYEE["email"], "test-ticket", "synthetic")
        self.tickets.finish.assert_called_once_with("test-ticket")

    def test_employee_conflicts_precede_invite(self):
        for field in ("email", "usuario"):
            with self.subTest(field=field):
                self.tickets.prepare.side_effect = APIError({"code": "AR409", "message": field})
                self.assertEqual(self.client.post("/api/v1/users", json=EMPLOYEE).status_code, 409)
        self.identity.invite.assert_not_called()

    def test_employee_requires_valid_role_and_branch(self):
        for field in ("id_rol", "id_sucursal"):
            self.assertEqual(self.client.post("/api/v1/users", json=EMPLOYEE | {field: 99}).status_code, 422)
        self.identity.invite.assert_not_called()

    def test_authorized_update_status_and_database_last_admin_conflict(self):
        self.assertEqual(self.client.patch("/api/v1/users/5", json={"nombre": "Nuevo", "id_rol": 4}).status_code, 200)
        self.assertEqual(self.client.patch("/api/v1/users/5/status", json={"estado": "inactivo"}).status_code, 200)
        self.users.update.assert_called_with(1, 5, {"estado": "inactivo"})
        self.users.update.side_effect = APIError({"code": "AR412", "message": "last administrator"})
        result = self.client.patch("/api/v1/users/5/status", json={"estado": "inactivo"})
        self.assertEqual(result.status_code, 409)
        self.assertIn("administrador activo y recuperable", result.json()["detail"])
        self.users.update.side_effect = APIError({"code": "AR403", "message": "self role assignment"})
        self.assertEqual(self.client.patch("/api/v1/users/1", json={"id_rol": 4}).status_code, 403)

    def test_employee_partial_failure_is_not_reported_as_success(self):
        self.identity.invite.side_effect = IdentityProviderUnavailableError()
        self.tickets.finish.return_value = None
        self.assertEqual(self.client.post("/api/v1/users", json=EMPLOYEE).status_code, 503)

    def test_finish_failure_preserves_provider_rate_limit(self):
        from app.core.supabase_auth import IdentityRateLimitedError

        self.identity.sign_up.side_effect = IdentityRateLimitedError()
        self.tickets.finish.side_effect = APIError({"code": "57014", "message": "timeout"})
        self.assertEqual(self.client.post("/api/v1/auth/register", json=CUSTOMER).status_code, 429)

    def test_customer_registration_has_no_session_and_no_password_in_database_payload(self):
        response = self.client.post("/api/v1/auth/register", json=CUSTOMER)
        self.assertEqual(response.status_code, 201)
        self.assertNotIn("Set-Cookie", response.headers)
        profile = {key: value for key, value in CUSTOMER.items() if key != "password"}
        self.tickets.prepare.assert_called_once_with("customer", CUSTOMER["email"], profile, None)
        self.identity.sign_up.assert_called_once_with(CUSTOMER["email"], CUSTOMER["password"], "test-ticket")
        self.tickets.finish.assert_called_once_with("test-ticket")

    def test_customer_rejects_missing_invalid_and_privileged_fields(self):
        for data in (
            {"email": CUSTOMER["email"]}, CUSTOMER | {"email": "invalid"},
            CUSTOMER | {"tipo_cliente": "empresa"}, CUSTOMER | {"id_rol": 2},
            CUSTOMER | {"limite_credito": 10000}, CUSTOMER | {"fecha_nacimiento": "2999-01-01"},
        ):
            with self.subTest(fields=tuple(data)):
                response = self.client.post("/api/v1/auth/register", json=data)
                self.assertEqual(response.status_code, 422)
                self.assertNotIn(CUSTOMER["password"], response.text)
        self.identity.sign_up.assert_not_called()

    def test_customer_conflicts_precede_signup(self):
        for field in ("email", "numero_documento"):
            self.tickets.prepare.side_effect = APIError({"code": "AR409", "message": field})
            self.assertEqual(self.client.post("/api/v1/auth/register", json=CUSTOMER).status_code, 201)
        self.identity.sign_up.assert_not_called()

    def test_customer_retry_after_unknown_provider_response_cannot_create_duplicate(self):
        self.identity.sign_up.side_effect = IdentityProviderUnavailableError()
        self.assertEqual(self.client.post("/api/v1/auth/register", json=CUSTOMER).status_code, 503)
        self.tickets.prepare.side_effect = APIError({"code": "AR409", "message": "duplicate"})
        self.assertEqual(self.client.post("/api/v1/auth/register", json=CUSTOMER).status_code, 201)
        self.identity.sign_up.assert_called_once()

    def test_signup_without_profile_receipt_has_same_public_response(self):
        self.tickets.finish.return_value = None
        self.assertEqual(self.client.post("/api/v1/auth/register", json=CUSTOMER).status_code, 201)

    def test_mutations_reject_untrusted_origin(self):
        headers = {"Origin": "https://foreign.example.test"}
        self.assertEqual(self.client.post("/api/v1/auth/register", headers=headers, json=CUSTOMER).status_code, 403)
        self.assertEqual(self.client.post("/api/v1/users", headers=headers, json=EMPLOYEE).status_code, 403)
        self.tickets.prepare.assert_not_called()

    def test_invitation_sets_password_only_for_an_employee_profile(self):
        self.identity.verify_invitation.return_value = "synthetic-token"
        auth = AuthService(Mock(spec=UserRepository), self.identity)
        with patch.object(auth, "resolve_profile", return_value=self.actor):
            auth.accept_invitation("synthetic-invite-token-hash", "synthetic-new-password")
        self.identity.set_password.assert_called_once_with("synthetic-token", "synthetic-new-password")
        self.identity.sign_out.assert_called_once_with("synthetic-token")
        self.identity.set_password.reset_mock()
        customer = UserProfile(1, "A", "a@example.test", "cliente", "activo")
        with patch.object(auth, "resolve_profile", return_value=customer), self.assertRaises(ProfileAccessDeniedError):
            auth.accept_invitation("synthetic-invite-token-hash", "synthetic-new-password")
        self.identity.set_password.assert_not_called()
