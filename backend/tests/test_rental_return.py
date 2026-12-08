from dataclasses import replace
from datetime import datetime, timedelta, timezone
from decimal import Decimal
from types import SimpleNamespace
from unittest import TestCase
from unittest.mock import Mock, patch
from uuid import uuid4

from fastapi.testclient import TestClient
from postgrest.exceptions import APIError
from pydantic import ValidationError

from app.api.audit_dependencies import get_optional_audit
from app.api.dependencies import get_authenticated_profile
from app.api.routes.rentals import get_cleaning_service, get_return_service
from app.main import app
from app.models.delivery import VehicleFitness
from app.models.rental_return import (
    CleaningFitnessReader, CleaningRelease, NextPickup, ReturnAuthorization, ReturnChargePolicy, ReturnEvidence,
    ReturnEvidenceReader, ReturnOperations, ReturnPolicyReader, UpcomingReservation, UpcomingReservationReader,
)
from app.models.user import UserProfile
from app.repositories.rental_repository import CleaningStore, RentalRepository, ReturnStore
from app.schemas.delivery import ContractDocument, InspectedAccessory
from app.schemas.rental_return import (
    CleaningReceipt, CleaningTask, OriginalInspection, PrepareReturn, RentalDetail,
    ReturnConfirmation, ReturnInspection, ReturnReceipt,
)
from app.services.cleaning_service import CleaningService
from app.services.delivery_service import DeliveryConflict, DeliveryNotFound, DeliveryUnavailable
from app.services.return_charges import InspectionComparator, ReturnChargeCalculator
from app.services.return_service import ReturnService


START = datetime(2031, 1, 10, 15, tzinfo=timezone.utc)
DUE = START + timedelta(days=2)
ORIGIN = "https://return.example.test"
ACTOR = UserProfile(12, "Prueba", "actor@example.test", "empleado", "activo", "Entrega y recepción", "Centro", 2)
CLEANER = replace(ACTOR, rol="Mantenimiento")
CONTRACT = ContractDocument(
    reservation_id=3, revision="reservation-v1", customer_id=4, driver_ids=(4,), vehicle_id=5,
    pickup_branch_id=1, return_branch_id=2, starts_at=START, ends_at=DUE, terms_version="t1",
    template_version="v1", currency="BOB", confirmed_price=Decimal(800), deposit_required=Decimal(200),
    mileage_plan="daily_limit", daily_km=100, extras=(), terms_text="Términos sintéticos", return_policy_reference="policy",
)
POLICY = ReturnChargePolicy(
    "policy", "v1", "BOB", liters_per_point=Decimal("0.5"), fuel_per_liter=Decimal(7), refill_fee=Decimal(10),
    agreed_km_allowance=200, per_extra_km=Decimal(2), late_day_threshold_hours=Decimal(3),
    late_hourly=Decimal(12), late_daily=Decimal(90), hourly_rounding="up", special_cleaning_amount=Decimal(20),
)
ORIGINAL = OriginalInspection(
    mileage=1000, fuel_percent=100, physical_condition="Sin daños",
    accessories=(InspectedAccessory(id=8, condition="Sin daños"),), evidence_ids=(uuid4(),),
)
RENTAL = RentalDetail(
    rental_id=7, reservation_id=3, vehicle_id=5, receive_branch_id=2, revision="r1", state="activo",
    started_at=START, due_at=DUE, customer_id=4, contract_id=6, contract=CONTRACT, original_inspection=ORIGINAL,
)


def inspection(**changes) -> ReturnInspection:
    return ReturnInspection.model_validate({
        "mileage": 1110, "fuel_percent": 100, "physical_condition": "Sin daños", "cleaning": "no_requiere",
        "accessories": [{"id": 8, "present": True}], "photo_ids": [uuid4()],
    } | changes)


