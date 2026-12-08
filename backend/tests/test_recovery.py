import json
from types import SimpleNamespace
from unittest import TestCase
from unittest.mock import patch

import httpx
from fastapi.testclient import TestClient

from app.api.dependencies import get_identity_provider
from app.core.supabase_auth import SupabaseAuth
from app.main import app

ORIGIN = "https://web.example.test"
PROOF = "synthetic-proof-with-enough-length"
PASSWORD = "new-synthetic-password"


class RecoveryTests(TestCase):
    def setUp(self):
        self.requests = []
        self.accepted = False
        def identity():
            with httpx.Client(transport=httpx.MockTransport(self.provider)) as http:
                yield SupabaseAuth("https://auth.example.test", "synthetic-key", http)

        self.previous = app.dependency_overrides.copy()
        app.dependency_overrides[get_identity_provider] = identity
        self.addCleanup(self.restore)
        self.enterContext(patch("app.api.dependencies.get_settings", return_value=SimpleNamespace(frontend_origins=[ORIGIN])))
        self.enterContext(patch("app.api.routes.recovery.get_settings", return_value=SimpleNamespace(
            recovery_enabled=True, sessions_enabled=False,
        )))
        self.web = TestClient(app, base_url=ORIGIN, headers={"Origin": ORIGIN})
        self.addCleanup(self.web.close)

    def restore(self):
        app.dependency_overrides.clear()
        app.dependency_overrides.update(self.previous)

    def provider(self, request):
        self.requests.append(request.url.path)
        self.assertEqual(request.url.host, "auth.example.test")
        data = json.loads(request.content) if request.content else {}
        if request.url.path.endswith("/recover"):
            self.assertEqual(set(data), {"email"})
            return httpx.Response(429 if data["email"].startswith("missing") else 200)
        if request.url.path.endswith("/verify"):
            self.assertEqual(data["type"], "recovery")
            if data["token_hash"] != PROOF or self.accepted:
                return httpx.Response(403, json={"error_code": "otp_expired"})
            self.accepted = True
            return httpx.Response(200, json={"access_token": "recovery-only-token"})
        self.assertEqual(request.headers["authorization"], "Bearer recovery-only-token")
        if request.url.path.endswith("/user"):
            self.assertEqual(data, {"password": PASSWORD})
        return httpx.Response(200)

    def test_public_requests_have_equal_responses_and_disallow_redirect(self):
        path = "/api/v1/auth/recover"
        existing = self.web.post(path, json={"email": "real@example.test"})
        missing = self.web.post(path, json={"email": "missing@example.test"})
        self.assertEqual((existing.status_code, existing.json()), (202, missing.json()))
        self.assertEqual(missing.status_code, 202)
        self.assertEqual(self.web.post(path, json={"email": "real@example.test", "redirect_to": "https://foreign.test"}).status_code, 422)
        self.assertEqual(self.web.post(path, headers={"Origin": "https://foreign.test"}, json={"email": "real@example.test"}).status_code, 403)
        self.assertEqual(len(self.requests), 2)

    def test_reset_handles_invalid_expired_reused_and_short_password(self):
        path = "/api/v1/auth/reset-password"
        for proof in ("invalid-proof-with-enough-length", "expired-proof-with-enough-length"):
            self.assertEqual(self.web.post(path, json={"token_hash": proof, "password": PASSWORD}).status_code, 401)
        self.assertEqual(self.web.post(path, json={"token_hash": PROOF, "password": "short"}).status_code, 422)
        self.assertFalse(self.accepted)
        response = self.web.post(path, json={"token_hash": PROOF, "password": PASSWORD})
        self.assertEqual(response.status_code, 200)
        self.assertNotIn("Set-Cookie", response.headers)
        self.assertEqual(self.requests[-3:], ["/auth/v1/verify", "/auth/v1/user", "/auth/v1/logout"])
        self.assertEqual(self.web.post(path, json={"token_hash": PROOF, "password": PASSWORD}).status_code, 401)
