from datetime import date, datetime, timezone
from types import SimpleNamespace
from unittest import TestCase
from unittest.mock import Mock, patch
from uuid import uuid4

from fastapi.testclient import TestClient
import httpx
from postgrest.exceptions import APIError
from pydantic import ValidationError

from app.api.dependencies import get_authenticated_profile
from app.api.routes.notification_reports import mobile_device
from app.main import app
from app.models.user import UserProfile
from app.schemas.audit import AuditEventResponse
from app.schemas.notification_reports import DeviceInput, ReportFilters, ReportResult
from app.services.notification_report_service import FirebaseMessagingAdapter, NotificationDispatcher, NotificationService, PushJob
from app.services.report_pdf import export_pdf


def example_report() -> ReportResult:
    return ReportResult(branch=1, start=date(2026, 12, 1), end=date(2027, 1, 1),
        generated_at=datetime(2026, 12, 8, tzinfo=timezone.utc), partial=True,
        unavailable=["Ingreso reconocido"], groups=[
            {"name": "Cobros", "rows": [{"label": "<PDF>", "value": "11000000000000000.1234567890", "detail": "BOB"}]},
            {"name": "Garantías", "rows": [{"label": "Custodia", "value": None}]},
        ])


class NotificationReportsTests(TestCase):
    def test_oil_boundary_and_document_policy(self):
        for history, mileage, expected in ((None, 18000, None), (10000, 14499, None),
                                           (10000, 14500, "oil_soon"), (10000, 15000, "oil_due")):
            self.assertEqual(NotificationService.oil_cycle(history, mileage), expected)
        self.assertIsNone(NotificationService.expiry(date(2026, 12, 10), date(2026, 12, 8), None))
        self.assertEqual(NotificationService.expiry(date(2026, 12, 10), date(2026, 12, 8), 2), "soon")
        self.assertEqual(NotificationService.expiry(date(2026, 12, 7), date(2026, 12, 8), None), "expired")

    def test_device_token_is_secret_and_rejects_short_input(self):
        with self.assertRaises(ValidationError):
            DeviceInput(installation_id=uuid4(), token="short")
        token = "test_synthetic_" + "x" * 20
        device = DeviceInput(installation_id=uuid4(), token=token)
        self.assertNotIn(token, repr(device))

    def test_fcm_dispatch_disabled_leaves_queue_untouched(self):
        store = Mock()
        with httpx.Client(transport=httpx.MockTransport(lambda request: self.fail("No network"))) as client:
            adapter = FirebaseMessagingAdapter(client, "local-project", lambda: "fake")
            self.assertEqual(NotificationDispatcher(store, adapter).run_once(enabled=True), 0)
        store.call.assert_not_called()

    def test_fcm_results_with_http_transport_only(self):
        job = PushJob(uuid4(), uuid4(), uuid4(), "synthetic_device")
        cases = [
            (200, {}, "accepted"), (503, {}, "retry"), (429, {}, "retry"),
            (400, {"error": {"status": "INVALID_ARGUMENT"}}, "permanent"),
            (404, {"error": {"details": [{"@type": "type.googleapis.com/google.firebase.fcm.v1.FcmError",
                                          "errorCode": "UNREGISTERED"}]}}, "unregistered"),
        ]
        for status, body, expected in cases:
            def respond(request):
                self.assertEqual(request.url.host, "fcm.googleapis.com")
                self.assertIn(str(job.notice_id).encode(), request.content)
                return httpx.Response(status, json=body)
            with self.subTest(status=status), httpx.Client(transport=httpx.MockTransport(respond)) as client:
                self.assertEqual(FirebaseMessagingAdapter(client, "local-project", lambda: "fake", enabled=True).send(job), expected)

    def test_retry_outcome_uses_lease(self):
        job = {"job_id": str(uuid4()), "lease": str(uuid4()), "notice_id": str(uuid4()), "token": "synthetic"}
        store = Mock()
        store.call.return_value = [job]
        sender = Mock(enabled=True)
        sender.send.return_value = "retry"
        self.assertEqual(NotificationDispatcher(store, sender).run_once(enabled=True), 1)
        store.call.assert_called_with("autoruta_notice_finish", p_job=job["job_id"], p_lease=job["lease"], p_outcome="retry")

    def test_wrong_mobile_identity_never_touches_sql(self):
        from fastapi import HTTPException
        with patch("app.api.routes.notification_reports.get_settings", return_value=SimpleNamespace(
            notification_writes_enabled=True, firebase_project="test"
        )), patch("app.api.routes.notification_reports.verify_firebase_subject", side_effect=HTTPException(401)), patch(
            "app.api.routes.notification_reports.get_supabase_client"
        ) as db:
            with self.assertRaises(HTTPException) as error:
                mobile_device("Bearer incompatible", "register", uuid4(), "synthetic")
        self.assertEqual(error.exception.status_code, 401)
        db.assert_not_called()

    def test_report_date_and_real_pdf_preserve_decimal_and_unknown(self):
        with self.assertRaises(ValidationError):
            ReportFilters(start=date(2026, 12, 8), end=date(2026, 12, 8))
        output = export_pdf("Resumen", example_report())
        self.assertTrue(output.startswith(b"%PDF-1.4"))
        self.assertIn("11000000000000000.1234567890".encode().hex().encode(), output)
        self.assertIn("Sin verificar".encode().hex().encode(), output)
        offset = int(output.split(b"startxref\n", 1)[1].splitlines()[0])
        self.assertEqual(output[offset:offset + 4], b"xref")

    def test_audit_accepts_new_operations_without_secrets(self):
        item = AuditEventResponse.model_validate({
            "id": uuid4(), "occurred_at": datetime.now(timezone.utc), "module": "finance",
            "action": "payment", "result": "success", "actor_kind": "empleado", "actor_id": 8,
            "entity_kind": "comprobante_financiero", "entity_id": "P-47", "before": None,
            "after": {"finance_amount": "123.123456789", "finance_currency": "BOB", "token": "NO-EXPOSE"},
        })
        self.assertIn("123.123456789", item.model_dump_json())
        self.assertNotIn("NO-EXPOSE", item.model_dump_json())