class ReturnChargeTests(TestCase):
    def test_charge_amount_serializes_as_exact_fixed_point(self):
        returned = inspection(fuel_percent=99)
        policy = replace(POLICY, liters_per_point=Decimal(1), fuel_per_liter=Decimal("1E-8"))
        _, lines = self.calculate(returned, policy)
        self.assertEqual(lines["combustible"].model_dump(mode="json")["amount"], "0.00000001")

    def calculate(self, returned=None, policy=POLICY, terms=CONTRACT, seconds=0):
        facts = InspectionComparator().compare(ORIGINAL, returned or inspection(), DUE, DUE + timedelta(seconds=seconds))
        return facts, {line.concept: line for line in ReturnChargeCalculator().calculate(facts, terms, policy)}

    def test_fuel_full_missing_and_incomplete_conversion(self):
        _, full = self.calculate()
        self.assertEqual(full["combustible"].status, "no_aplicable")
        self.assertEqual(full["llenado"].status, "no_aplicable")
        returned = inspection(fuel_percent=80)
        facts, lines = self.calculate(returned)
        self.assertEqual(facts.missing_fuel_points, 20)
        self.assertEqual(lines["combustible"].amount, Decimal(70))
        self.assertEqual(lines["llenado"].amount, Decimal(10))
        _, incomplete = self.calculate(returned, replace(POLICY, liters_per_point=None, refill_fee=None))
        for concept in ("combustible", "llenado"):
            self.assertEqual(incomplete[concept].status, "pendiente")
            self.assertIsNone(incomplete[concept].amount)

    def test_free_mileage_no_excess_and_agreed_excess(self):
        returned = inspection(mileage=1230)
        _, free = self.calculate(returned, None, CONTRACT.model_copy(update={"mileage_plan": "unlimited", "daily_km": None}))
        self.assertEqual(free["kilometraje"].status, "no_aplicable")
        _, within = self.calculate()
        self.assertEqual(within["kilometraje"].status, "no_aplicable")
        _, excess = self.calculate(returned)
        self.assertEqual(excess["kilometraje"].quantity, Decimal(30))
        self.assertEqual(excess["kilometraje"].amount, Decimal(60))
        _, unknown = self.calculate(returned, None)
        self.assertIsNone(unknown["kilometraje"].amount)

    def test_late_operation_grace_hour_threshold_and_missing_policy(self):
        facts, grace = self.calculate(seconds=3600)
        self.assertEqual(facts.late_seconds, 3600)
        self.assertEqual(grace["retraso"].status, "no_aplicable")
        _, hourly = self.calculate(seconds=3601)
        self.assertEqual(hourly["retraso"].amount, Decimal(12))
        _, daily = self.calculate(seconds=10801)
        self.assertEqual(daily["retraso"].unit, "dia")
        self.assertEqual(daily["retraso"].amount, Decimal(90))
        _, unknown = self.calculate(policy=replace(POLICY, hourly_rounding=None), seconds=3601)
        self.assertEqual(unknown["retraso"].status, "pendiente")
        self.assertIsNone(unknown["retraso"].amount)

    def test_ordinary_special_and_pending_damage_or_missing_accessory(self):
        photo = uuid4()
        damage = {"affected_area": "Puerta", "description": "Rayón", "needs_review": True, "photo_ids": [photo]}
        returned = inspection(
            cleaning="ordinaria", physical_condition="Rayón", photo_ids=[photo], damages=[damage],
            accessories=[{"id": 8, "present": False}],
        )
        facts, charges = self.calculate(returned)
        self.assertEqual(facts.missing_accessory_ids, (8,))
        self.assertTrue(facts.condition_changed)
        self.assertEqual(charges["limpieza"].status, "no_aplicable")
        for concept in ("danos", "accesorios"):
            self.assertEqual(charges[concept].status, "pendiente")
            self.assertIsNone(charges[concept].amount)
        special = returned.model_copy(update={"cleaning": "especial"})
        self.assertEqual(self.calculate(special)[1]["limpieza"].amount, Decimal(20))
        self.assertEqual(self.calculate(special, None)[1]["limpieza"].status, "pendiente")


