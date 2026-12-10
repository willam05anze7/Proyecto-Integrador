from dataclasses import replace
from datetime import datetime, timezone
from decimal import Decimal
from types import SimpleNamespace
from unittest import TestCase
from unittest.mock import Mock, patch
from uuid import uuid4

from fastapi.testclient import TestClient
from postgrest.exceptions import APIError
from pydantic import ValidationError

from app.api.dependencies import get_authenticated_profile, get_optional_audit
from app.main import app
from app.models.delivery import RentalTerms, ReservationForHandover
from app.models.finance import advance_required
from app.models.user import UserProfile
from app.repositories.finance_repository import FinanceRepository
from app.repositories.handover_adapters import PaymentVerificationAdapter
from app.schemas.finance import AccreditAdvance, RegisterPayment
from app.services.delivery_checks import payment_checks
from app.services.finance_service import FinanceService


ORIGIN = "https://finance.example.test"
BASE = "/api/v1/reservations/7"
NOW = datetime(2026, 12, 8, 16, tzinfo=timezone.utc)


def request_data(**values):
    return {
        "kind": "adelanto", "amount": "30.000", "currency": "BOB", "method": "qr",
        "reference": "OP-123", "effective_at": NOW.isoformat(),
        "expected_revision": "r1", "idempotency_key": str(uuid4()),
    } | values


def payment_receipt(**values):
    return {
        "payment_id": 35, "receipt_number": "P-35", "reservation_id": 7, "actor_id": 11, "branch_id": 2,
        "amount": "30", "currency": "BOB", "method": "qr", "effective_at": NOW.isoformat(),
        "registered_at": NOW.isoformat(), "accreditation": "no_verificable", "kind": "adelanto",
        "concept": "adelanto", "reservation_confirmed": False,
    } | values