class BusinessRoutesTests(TestCase):
    def setUp(self):
        self.role = "Administrador"
        self.client = TestClient(app)
        self.addCleanup(self.client.close)
        app.dependency_overrides[get_authenticated_profile] = lambda: UserProfile(
            8, "Ana", "ana@example.test", "empleado", "activo", self.role, id_sucursal=7,
        )
        self.addCleanup(app.dependency_overrides.pop, get_authenticated_profile, None)

    def test_reports_scope_from_session_and_nonowner_denied(self):
        database = Mock()
        database.rpc.return_value.execute.return_value.data = example_report().model_dump(mode="json")
        with patch("app.api.routes.notification_reports.get_supabase_client", return_value=database):
            url = "/api/v1/reports/dashboard?start=2026-12-01&end=2027-01-01"
            self.assertEqual(self.client.get(url).status_code, 200)
            self.assertEqual(database.rpc.call_args.args[1]["p_branch"], 7)
            self.role = "Cajero"
            self.assertEqual(self.client.get(url).status_code, 403)
            self.assertEqual(database.rpc.call_count, 1)

    def test_notice_isolation_and_missing_source(self):
        database = Mock()
        database.rpc.return_value.execute.side_effect = APIError({"code": "AN404", "message": "hidden"})
        with patch("app.api.routes.notification_reports.get_supabase_client", return_value=database):
            self.assertEqual(self.client.get(f"/api/v1/notifications/{uuid4()}").status_code, 404)
            args = database.rpc.call_args.args[1]
            self.assertEqual((args["p_actor"], args["p_kind"]), (8, "empleado"))
            database.rpc.return_value.execute.side_effect = APIError({"code": "PGRST202", "message": "missing"})
            self.assertEqual(self.client.get("/api/v1/notifications/unread-count").status_code, 503)