class ReturnTests(TestCase):
    def setUp(self):
        self.store = Mock(spec=ReturnStore)
        self.store.rental.return_value = RENTAL
        self.store.rentals.return_value = [RENTAL]
        self.store.late_rentals.return_value = [RENTAL]
        self.store.replay_return.return_value = None
        self.policy = Mock(spec=ReturnPolicyReader)
        self.policy.for_rental.return_value = POLICY
        self.evidence = Mock(spec=ReturnEvidenceReader)
        self.operations = Mock(spec=ReturnOperations)
        self.operations.authorize.return_value = ReturnAuthorization(1000, "disponible", True, False)
        self.upcoming = Mock(spec=UpcomingReservationReader)
        self.now = DUE
        self.service = ReturnService(
            store=self.store, policies=self.policy, evidence=self.evidence, operations=self.operations,
            upcoming=self.upcoming, clock=lambda: self.now,
        )

    def prepare(self, returned=None, revision="r1"):
        return self.service.prepare(ACTOR, 7, PrepareReturn(expected_revision=revision, inspection=returned or inspection()))

    def confirmation(self, returned=None):
        prepared = self.prepare(returned)
        self.store.return_preparation.return_value = prepared
        photo, signature = prepared.inspection.photo_ids[0], uuid4()
        self.evidence.for_preparation.return_value = [
            ReturnEvidence(photo, prepared.id, 3, "photo", "a" * 64, "image/jpeg", 100, DUE, DUE,
                           "provisional", rental_id=7, act_sha256=prepared.act_sha256),
            ReturnEvidence(signature, prepared.id, 3, "signature", "b" * 64, "image/png", 100, DUE, DUE,
                           "provisional", signer_customer_id=4, signature_verified=True, rental_id=7,
                           act_sha256=prepared.act_sha256),
        ]
        request = ReturnConfirmation(
            expected_revision="r1", inspection=prepared.inspection, preparation_id=prepared.id,
            act_sha256=prepared.act_sha256, signature_id=signature, idempotency_key=uuid4(),
        )
        self.store.confirm_return.return_value = ReturnReceipt(
            return_id=11, rental_id=7, inspection_id=uuid4(), received_at=DUE,
            vehicle_status="disponible", charges=prepared.estimated_charges,
        )
        return request

    def test_active_preparation_and_one_confirmation_with_no_financial_liquidation(self):
        self.assertEqual(self.service.rentals(ACTOR, True, 7, 0, 10)[0].state, "activo")
        self.store.rentals.assert_called_once_with(12, 2, True, 7, 0, 10)
        request = self.confirmation()
        prepared = self.store.save_return_preparation.call_args.args[2]
        self.assertEqual(prepared.status, "preliminar")
        self.assertEqual(prepared.rental.original_inspection, ORIGINAL)
        result = self.service.confirm(ACTOR, 7, request)
        self.assertEqual(result.financial_status, "no_liquidado")
        self.assertNotIn("garantia_devuelta", result.model_dump())
        self.store.confirm_return.assert_called_once()
        self.assertEqual(self.store.confirm_return.call_args.args[:3], (12, 2, 7))

    def test_missing_closed_inconsistent_wrong_branch_and_stale_revision(self):
        for rental, error in (
            (None, DeliveryNotFound), (RENTAL.model_copy(update={"receive_branch_id": 6}), DeliveryNotFound),
            (RENTAL.model_copy(update={"state": "cerrado"}), DeliveryConflict),
            (RENTAL.model_copy(update={"state": "inconsistente"}), DeliveryConflict),
        ):
            with self.subTest(rental=rental, error=error):
                self.store.rental.return_value = rental
                with self.assertRaises(error):
                    self.prepare()
        self.store.rental.return_value = RENTAL
        with self.assertRaisesRegex(DeliveryConflict, "revision_modificada"):
            self.prepare(revision="old")

    def test_invalid_mileage_fuel_history_and_arbitrary_amount(self):
        for changes in ({"mileage": -1}, {"mileage": 1001.5}, {"fuel_percent": 101}, {"fuel_percent": -1}, {"amount": 80}):
            with self.subTest(changes=changes), self.assertRaises(ValidationError):
                inspection(**changes)
        with self.assertRaisesRegex(DeliveryConflict, "kilometraje_inferior_a_entrega"):
            self.prepare(inspection(mileage=999))
        request = self.confirmation()
        self.operations.authorize.return_value = ReturnAuthorization(1200, "disponible", True, False)
        with self.assertRaisesRegex(DeliveryConflict, "kilometraje_inferior_al_historial"):
            self.service.confirm(ACTOR, 7, request)
        self.store.confirm_return.assert_not_called()

    def test_signature_changed_act_and_foreign_evidence(self):
        request = self.confirmation()
        photo, signature = self.evidence.for_preparation.return_value
        for records, code in (
            ([replace(photo, rental_id=8), signature], "evidencia_invalida"),
            ([replace(photo, act_sha256="f" * 64), signature], "evidencia_invalida"),
            ([photo, replace(signature, act_sha256="f" * 64)], "firma_no_verificada"),
            ([photo, replace(signature, contract_sha256="f" * 64)], "firma_no_verificada"),
            ([photo, replace(signature, mime="image/jpeg")], "firma_no_verificada"),
        ):
            self.evidence.for_preparation.return_value = records
            with self.subTest(code=code), self.assertRaisesRegex(DeliveryConflict, code):
                self.service.confirm(ACTOR, 7, request)
        changed = request.inspection.model_copy(update={"observations": "Otro contenido"})
        with self.assertRaisesRegex(DeliveryConflict, "acta_modificada"):
            self.service.confirm(ACTOR, 7, request.model_copy(update={"inspection": changed}))
        self.store.confirm_return.assert_not_called()

    def test_pending_finance_needs_explicit_policy_and_dirty_car_cannot_release(self):
        request = self.confirmation(inspection(fuel_percent=75, cleaning="ordinaria"))
        self.policy.for_rental.return_value = None
        with self.assertRaisesRegex(DeliveryConflict, "vehiculo_no_liberable"):
            self.service.confirm(ACTOR, 7, request)
        self.operations.authorize.return_value = ReturnAuthorization(1000, "en limpieza", True, False)
        with self.assertRaises(DeliveryUnavailable):
            self.service.confirm(ACTOR, 7, request)
        task_id = uuid4()
        self.store.confirm_return.return_value = self.store.confirm_return.return_value.model_copy(
            update={"cleaning_task_id": task_id, "vehicle_status": "en limpieza"},
        )
        self.operations.authorize.return_value = ReturnAuthorization(1000, "en limpieza", True, True)
        self.assertEqual(self.service.confirm(ACTOR, 7, request).cleaning_task_id, task_id)

    def test_physical_receipt_requires_approved_separation_even_with_all_charges_determined(self):
        request = self.confirmation()
        self.operations.authorize.return_value = ReturnAuthorization(1000, "disponible", False, False)
        with self.assertRaises(DeliveryUnavailable) as failure:
            self.service.confirm(ACTOR, 7, request)
        self.assertEqual(failure.exception.requirements[0].code, "recepcion_sin_liquidacion")
        self.store.confirm_return.assert_not_called()

    def test_late_impact_is_independent_of_grace_and_next_reservation_unavailable(self):
        self.now = DUE + timedelta(minutes=20)
        self.upcoming.next_pickup.return_value = UpcomingReservation(False)
        self.assertEqual(self.service.late(ACTOR, 0, 25)[0].next_reservation_impact, "no_verificable")
        for minutes, expected in ((119, "afectada"), (120, "sin_impacto")):
            with self.subTest(minutes=minutes):
                self.upcoming.next_pickup.return_value = UpcomingReservation(
                    True, NextPickup(5, 5, self.now + timedelta(minutes=minutes)),
                )
                alert = self.service.late(ACTOR, 0, 25)[0]
                self.assertEqual(alert.late_seconds, 1200)
                self.assertEqual(alert.next_reservation_impact, expected)

    def test_replay_closed_rental_avoids_duplicate_write_and_repository_uses_one_rpc(self):
        request = self.confirmation()
        receipt = self.service.confirm(ACTOR, 7, request)
        self.store.replay_return.return_value = receipt
        self.store.rental.return_value = RENTAL.model_copy(update={"state": "cerrado"})
        self.assertEqual(self.service.confirm(ACTOR, 7, request), receipt)
        self.store.replay_return.return_value = None
        with self.assertRaisesRegex(DeliveryConflict, "alquiler_no_activo"):
            self.service.confirm(ACTOR, 7, request.model_copy(update={"idempotency_key": uuid4()}))
        self.store.confirm_return.assert_called_once()
        client = Mock()
        client.rpc.return_value.execute.return_value.data = receipt.model_dump(mode="json")
        self.assertEqual(RentalRepository(client).confirm_return(12, 2, 7, request, "f" * 64, "v1"), receipt)
        client.rpc.assert_called_once()
        self.assertEqual(client.rpc.call_args.args[0], "autoruta_confirm_return")

    def test_http_permissions_flags_missing_adapter_and_idempotency_conflict(self):
        previous = app.dependency_overrides.copy()
        self.addCleanup(lambda: (app.dependency_overrides.clear(), app.dependency_overrides.update(previous)))
        actor = ACTOR
        service = self.service
        app.dependency_overrides.update({
            get_authenticated_profile: lambda: actor, get_optional_audit: lambda: None,
            get_return_service: lambda: service, get_cleaning_service: lambda: CleaningService(),
        })
        settings = SimpleNamespace(frontend_origins=[ORIGIN], audit_enabled=True, handover_writes_enabled=True,
                                   handover_evidence_enabled=True)
        for module in ("app.api.dependencies", "app.api.routes.deliveries"):
            self.enterContext(patch(f"{module}.get_settings", return_value=settings))
        client = TestClient(app, base_url=ORIGIN, headers={"Origin": ORIGIN})
        self.addCleanup(client.close)
        self.assertEqual(client.get("/api/v1/rentals/late").status_code, 200)
        self.assertNotIn("customer_id", client.get("/api/v1/rentals").json()[0])
        actor = replace(ACTOR, rol="Administrador")
        self.assertEqual(client.get("/api/v1/rentals/7").status_code, 200)
        request = self.confirmation().model_dump(mode="json")
        path = "/api/v1/rentals/7/return"
        self.assertEqual(client.post(path, json=request).status_code, 403)
        actor = replace(ACTOR, tipo_perfil="cliente", rol=None)
        self.assertEqual(client.get("/api/v1/rentals").status_code, 403)
        actor = ACTOR
        self.assertEqual(client.get("/api/v1/cleaning-tasks").status_code, 403)
        settings.handover_writes_enabled = False
        self.assertEqual(client.post(path, json=request).status_code, 503)
        self.store.confirm_return.assert_not_called()
        settings.handover_writes_enabled = True
        settings.handover_evidence_enabled = False
        self.assertEqual(client.post(path, json=request).status_code, 503)
        settings.handover_evidence_enabled = True
        self.store.replay_return.side_effect = APIError({"code": "AD410", "message": "detalle privado"})
        response = client.post(path, json=request)
        self.assertEqual(response.status_code, 409)
        self.assertEqual(response.json()["detail"]["code"], "idempotencia_en_conflicto")
        self.assertNotIn("detalle privado", response.text)
        service = ReturnService()
        self.assertEqual(client.post(path, json=request).status_code, 503)
        actor = CLEANER
        self.assertEqual(client.get("/api/v1/cleaning-tasks").status_code, 503)

    def test_missing_list_projection_is_an_unavailable_dependency(self):
        previous = app.dependency_overrides.copy()
        self.addCleanup(lambda: (app.dependency_overrides.clear(), app.dependency_overrides.update(previous)))
        db = Mock()
        db.rpc.return_value.execute.return_value.data = None
        repository = RentalRepository(db)
        app.dependency_overrides.update({
            get_authenticated_profile: lambda: ACTOR,
            get_optional_audit: lambda: None,
            get_return_service: lambda: ReturnService(store=repository),
        })
        with TestClient(app, base_url=ORIGIN) as client:
            for path in ("/api/v1/rentals", "/api/v1/rentals/late"):
                with self.subTest(path=path):
                    self.assertEqual(client.get(path).status_code, 503)