class FinanceAmountsTests(TestCase):
    def test_accreditation_cannot_override_payment_or_cashier(self):
        intent = {"expected_revision": "2", "idempotency_key": str(uuid4())}
        self.assertIsNone(AccreditAdvance.model_validate(intent).evidence_pdf)
        for injected in ({"amount": "30.00"}, {"cashier": 4}, {"accredited_at": NOW}, {"evidence_pdf": "invalid!"}):
            with self.subTest(injected=injected), self.assertRaises(ValidationError):
                AccreditAdvance.model_validate(intent | injected)

    def test_reservation_summary_uses_scoped_ledger_rpc(self):
        client = Mock()
        client.rpc.return_value.execute.return_value.data = {"advance_pending": "30.01"}
        repository = FinanceRepository(client)
        result = repository.operation_projection(11, 2, "reservation_summary", p_record=7, p_offset=0)
        self.assertEqual(result, {"advance_pending": "30.01"})
        client.rpc.assert_called_once_with("autoruta_reservation_finance_summary", {
            "p_actor": 11, "p_branch": 2, "p_reservation": 7,
        })

    def test_exact_decimal_inputs_and_operational_reference(self):
        valid = RegisterPayment.model_validate(request_data())
        self.assertEqual(valid.amount, Decimal("30"))
        self.assertEqual(valid.model_dump(mode="json")["amount"], "30")
        for amount in ("-1", "0", "NaN", "Infinity", "1000000000000000000", "0.00000000001", 30.5):
            with self.subTest(amount=amount), self.assertRaises(ValidationError):
                RegisterPayment.model_validate(request_data(amount=amount))
        for fields in ({"method": "crypto"}, {"reference": "OP-1234-5678-1234-5678"}, {"reference": "CVV-123"},
                       {"accreditation": "acreditado"}, {"actor_id": 90}, {"branch_id": 3},
                       {"effective_at": "2026-12-08T16:00:00"}, {"currency": "bob"}):
            with self.subTest(fields=fields), self.assertRaises(ValidationError):
                RegisterPayment.model_validate(request_data(**fields))
        for kind in ("adelanto", "parcial", "final", "cargo"):
            self.assertEqual(RegisterPayment.model_validate(request_data(kind=kind)).kind, kind)

    def test_advance_is_charged_in_whole_cents(self):
        self.assertEqual(advance_required(Decimal("100")), Decimal("30.00"))
        self.assertEqual(advance_required(Decimal("1.01")), Decimal("0.31"))
        self.assertEqual(advance_required(Decimal("987654321098765432.12")),
                         Decimal("296296296329629629.64"))

    def test_delivery_reads_only_the_authoritative_revision_and_net_balances(self):
        rpc = Mock()
        adapter = PaymentVerificationAdapter(rpc, 11, 2)
        reservation = ReservationForHandover(7, "r1", "confirmada", 4, 5, 6, NOW, NOW, 2, 2, "v1")
        terms = RentalTerms("v1", "BOB", Decimal(100), Decimal(50), "unlimited", None, (), "texto", "v1", "v1")
        projection = {
            "currency": "BOB", "revision": "r1", "advance_required": "30", "deposit_required": "50",
            "advance_accredited": True, "advance_amount": "30", "advance_references": ["P-1"],
            "deposit_accredited": True, "deposit_amount": "50", "deposit_references": ["G-1"],
        }
        for updates, expected in (
            ({}, ("verificado", "verificado")),
            ({"advance_amount": "29.99"}, ("incumplido", "verificado")),
            ({"advance_amount": "31"}, ("verificado", "verificado")),
            ({"advance_amount": "0", "advance_accredited": False}, ("incumplido", "verificado")),
            ({"advance_accredited": None, "deposit_accredited": None}, ("no_verificable", "no_verificable")),
            ({"deposit_amount": "49"}, ("verificado", "incumplido")),
            ({"currency": "USD"}, ("incumplido", "incumplido")),
        ):
            with self.subTest(updates=updates):
                rpc.rpc.return_value.execute.return_value.data = projection | updates
                read = adapter.verification(reservation)
                self.assertEqual(tuple(check.status for check in payment_checks(terms, read)), expected)
        rpc.rpc.assert_called_with("autoruta_finance_verification",
                                   {"p_actor": 11, "p_branch": 2, "p_reservation": 7, "p_revision": "r1"})
        rpc.rpc.return_value.execute.return_value.data = projection | {"revision": "r0"}
        self.assertIsNone(adapter.verification(reservation))
        rpc.reset_mock()
        self.assertIsNone(adapter.verification(replace(reservation, pickup_branch_id=3)))
        rpc.rpc.assert_not_called()
        rpc.rpc.return_value.execute.side_effect = APIError({"code": "AF503", "message": "missing authority"})
        self.assertIsNone(adapter.verification(reservation))


