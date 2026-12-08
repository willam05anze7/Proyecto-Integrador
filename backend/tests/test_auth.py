import json
from datetime import datetime, timedelta, timezone
from types import SimpleNamespace
from unittest import TestCase
from unittest.mock import Mock, patch
from uuid import UUID

import httpx
import jwt
from fastapi.testclient import TestClient

from app.api.dependencies import get_auth_service
from app.core.security import SESSION_COOKIE_NAME
from app.core.supabase_auth import SupabaseAuth
from app.main import app
from app.models.user import CustomerProfile, EmployeeProfile
from app.repositories.user_repository import UserRepository
from app.services.auth_service import AuthService


PROJECT = "https://autoruta.example.test"
ORIGIN = "https://web.example.test"
SUBJECT = UUID("12345678-1234-1234-1234-123456789abc")
EMAIL = "staff@example.test"
SIGNING_KEY = "synthetic-test-signing-key-32-bytes-minimum"


class AuthTests(TestCase):
    def setUp(self):
        self.now = datetime.now(timezone.utc)
        self.employee = EmployeeProfile(1, "Ana", "activo", None, "Administrador", "Sucre")
        self.users = Mock(spec=UserRepository)
        self.users.find_employees.return_value = [self.employee]
        self.users.find_customers.return_value = []
        self.provider = Mock(side_effect=self.handle_provider)
        self.issued_token = self.make_token()
        self.identity_exists = True
        transport = httpx.MockTransport(self.provider)
        self.http = httpx.Client(transport=transport)
        self.addCleanup(self.http.close)
        auth = SupabaseAuth(PROJECT, "sb_publishable_test", self.http)
        service = AuthService(self.users, auth, now=lambda: self.now)
        # Only dependency execution is tested. Application startup and Supabase DB are excluded.
        self.client = TestClient(app, base_url=ORIGIN)
        self.addCleanup(self.client.close)
        previous = app.dependency_overrides.copy()
        app.dependency_overrides[get_auth_service] = lambda: service
        self.addCleanup(self.restore_overrides, previous)
        origin_settings = patch(
            "app.api.dependencies.get_settings",
            return_value=SimpleNamespace(frontend_origins=[ORIGIN], account_writes_enabled=False)
        )
        origin_settings.start()
        self.addCleanup(origin_settings.stop)
        cookie_settings = patch(
            "app.api.routes.auth.get_settings", return_value=SimpleNamespace(is_production=True)
        )
        cookie_settings.start()
        self.addCleanup(cookie_settings.stop)

    @staticmethod
    def restore_overrides(previous):
        app.dependency_overrides.clear()
        app.dependency_overrides.update(previous)

    def make_token(self, key=SIGNING_KEY, **changes):
        claims = {
            "amr": [{"method": "password"}],
            "iss": f"{PROJECT}/auth/v1", "sub": str(SUBJECT),
            "aud": "authenticated", "exp": self.now + timedelta(minutes=5),
        }
        return jwt.encode(claims | changes, key, algorithm="HS256")

    def handle_provider(self, request):
        self.assertEqual(request.url.host, "autoruta.example.test")
        self.assertEqual(request.headers["apikey"], "sb_publishable_test")
        if request.url.path == "/auth/v1/token":
            self.assertEqual(request.url.params["grant_type"], "password")
            if json.loads(request.content) != {"email": EMAIL, "password": "example-password"}:
                return httpx.Response(400, json={"error": "invalid_grant"})
            return httpx.Response(200, json={
                "access_token": self.issued_token, "refresh_token": "not-for-the-browser",
            })
        token = request.headers["Authorization"].removeprefix("Bearer ")
        try:
            # The mock verifies signature, then lets the application exercise claim checks.
            jwt.decode(token, SIGNING_KEY, algorithms=["HS256"], options={
                "verify_exp": False, "verify_aud": False,
            })
        except jwt.InvalidTokenError:
            return httpx.Response(401)
        if request.url.path == "/auth/v1/user":
            if not self.identity_exists:
                return httpx.Response(404)
            return httpx.Response(200, json={"id": str(SUBJECT), "email": EMAIL})
        self.assertEqual(request.url.path, "/auth/v1/logout")
        self.assertEqual(request.url.params["scope"], "local")
        return httpx.Response(204)

    def me(self, token=None):
        return self.client.get(
            "/api/v1/auth/me",
            headers={"Cookie": f"{SESSION_COOKIE_NAME}={token or self.make_token()}"},
        )

    def login(self, origin=ORIGIN, password="example-password"):
        return self.client.post(
            "/api/v1/auth/login", headers={"Origin": origin},
            json={"email": EMAIL, "password": password},
        )

    def test_login_and_me_return_verified_role_branch_and_safe_profile(self):
        response = self.login()
        self.assertEqual(response.status_code, 200)
        self.assertEqual(response.json(), {"user": {
            "id_perfil": 1, "nombre": "Ana", "email": EMAIL, "estado": "activo",
            "tipo_perfil": "empleado", "rol": "Administrador", "sucursal": "Sucre",
        }})
        self.assertEqual(response.headers["cache-control"], "no-store")
        cookie = response.headers["set-cookie"]
        self.assertIn("HttpOnly", cookie)
        self.assertIn("Secure", cookie)
        self.assertIn("SameSite=lax", cookie)
        self.assertNotIn(self.issued_token, response.text)
        self.assertNotIn("not-for-the-browser", response.text)
        self.assertEqual(self.client.get("/api/v1/auth/me").json(), response.json()["user"])
        self.users.find_employees.assert_called_with(SUBJECT)

    def test_invalid_signature(self):
        self.assertEqual(self.me(self.make_token(key="another-test-signing-key-32-bytes-minimum")).status_code, 401)
        self.users.find_employees.assert_not_called()

    def test_expired_token(self):
        self.assertEqual(self.me(self.make_token(exp=self.now - timedelta(seconds=1))).status_code, 401)
        self.users.find_employees.assert_not_called()

    def test_foreign_project(self):
        self.assertEqual(self.me(self.make_token(iss="https://other.example.test/auth/v1")).status_code, 401)
        self.users.find_employees.assert_not_called()

    def test_wrong_audience_or_subject(self):
        self.assertEqual(self.me(self.make_token(aud="another-audience")).status_code, 401)
        self.assertEqual(self.me(self.make_token(sub="b4341d39-a064-408a-b523-10474969f9b6")).status_code, 401)
        self.users.find_employees.assert_not_called()

    def test_identity_removed_from_provider(self):
        self.identity_exists = False
        self.assertEqual(self.me().status_code, 401)
        self.users.find_employees.assert_not_called()

    def test_no_linked_profile_does_not_issue_a_cookie(self):
        self.users.find_employees.return_value = []
        response = self.login()
        self.assertEqual(response.status_code, 401)
        self.assertNotIn("set-cookie", response.headers)
        self.assertEqual(self.provider.call_args.args[0].url.path, "/auth/v1/logout")

    def test_ambiguous_and_duplicate_profiles(self):
        self.users.find_customers.return_value = [CustomerProfile(2, "Luis", "activo")]
        self.assertEqual(self.me().status_code, 403)
        self.users.find_customers.return_value = []
        self.users.find_employees.return_value = [self.employee, self.employee]
        self.assertEqual(self.me().status_code, 403)

    def test_inactive_or_blocked_employee(self):
        for state, until in [("inactivo", None), ("activo", self.now + timedelta(minutes=1))]:
            with self.subTest(state=state, until=until):
                self.users.find_employees.return_value = [
                    EmployeeProfile(1, "Ana", state, until, "Administrador", "Sucre")
                ]
                self.assertEqual(self.me().status_code, 403)

    def test_invalid_employee_relations(self):
        self.users.find_employees.return_value = [
            EmployeeProfile(1, "Ana", "activo", None, "Administrador", None)
        ]
        self.assertEqual(self.me().status_code, 403)
        self.users.find_employees.return_value = [
            EmployeeProfile(1, "Ana", "activo", None, "Rol desconocido", "Sucre")
        ]
        self.assertEqual(self.me().status_code, 403)

    def test_customer_identity_and_admin_denial(self):
        self.users.find_employees.return_value = []
        self.users.find_customers.return_value = [CustomerProfile(2, "Luis", "activo")]
        self.assertEqual(self.me().json(), {
            "id_perfil": 2, "nombre": "Luis", "email": EMAIL, "estado": "activo",
            "tipo_perfil": "cliente", "rol": None, "sucursal": None,
        })
        response = self.client.get("/api/v1/users/options", headers={
            "Cookie": f"{SESSION_COOKIE_NAME}={self.make_token()}; auto-card.role=owner"
        })
        self.assertEqual(response.status_code, 403)

    def test_unauthenticated_and_legacy_session_rejected(self):
        for path in ["/api/v1/auth/me", "/api/v1/users", "/api/v1/vehicles"]:
            response = self.client.get(path, headers={"Cookie": "global_car_session=legacy; auto-card.role=owner"})
            self.assertEqual(response.status_code, 401)
        self.provider.assert_not_called()

    def test_invalid_credentials_and_wrong_origin(self):
        self.assertEqual(self.login(origin="https://foreign.example.test").status_code, 403)
        self.provider.assert_not_called()
        self.assertEqual(self.login(password="invalid").status_code, 401)

    def test_validation_does_not_echo_credentials(self):
        response = self.client.post("/api/v1/auth/login", headers={"Origin": ORIGIN}, json={
            "email": "invalid", "password": "do-not-echo",
        })
        self.assertEqual(response.status_code, 422)
        self.assertNotIn("do-not-echo", response.text)
        self.provider.assert_not_called()

    def test_provider_outage_does_not_resolve_local_profiles(self):
        self.provider.side_effect = httpx.ConnectError("Synthetic outage")
        self.assertEqual(self.me().status_code, 503)
        self.users.find_employees.assert_not_called()

    def test_logout_clears_cookie_and_revokes_provider_session(self):
        self.assertEqual(self.login().status_code, 200)
        response = self.client.post("/api/v1/auth/logout", headers={"Origin": ORIGIN})
        self.assertEqual(response.status_code, 200)
        self.assertTrue(response.json()["proveedor_confirmado"])
        self.assertIn("Max-Age=0", response.headers["set-cookie"])
        self.assertEqual(self.client.get("/api/v1/auth/me").status_code, 401)

    def test_registration_writes_require_explicit_enablement(self):
        headers = {"Origin": ORIGIN}
        self.assertEqual(self.client.post("/api/v1/auth/register", headers=headers, json={}).status_code, 503)
        self.assertEqual(self.login().status_code, 200)
        self.assertEqual(self.client.post("/api/v1/users", headers=headers, json={}).status_code, 503)
