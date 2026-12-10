from datetime import date, datetime, timedelta, timezone
from decimal import Decimal
from types import SimpleNamespace
from unittest import TestCase
from unittest.mock import patch
from uuid import uuid4

from fastapi import HTTPException
from fastapi.testclient import TestClient
from postgrest.exceptions import APIError

from app.api.dependencies import get_authenticated_profile
from app.api.routes.financial_operations import unavailable
from app.main import app
from app.models.user import UserProfile
from app.schemas.financial_operations import (
    CancellationEvent, CashMovement, CreditAuthorization, GuaranteeContribution,
    InvoiceLine, Receivable, RefundAuthorization, SettlementSource, VerifiedCharge,
)
from app.schemas.rental_return import ChargeLine
from app.services.finance_service import FinanceConflict
from app.services.financial_operations import (
    CashClosingService, GuaranteeService, InvoiceService, ReceivableService, RefundService, SettlementService,
)

D = Decimal
ZONE = timezone(timedelta(hours=-4))
PICKUP = datetime(2026, 12, 8, 10, tzinfo=ZONE)
TODAY = PICKUP.date()
SAME_ORIGIN = {"Origin": "http://testserver"}


class FinancialRoutesTests(TestCase):
    def setUp(self):
        self.client = TestClient(app)
        self.addCleanup(self.client.close)
        self.addCleanup(app.dependency_overrides.pop, get_authenticated_profile, None)

    def actor(self, role):
        app.dependency_overrides[get_authenticated_profile] = lambda: UserProfile(
            id_perfil=11, tipo_perfil="empleado", rol=role, estado="activo", id_sucursal=2,
            nombre="Ana Pérez", email="ana@example.test",
        )

    def test_foreign_or_absent_settlement(self):
        self.actor("Cajero")
        source = SettlementSource(
            rental_id=1, reservation_id=1, branch_id=3, revision="r1", currency="BOB",
            agreed_price=10, base_accredited=0, custody=0, charges=(), authorized_credit=0,
            open_obligations=(),
        )
        with patch("app.api.routes.financial_operations.read_projection", return_value=source):
            self.assertEqual(self.client.get("/api/v1/rentals/1/settlement").status_code, 404)
            self.assertEqual(self.client.get("/api/v1/rentals/2/settlement").status_code, 404)

    def settlement_call(self, **options):
        return patch("app.api.routes.financial_operations.FinanceRepository.settlement_operation", **options)

    def allow_writes(self):
        self.enterContext(patch("app.api.routes.financial_operations.get_supabase_client"))
        self.enterContext(patch("app.api.routes.financial_operations.require_finance_writes"))
        self.enterContext(patch("app.api.dependencies.get_settings",
                                return_value=SimpleNamespace(frontend_origins=[SAME_ORIGIN["Origin"]])))

    def test_settlement_plan_comes_from_postgresql_and_stays_in_branch(self):
        self.actor("Cajero")
        self.enterContext(patch("app.api.routes.financial_operations.get_supabase_client"))
        plan = {"rental_id": 7, "branch_id": 2, "revision": "a" * 64, "rental_outstanding": "0.00"}
        with self.settlement_call(return_value=plan) as call:
            response = self.client.get("/api/v1/rentals/7/settlement-plan")
        self.assertEqual(response.status_code, 200)
        self.assertEqual(response.json()["revision"], "a" * 64)
        self.assertEqual(call.call_args.args[2:4], ("preview", 7))
        with self.settlement_call(return_value={**plan, "branch_id": 9}):
            self.assertEqual(self.client.get("/api/v1/rentals/7/settlement-plan").status_code, 404)

    def test_settlement_confirmation_maps_missing_authorization(self):
        self.actor("Cajero")
        self.allow_writes()
        body = {"revision": "b" * 64, "key": str(uuid4()), "reference": "Efectivo en caja"}
        with self.settlement_call(side_effect=APIError({"code": "AF403", "message": "authorization"})):
            response = self.client.post("/api/v1/rentals/7/settlement", json=body, headers=SAME_ORIGIN)
        self.assertEqual(response.status_code, 409)
        self.assertEqual(response.json()["detail"]["code"], "autorizacion_requerida")
        receipt = {"rental_id": 7, "settlement_id": str(uuid4()), "deducted": "40.00", "returned": "10.00"}
        with self.settlement_call(return_value=receipt) as call:
            response = self.client.post("/api/v1/rentals/7/settlement", json=body, headers=SAME_ORIGIN)
        self.assertEqual(response.status_code, 201)
        self.assertEqual(call.call_args.args[2], "settle")
        self.assertEqual(call.call_args.args[4]["key"], body["key"])

    def test_settlement_charge_resolution_requires_amount_only_when_calculated(self):
        self.actor("Administrador")
        self.allow_writes()
        response = self.client.post("/api/v1/rentals/7/settlement-plan/charge-resolutions", headers=SAME_ORIGIN, json={
            "revision": "c" * 64, "charge_id": str(uuid4()), "status": "calculado", "reason": "Factura de combustible",
        })
        self.assertEqual(response.status_code, 422)

    def test_wrong_role_cannot_read_cash_closings(self):
        self.actor("Mantenimiento")
        response = self.client.get("/api/v1/cash-closings")
        self.assertEqual(response.status_code, 403)

    def test_reservation_summary_for_payment_writer_stays_unavailable_without_authority(self):
        self.actor("Entrega y recepción")
        error = APIError({"code": "AF503", "message": "Source missing"})
        with patch("app.api.routes.financial_operations.read_projection", side_effect=error):
            response = self.client.get("/api/v1/reservations/1/finance-summary")
        self.assertEqual(response.status_code, 503)
        self.assertEqual(response.headers["Cache-Control"], "no-store")