class FinanceHttpTests(TestCase):
    def setUp(self):
        self.profile = UserProfile(11, "Operador", "operator@example.test", "empleado", "activo", "Cajero", "Centro", 2)
        self.settings = SimpleNamespace(frontend_origins=[ORIGIN], finance_writes_enabled=True, audit_enabled=True)
        self.db = Mock()
        prev = app.dependency_overrides.copy()
        self.addCleanup(lambda: (app.dependency_overrides.clear(), app.dependency_overrides.update(prev)))
        app.dependency_overrides.update({
            get_authenticated_profile: lambda: self.profile, get_optional_audit: lambda: None,
        })
        for module in ("app.api.dependencies", "app.api.routes.finance"):
            self.enterContext(patch(f"{module}.get_settings", return_value=self.settings))
        self.enterContext(patch("app.api.routes.finance.get_finance_service",
                                return_value=FinanceService(FinanceRepository(self.db))))
        self.client = TestClient(app, base_url=ORIGIN, headers={"Origin": ORIGIN})
        self.addCleanup(self.client.close)

    def test_record_and_replay_forward_the_same_intent_without_accreditation(self):
        body = request_data()
        self.db.rpc.return_value.execute.return_value.data = payment_receipt()
        first = self.client.post(BASE + "/payments", json=body)
        second = self.client.post(BASE + "/payments", json=body)
        self.assertEqual(first.status_code, 201)
        self.assertEqual(first.json(), second.json())
        self.assertEqual(first.json()["accreditation"], "no_verificable")
        self.assertEqual(first.json()["amount"], "30")
        self.assertNotIn("reference", first.json())
        self.assertFalse(first.json()["reservation_confirmed"])
        self.assertEqual(first.headers["Cache-Control"], "no-store")
        calls = self.db.rpc.call_args_list
        self.assertEqual(calls[0], calls[1])
        self.assertEqual(calls[0].args[0], "autoruta_record_payment")
        self.assertEqual(calls[0].args[1]["p_actor"], 11)
        self.assertEqual(calls[0].args[1]["p_branch"], 2)
        sent = calls[0].args[1]["p_request"]
        self.assertEqual(sent["idempotency_key"], body["idempotency_key"])
        self.assertNotIn("accreditation", sent)

    def test_guarantee_uses_its_own_movement_and_balance_projection(self):
        body = request_data()
        del body["kind"]
        movement = payment_receipt()
        for field in ("payment_id", "kind", "concept", "reservation_confirmed"):
            del movement[field]
        movement.update(movement_id=str(uuid4()), nature="aporte", accreditation="acreditado")
        self.db.rpc.return_value.execute.side_effect = [
            SimpleNamespace(data=movement),
            SimpleNamespace(data={"reservation_id": 7, "currency": "BOB", "required": "50",
                                 "in_custody": "30", "outstanding": "20"}),
            SimpleNamespace(data=[movement]),
        ]
        self.assertEqual(self.client.post(BASE + "/guarantee/movements", json=body).status_code, 201)
        self.assertEqual(self.client.get(BASE + "/guarantee").json()["in_custody"], "30")
        self.assertEqual(self.client.get(BASE + "/guarantee/movements").json()[0]["nature"], "aporte")
        self.assertEqual([call.args[0] for call in self.db.rpc.call_args_list],
                         ["autoruta_record_guarantee", "autoruta_guarantee_balance", "autoruta_read_guarantee"])

    def test_cashier_accredits_guarantee_with_server_amounts(self):
        movement = str(uuid4())
        intent = {"expected_revision": "4", "idempotency_key": str(uuid4()),
                  "evidence_pdf": "JVBERi0xLjQK"}
        receipt = {
            "movement_id": movement, "reservation_id": 7, "receipt_number": "AG-" + str(uuid4()),
            "actor_id": 11, "branch_id": 2, "amount": "20.00", "currency": "BOB", "method": "qr",
            "effective_at": NOW.isoformat(), "accredited_at": NOW.isoformat(),
            "required": "50.00", "in_custody": "20.00", "outstanding": "30.00", "deposit_accredited": False,
        }
        self.db.rpc.return_value.execute.return_value.data = receipt
        response = self.client.post(f"{BASE}/guarantee/movements/{movement}/accreditation", json=intent)
        self.assertEqual(response.status_code, 200)
        self.assertEqual(response.json()["outstanding"], "30")
        self.assertFalse(response.json()["deposit_accredited"])
        self.assertEqual(response.headers["Cache-Control"], "no-store")
        self.db.rpc.assert_called_once_with("autoruta_accredit_guarantee", {
            "p_actor": 11, "p_branch": 2, "p_reservation": 7, "p_contribution": movement, "p_request": intent,
        })
        for injected in ({"amount": "50"}, {"method": "efectivo"}, {"evidence_pdf": "no válido"}):
            with self.subTest(injected=injected):
                invalid = self.client.post(f"{BASE}/guarantee/movements/{movement}/accreditation", json=intent | injected)
                self.assertEqual(invalid.status_code, 422)
        self.db.rpc.reset_mock()
        for role in ("Vendedor", "Administrador", "Entrega y recepción"):
            with self.subTest(role=role):
                self.profile = replace(self.profile, rol=role)
                denied = self.client.post(f"{BASE}/guarantee/movements/{movement}/accreditation", json=intent)
                self.assertEqual(denied.status_code, 403)
        self.db.rpc.assert_not_called()
        self.profile = replace(self.profile, rol="Cajero")
        for code, status in (("AF404", 404), ("AF409", 409), ("AF410", 409), ("AF412", 409), ("AF503", 503)):
            with self.subTest(code=code):
                self.db.rpc.return_value.execute.side_effect = APIError({"code": code, "message": "private"})
                failed = self.client.post(f"{BASE}/guarantee/movements/{movement}/accreditation", json=intent)
                self.assertEqual(failed.status_code, status)
        self.settings.finance_writes_enabled = False
        self.db.rpc.reset_mock()
        self.assertEqual(self.client.post(f"{BASE}/guarantee/movements/{movement}/accreditation", json=intent).status_code, 503)
        self.db.rpc.assert_not_called()

    def test_payments_and_receipt_read_with_pagination(self):
        self.db.rpc.return_value.execute.side_effect = [
            SimpleNamespace(data=[payment_receipt()]), SimpleNamespace(data=payment_receipt()),
        ]
        self.assertEqual(len(self.client.get(BASE + "/payments?offset=2&limit=3").json()), 1)
        self.db.rpc.assert_called_with("autoruta_read_payments",
            {"p_actor": 11, "p_branch": 2, "p_reservation": 7, "p_offset": 2, "p_limit": 3})
        self.assertEqual(self.client.get("/api/v1/payments/35/receipt").json()["receipt_number"], "P-35")

    def test_conflicts_missing_reservations_and_dependencies_are_controlled(self):
        body = request_data()
        for code, status in (("AF404", 404), ("AF409", 409), ("AF410", 409), ("AF412", 409),
                             ("AF422", 409), ("AF503", 503), ("PGRST202", 503)):
            with self.subTest(code=code):
                self.db.rpc.return_value.execute.side_effect = APIError({"code": code, "message": "private reference"})
                response = self.client.post(BASE + "/payments", json=body)
                self.assertEqual(response.status_code, status)
                self.assertNotIn("private reference", response.text)
        response = self.client.post(BASE + "/payments", json=body | {"kind": "cargo"})
        self.assertEqual(response.json()["detail"]["code"], "referencia_de_cargo_incompatible")
        self.profile = replace(self.profile, id_sucursal=None)
        self.assertEqual(self.client.get(BASE + "/payments").status_code, 404)

    def test_roles_origin_flags_and_validation_do_not_contact_database(self):
        body = request_data()
        guarantee = {key: value for key, value in body.items() if key != "kind"}
        for role in ("Mantenimiento", "Administrador"):
            self.profile = replace(self.profile, rol=role)
            self.assertEqual(self.client.post(BASE + "/payments", json=body).status_code, 403)
        self.profile = replace(self.profile, rol="Entrega y recepción")
        self.assertEqual(self.client.post(BASE + "/guarantee/movements", json=guarantee).status_code, 403)
        self.assertEqual(self.client.get(BASE + "/payments").status_code, 403)
        self.profile = replace(self.profile, rol="Vendedor")
        self.assertEqual(self.client.post(BASE + "/payments", json=body, headers={"Origin": "https://other.test"}).status_code, 403)
        self.settings.finance_writes_enabled = False
        self.assertEqual(self.client.post(BASE + "/payments", json=body).status_code, 503)
        self.assertEqual(self.client.post(BASE + "/guarantee/movements", json=guarantee).status_code, 503)
        self.settings.finance_writes_enabled = True
        self.settings.audit_enabled = False
        self.assertEqual(self.client.post(BASE + "/payments", json=body).status_code, 503)
        invalid = self.client.post(BASE + "/payments", json=body | {"reference": "1234567812345678"})
        self.assertEqual(invalid.status_code, 422)
        self.assertNotIn("1234567812345678", invalid.text)
        self.db.rpc.assert_not_called()
