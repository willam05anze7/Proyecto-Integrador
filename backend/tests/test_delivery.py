from dataclasses import replace
from datetime import date, datetime, timezone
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
from app.api.routes.deliveries import get_delivery_service
from app.main import app
from app.models.delivery import (
    CustomerEligibility, CustomerReader, DeliveryEvidence, DriverEligibility, EvidenceReader, PaymentReader,
    PaymentVerification, RentalTerms, ReservationForHandover, ReservationReader, TermsReader, VehicleFitness,
    VehicleFitnessReader,
)
from app.models.user import UserProfile
from app.repositories.rental_repository import DeliveryStore, RentalRepository
from app.schemas.delivery import DeliveryConfirmation, DeliveryReceipt, PrepareDelivery
from app.services.delivery_service import DeliveryConflict, DeliveryService, DeliveryUnavailable


START = datetime(2030, 1, 10, 15, tzinfo=timezone.utc)
END = datetime(2030, 1, 14, 15, tzinfo=timezone.utc)
ORIGIN = "https://delivery.example.test"
PATH = "/api/v1/deliveries"


class DeliveryTests(TestCase):
    def setUp(self):
        self.actor = UserProfile(12, "Prueba", "actor@example.test", "empleado", "activo", "Entrega y recepción", "Centro", 2)
        self.reservation = ReservationForHandover(7, "r1", "confirmada", 3, 6, 4, START, END, 2, 5, "t1")
        self.driver = DriverEligibility(3, date(1999, 1, 1), True, True, date(2020, 1, 1), date(2031, 1, 1), True)
        self.customer = CustomerEligibility(3, True, True, (self.driver,), True)
        self.terms_data = RentalTerms("t1", "BOB", Decimal(500), Decimal(200), "unlimited", None, (), "Términos de prueba", "v1", "p1")
        self.payment = PaymentVerification("BOB", True, Decimal(150), ("advance",), True, Decimal(200), ("deposit",))
        self.vehicle = VehicleFitness(6, "disponible", 900, frozenset({4}), True, True, True, True, True, True, True)
        self.reservations = Mock(spec=ReservationReader)
        self.reservations.get.return_value = self.reservation
        self.reservations.candidates.return_value = [self.reservation]
        self.customers = Mock(spec=CustomerReader)
        self.customers.eligibility.return_value = self.customer
        self.terms = Mock(spec=TermsReader)
        self.terms.confirmed_terms.return_value = self.terms_data
        self.payments = Mock(spec=PaymentReader)
        self.payments.verification.return_value = self.payment
        self.fitness = Mock(spec=VehicleFitnessReader)
        self.fitness.fitness.return_value = self.vehicle
        self.evidence = Mock(spec=EvidenceReader)
        self.store = Mock(spec=DeliveryStore)
        self.store.replay.return_value = None
        self.receipt = DeliveryReceipt(
            rental_id=15, reservation_id=7, vehicle_id=6, contract_id=22, inspection_id=uuid4(), confirmed_at=START,
        )
        self.store.confirm.return_value = self.receipt
        self.service = DeliveryService(reservations=self.reservations, customers=self.customers, terms=self.terms,
                                       payments=self.payments, fitness=self.fitness, evidence=self.evidence, store=self.store)
        self.prepare_request = PrepareDelivery(reservation_id=7, expected_revision="r1")

    def confirmation(self):
        preparation = self.service.prepare(self.actor, self.prepare_request)
        self.store.preparation.return_value = preparation
        photo, signature = uuid4(), uuid4()
        self.evidence.for_preparation.return_value = [
            DeliveryEvidence(photo, preparation.id, 7, "photo", "a" * 64, "image/png", 200, START, START,
                             "provisional", contract_sha256=preparation.contract_sha256),
            DeliveryEvidence(signature, preparation.id, 7, "signature", "b" * 64, "image/png", 200, START, START,
                             "provisional", preparation.contract_sha256, 3, True),
        ]
        return DeliveryConfirmation.model_validate({
            **self.prepare_request.model_dump(),
            "preparation_id": preparation.id, "contract_sha256": preparation.contract_sha256,
            "signature_id": signature, "idempotency_key": uuid4(),
            "inspection": {"vehicle_id": 6, "mileage": 901, "fuel": "lleno", "physical_condition": "Sin daños",
                           "accessories": [{"id": 4, "condition": "Presente"}], "photo_ids": [photo]},
        })

    def test_confirmed_reservation_prepares_and_confirms_with_verified_advance_without_full_payment(self):
        request = self.confirmation()
        saved = self.store.save_preparation.call_args.args[2]
        self.assertEqual(saved.status, "preliminar")
        self.assertEqual(saved.contract.return_branch_id, 5)
        self.assertEqual(self.service.confirm(self.actor, request), self.receipt)
        actor, branch, sent, digest = self.store.confirm.call_args.args
        self.assertEqual((actor, branch, sent), (12, 2, request))
        self.assertEqual(self.store.replay.call_args.args, (12, 2, request.idempotency_key, digest))

    def test_business_rule_failures_are_distinct_from_unknown_dependencies(self):
        for port, method, original, updates, code in (
            (self.reservations, "get", self.reservation, {"status": "pendiente de pago"}, "reserva_confirmada"),
            (self.customers, "eligibility", self.customer, {"unblocked": False}, "cliente_habilitado"),
            (self.customers, "eligibility", self.customer, {"identity_verified": False}, "documentos"),
            (self.payments, "verification", self.payment, {"advance_accredited": False}, "adelanto"),
            (self.payments, "verification", self.payment, {"deposit_accredited": False}, "garantia"),
            (self.fitness, "fitness", self.vehicle, {"operating_status": "reservado"}, "estado_vehiculo"),
            (self.fitness, "fitness", self.vehicle, {"operating_status": "mantenimiento"}, "estado_vehiculo"),
            (self.fitness, "fitness", self.vehicle, {"tracker_active": False}, "rastreador"),
            (self.fitness, "fitness", self.vehicle, {"no_active_rental": False}, "alquiler_incompatible"),
            (self.fitness, "fitness", self.vehicle, {"no_incompatible_transfer": False}, "traslado_incompatible"),
        ):
            with self.subTest(code=code, updates=updates):
                mock = getattr(port, method)
                mock.return_value = replace(original, **updates)
                try:
                    with self.assertRaises(DeliveryConflict) as failure:
                        self.service.prepare(self.actor, self.prepare_request)
                    self.assertIn(code, [c.code for c in failure.exception.requirements if c.status == "incumplido"])
                finally:
                    mock.return_value = original
        self.store.save_preparation.assert_not_called()

    def test_license_age_and_experience_of_every_driver(self):
        for updates, code in (
            ({"license_valid_until": date(2029, 12, 31)}, "vigencia_licencia"),
            ({"license_valid_until": date(2030, 1, 12)}, "vigencia_licencia"),
            ({"license_issued_on": date(2029, 3, 1)}, "antiguedad_licencia"),
            ({"category_experience_met": False}, "experiencia"),
            ({"birth_date": date(2011, 1, 1)}, "edad"),
            ({"identity_verified": False}, "documentos"),
        ):
            with self.subTest(code=code, updates=updates):
                second = replace(self.driver, id=10, **updates)
                self.customers.eligibility.return_value = replace(self.customer, drivers=(self.driver, second))
                with self.assertRaises(DeliveryConflict) as failure:
                    self.service.prepare(self.actor, self.prepare_request)
                self.assertIn(code, [c.code for c in failure.exception.requirements if c.status == "incumplido"])

    def test_no_confirmation_with_unknown_insurance_or_maintenance(self):
        for field, code in (("mandatory_insurance_valid", "seguro_obligatorio"), ("no_urgent_maintenance", "mantenimiento_urgente")):
            with self.subTest(field=field):
                self.fitness.fitness.return_value = replace(self.vehicle, **{field: None})
                detail = self.service.candidate(self.actor, 7)
                self.assertEqual({c.code: c.status for c in detail.requirements}[code], "no_verificable")
                with self.assertRaises(DeliveryUnavailable):
                    self.service.prepare(self.actor, self.prepare_request)

    def test_invalid_mileage_fuel_and_absent_photos(self):
        request = self.confirmation()
        for changes in ({"mileage": -1}, {"mileage": 900.5}, {"fuel": "medio"}, {"photo_ids": []}):
            with self.subTest(changes=changes), self.assertRaises(ValidationError):
                DeliveryConfirmation.model_validate(request.model_dump() | {"inspection": request.inspection.model_dump() | changes})
        lower = request.inspection.model_copy(update={"mileage": 899})
        with self.assertRaisesRegex(DeliveryConflict, "kilometraje_inferior"):
            self.service.confirm(self.actor, request.model_copy(update={"inspection": lower}))
        self.store.confirm.assert_not_called()

    def test_missing_evidence_wrong_signature_version_and_modified_contract(self):
        request = self.confirmation()
        photo, signature = self.evidence.for_preparation.return_value
        for metadata, code in (
            ([photo], "evidencias_incompletas"),
            ([replace(photo, preparation_id=uuid4()), signature], "evidencia_invalida"),
            ([replace(photo, contract_sha256="f" * 64), signature], "evidencia_invalida"),
            ([photo, replace(signature, contract_sha256="f" * 64)], "firma_no_verificada"),
            ([photo, replace(signature, mime="image/jpeg")], "firma_no_verificada"),
        ):
            self.evidence.for_preparation.return_value = metadata
            with self.subTest(code=code), self.assertRaisesRegex(DeliveryConflict, code):
                self.service.confirm(self.actor, request)
        self.terms.confirmed_terms.return_value = replace(self.terms_data, terms_text="Texto cambiado")
        with self.assertRaisesRegex(DeliveryConflict, "contrato_modificado"):
            self.service.confirm(self.actor, request)
        self.store.confirm.assert_not_called()

    def test_replay_uses_existing_receipt_without_requiring_confirmed_reservation_again(self):
        request = self.confirmation()
        first_photo = self.evidence.for_preparation.return_value[0]
        second_photo = replace(first_photo, id=uuid4())
        self.evidence.for_preparation.return_value.append(second_photo)
        inspection = request.inspection.model_copy(update={"photo_ids": (first_photo.id, second_photo.id)})
        request = request.model_copy(update={"inspection": inspection})
        first = self.service.confirm(self.actor, request)
        first_digest = self.store.confirm.call_args.args[3]
        self.store.replay.return_value = first
        self.reservations.get.return_value = replace(self.reservation, status="en curso")
        reordered = inspection.model_copy(update={"photo_ids": tuple(reversed(inspection.photo_ids))})
        self.assertEqual(self.service.confirm(self.actor, request.model_copy(update={"inspection": reordered})), first)
        self.assertEqual(self.store.replay.call_args.args[3], first_digest)
        self.store.confirm.assert_called_once()

    def test_repository_submits_confirmation_as_one_rpc(self):
        request = self.confirmation()
        client = Mock()
        client.rpc.return_value.execute.return_value.data = self.receipt.model_dump(mode="json")
        receipt = RentalRepository(client).confirm(12, 2, request, "f" * 64)
        self.assertEqual(receipt, self.receipt)
        client.rpc.assert_called_once_with("autoruta_confirm_delivery", {
            "p_actor": 12, "p_branch": 2, "p_request": request.model_dump(mode="json"), "p_intent_sha256": "f" * 64,
        })

    def test_http_authorization_scoping_and_availability(self):
        old = app.dependency_overrides.copy()
        self.addCleanup(lambda: (app.dependency_overrides.clear(), app.dependency_overrides.update(old)))
        profile = self.actor
        service = self.service
        app.dependency_overrides.update({
            get_authenticated_profile: lambda: profile, get_optional_audit: lambda: None,
            get_delivery_service: lambda: service,
        })
        settings = SimpleNamespace(frontend_origins=[ORIGIN], audit_enabled=True, handover_writes_enabled=True,
                                   handover_evidence_enabled=True)
        for module in ("app.api.dependencies", "app.api.routes.deliveries"):
            self.enterContext(patch(f"{module}.get_settings", return_value=settings))
        client = TestClient(app, base_url=ORIGIN, headers={"Origin": ORIGIN})
        self.addCleanup(client.close)
        foreign = replace(self.reservation, id=9, pickup_branch_id=3)
        self.reservations.candidates.return_value = [self.reservation, foreign]
        response = client.get(PATH + "/candidates")
        self.assertEqual(response.status_code, 200)
        self.assertEqual([row["reservation_id"] for row in response.json()], [7])
        self.assertNotIn("customer_id", response.json()[0])
        self.reservations.get.return_value = foreign
        self.assertEqual(client.get(PATH + "/candidates/9").status_code, 404)
        self.reservations.get.return_value = self.reservation
        profile = replace(self.actor, rol="Administrador")
        self.assertEqual(client.get(PATH + "/candidates/7").status_code, 200)
        self.assertEqual(client.post(PATH + "/preparations", json=self.prepare_request.model_dump()).status_code, 403)
        profile = replace(self.actor, tipo_perfil="cliente", rol=None)
        self.assertEqual(client.get(PATH + "/candidates/7").status_code, 403)
        profile = self.actor
        settings.handover_writes_enabled = False
        self.assertEqual(client.post(PATH + "/preparations", json=self.prepare_request.model_dump()).status_code, 503)
        self.store.save_preparation.assert_not_called()
        settings.handover_writes_enabled = True
        body = self.prepare_request.model_dump()
        response = client.post(PATH + "/preparations", json=body | {"expected_revision": "r0"})
        self.assertEqual(response.status_code, 409)
        self.assertEqual(response.json()["detail"]["code"], "revision_modificada")
        request = self.confirmation()
        settings.handover_evidence_enabled = False
        self.assertEqual(client.post(PATH, json=request.model_dump(mode="json")).status_code, 503)
        settings.handover_evidence_enabled = True
        self.store.replay.side_effect = APIError({"code": "AD410", "message": "private detail"})
        conflict = client.post(PATH, json=request.model_dump(mode="json"))
        self.assertEqual(conflict.status_code, 409)
        self.assertNotIn("private detail", conflict.text)
        service = DeliveryService()
        self.assertEqual(client.get(PATH + "/candidates").status_code, 503)
        self.assertEqual(client.post(PATH, json=request.model_dump(mode="json")).status_code, 503)