class CleaningTests(TestCase):
    def test_pending_tasks_and_completion_never_release_blocked_or_unverified_vehicle(self):
        store = Mock(spec=CleaningStore)
        fitness = Mock(spec=CleaningFitnessReader)
        service = CleaningService(store, fitness)
        task = CleaningTask(id=uuid4(), return_id=11, vehicle_id=5, branch_id=2, state="pendiente", created_at=DUE)
        store.cleaning_tasks.return_value = [task]
        store.cleaning_task.return_value = task
        store.replay_cleaning.return_value = None
        self.assertEqual(service.queue(CLEANER, 0, 25), [task])
        store.cleaning_tasks.assert_called_once_with(12, 2, 0, 25)
        vehicle = VehicleFitness(5, "en limpieza", 1100, frozenset(), True, True, True, True, True, True, True)
        finished = task.model_copy(update={"state": "completada", "completed_at": DUE, "completed_by": 12})
        for conditions, should_release in (
            (CleaningRelease(replace(vehicle, no_urgent_maintenance=False), True, True, True, True), False),
            (CleaningRelease(replace(vehicle, mandatory_insurance_valid=None), True, True, True, True), False),
            (CleaningRelease(replace(vehicle, operating_status="en taller"), True, True, False, True), False),
            (CleaningRelease(vehicle, True, True, True, None), False),
            (None, False),
            (CleaningRelease(vehicle, True, True, True, True), True),
        ):
            with self.subTest(conditions=conditions):
                fitness.release_conditions.return_value = conditions
                store.complete_cleaning.return_value = CleaningReceipt(
                    task=finished, vehicle_status="disponible" if should_release else "en limpieza", released=should_release,
                )
                key = uuid4()
                self.assertEqual(service.complete(CLEANER, task.id, key).released, should_release)
                store.complete_cleaning.assert_called_with(12, 2, task.id, key, should_release)
        store.replay_cleaning.return_value = store.complete_cleaning.return_value
        self.assertEqual(service.complete(CLEANER, task.id, key), store.replay_cleaning.return_value)
        self.assertEqual(store.complete_cleaning.call_count, 6)