class FinancialOperationsTests(TestCase):
    def test_cancellation_boundaries(self):
        for hours, rules, value in ((49, "RN018", 100), (48, "RN018", 100), (47, "RN019", 50), (2, "RN020", 0)):
            with self.subTest(hours=hours):
                event = self.event(hours)
                result = RefundService().entitlement(event, ZONE, D(100), "BOB", 2, PICKUP)
                self.assertEqual((result.policy, result.amount), (rules, value))

    def test_no_show_and_unverifiable_time(self):
        event = self.event(0).model_copy(update={"kind": "no_presentacion"})
        self.assertEqual(RefundService().entitlement(event, ZONE, D(100), "BOB", 2, PICKUP).amount, 0)
        with self.assertRaisesRegex(FinanceConflict, "evento_no_verificable"):
            RefundService().entitlement(event, ZONE, D(100), "BOB", 2, PICKUP - timedelta(seconds=1))

    def test_half_requires_exact_scale(self):
        with self.assertRaisesRegex(FinanceConflict, "precision_pendiente"):
            RefundService().entitlement(self.event(47), ZONE, D("0.03"), "BOB", 2, PICKUP)

    def test_owner_exception_and_replay(self):
        event = self.event(1)
        auth = RefundAuthorization(
            authorization_id=uuid4(), reservation_id=1, event_id=event.event_id, revision="r1",
            owner_id=2, reason="Autorización registrada", approved_at=PICKUP, amount=20, currency="BOB",
            original_policy="RN020", used=False,
        )
        service = RefundService()
        result = service.entitlement(event, ZONE, D(100), "BOB", 2, PICKUP, auth)
        self.assertEqual(service.available(result, D(100), D(5)), 15)
        for invalid in ({"used": True}, {"reason": " "}, {"reservation_id": 9}, {"revision": "r2"}):
            with self.subTest(invalid=invalid), self.assertRaises(FinanceConflict):
                service.entitlement(event, ZONE, D(100), "BOB", 2, PICKUP, auth.model_copy(update=invalid))

    def test_guarantee_returns_preserve_method_and_allocation(self):
        service = GuaranteeService()
        contribution = self.contribution()
        self.assertEqual(service.refund(contribution, D(10), "qr", "BOB", verified_state=True,
                                        allocation_approved=True, cancellation=False), 40)
        self.assertEqual(service.refund(contribution, D(50), "qr", "BOB", verified_state=True,
                                        allocation_approved=True, cancellation=True), 0)
        for amount, method, approved in ((D(10), "qr", True), (D(50), "tarjeta", True), (D(50), "qr", False)):
            with self.assertRaises(FinanceConflict):
                service.refund(contribution, amount, method, "BOB", verified_state=True,
                               allocation_approved=approved, cancellation=True)

    def test_deduction_and_reversal(self):
        service = GuaranteeService()
        self.assertEqual(service.deduction(self.contribution(), self.charge(), D(6), authorized=True), 44)
        for charge, amount, authorized in ((self.charge(), D(7), True), (self.charge(), D(6), False),
                                            (self.charge("pendiente"), D(1), True)):
            with self.assertRaises(FinanceConflict):
                service.deduction(self.contribution(), charge, amount, authorized=authorized)
        self.assertEqual(service.remaining(D(3), D(5)), 2)
        with self.assertRaises(FinanceConflict):
            service.remaining(D(3), D(5), linked=True)

    def test_settlement_keeps_pending_custody_and_credit_separate(self):
        charge = self.charge()
        pending = self.charge("pendiente")
        source = SettlementSource(rental_id=1, reservation_id=1, branch_id=2, revision="r1", currency="BOB",
                                  agreed_price=100, base_accredited=100, custody=50,
                                  charges=(charge, pending), authorized_credit=6, open_obligations=())
        service = SettlementService()
        result = service.project(source)
        self.assertEqual((result.due, result.accredited, result.balance, result.custody), (110, 104, 0, 50))
        self.assertFalse(result.ready)
        self.assertTrue(service.project(source.model_copy(update={"charges": (charge,)})).ready)
        with self.assertRaises(FinanceConflict):
            service.project(source.model_copy(update={"charges": (charge, charge)}))

    def test_invoice_lines_and_period(self):
        line = InvoiceLine(source_id=uuid4(), reservation_id=1, vehicle_id=2, starts_on=TODAY,
                           ends_on=TODAY, concept="Alquiler", currency="BOB", subtotal=100, discount=10)
        service = InvoiceService()
        self.assertEqual(service.total((line,), "BOB", True, True, frozenset(), (TODAY, TODAY)), 90)
        for lines, currency, requested, valid, billed in (
            ((line,), "BOB", False, True, frozenset()), ((line,), "BOB", True, False, frozenset()),
            ((line,), "USD", True, True, frozenset()), ((line, line), "BOB", True, True, frozenset()),
            ((line,), "BOB", True, True, frozenset({line.source_id})),
        ):
            with self.assertRaises(FinanceConflict):
                service.total(lines, currency, requested, valid, billed)

    def test_credit_and_debt(self):
        auth = CreditAuthorization(customer_id=1, authorization_id=uuid4(), owner_id=1, revision="r1",
                                   currency="BOB", limit=100, term_days=10, valid_from=TODAY, valid_through=TODAY)
        debt = Receivable(obligation_id=uuid4(), customer_id=1, branch_id=1, currency="BOB",
                          originated_on=TODAY - timedelta(days=10), due_on=TODAY, amount=50, applied=10)
        service = ReceivableService()
        self.assertEqual(service.project(debt, TODAY).status, "vigente")
        self.assertEqual(service.available_credit(1, "BOB", auth, (debt,), TODAY, D(60)), 60)
        self.assertEqual(service.project(debt.model_copy(update={"applied": D(50)}), TODAY).status, "saldada")
        with self.assertRaisesRegex(FinanceConflict, "empresa_en_mora"):
            service.available_credit(1, "BOB", auth, (debt.model_copy(update={"due_on": TODAY - timedelta(days=1)}),), TODAY, D(1))
        with self.assertRaisesRegex(FinanceConflict, "limite"):
            service.available_credit(1, "BOB", auth, (debt,), TODAY, D(61))
        with self.assertRaisesRegex(FinanceConflict, "no_verificable"):
            service.available_credit(1, "BOB", auth, None, TODAY, D(1))

    def test_cash_groups_custody_and_refunds(self):
        rows = tuple(CashMovement(movement_id=uuid4(), actor_id=1, branch_id=1, effective_at=PICKUP,
                                  currency="BOB", method=method, amount=amount, kind=kind)
                     for method, amount, kind in (("efectivo", 100, "cobro"), ("efectivo", 30, "garantia"),
                                                  ("efectivo", 10, "reembolso"), ("efectivo", 7, "deduccion"),
                                                  ("qr", 5, "cobro")))
        service = CashClosingService()
        result = service.totals(rows, 1, 1, "BOB", PICKUP, PICKUP + timedelta(days=1))
        self.assertEqual([(item.method, item.expected_flow) for item in result], [("efectivo", D(120)), ("qr", D(5))])
        self.assertEqual(service.cash_difference(result, D(20), D(135)), -5)
        self.assertEqual(result[0].collections, 100)
        for invalid, branch in ((rows + (rows[0],), 1), (rows, 2),
                                ((rows[0].model_copy(update={"closure_id": uuid4()}),), 1)):
            with self.assertRaises(FinanceConflict):
                service.totals(invalid, 1, branch, "BOB", PICKUP, PICKUP + timedelta(days=1))

    def test_write_remains_blocked_with_flag_enabled(self):
        with self.assertRaises(HTTPException) as blocked:
            unavailable()
        self.assertEqual(blocked.exception.status_code, 503)
        with patch("app.api.routes.financial_operations.require_finance_writes"):
            with self.assertRaises(HTTPException) as unavailable_source:
                unavailable()
        self.assertEqual(unavailable_source.exception.detail["code"], "autoridad_financiera_no_disponible")

    @staticmethod
    def event(hours):
        return CancellationEvent(reservation_id=1, event_id=uuid4(), revision="r1", kind="cancelacion",
                                 effective_at=PICKUP - timedelta(hours=hours), pickup_at=PICKUP)

    @staticmethod
    def contribution():
        return GuaranteeContribution(movement_id=uuid4(), reservation_id=1, method="qr", currency="BOB",
                                     accredited=50, deducted=0, returned=0, reversed=0)

    @staticmethod
    def charge(status="calculado"):
        return VerifiedCharge(charge_id=uuid4(), revision="r1", paid=4 if status == "calculado" else 0, deducted=0,
                              line=ChargeLine(concept="combustible", status=status, currency="BOB",
                                              amount=10 if status == "calculado" else None, reason="prueba"))
