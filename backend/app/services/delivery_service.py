from dataclasses import dataclass
import re

from app.core.image_upload import FORMATS
from app.models.delivery import (
    CustomerEligibility, CustomerReader, EvidenceReader, PaymentReader, RentalTerms,
    ReservationForHandover, ReservationReader, TermsReader, VehicleFitness, VehicleFitnessReader,
)
from app.models.user import UserProfile
from app.repositories.rental_repository import DeliveryStore
from app.schemas.delivery import (
    DeliveryCandidate, DeliveryCheck, DeliveryConfirmation, DeliveryPreparation, DeliveryReceipt, PrepareDelivery,
)
from app.services.delivery_checks import check, customer_checks, fitness_checks, payment_checks
from app.services.delivery_contract import ContractService, delivery_digest


class DeliveryUnavailable(Exception):
    def __init__(self, requirements: tuple[DeliveryCheck, ...] = ()) -> None:
        self.requirements = requirements


class DeliveryNotFound(Exception):
    pass


class DeliveryConflict(Exception):
    def __init__(self, code: str, requirements: tuple[DeliveryCheck, ...] = ()) -> None:
        self.code = code
        self.requirements = requirements


@dataclass(frozen=True)
class DeliveryAssessment:
    reservation: ReservationForHandover
    customer: CustomerEligibility | None
    terms: RentalTerms | None
    fitness: VehicleFitness | None
    checks: tuple[DeliveryCheck, ...]

    def require_eligible(self) -> None:
        if any(item.status == "incumplido" for item in self.checks):
            raise DeliveryConflict("requisitos_incumplidos", self.checks)
        if any(item.status == "no_verificable" for item in self.checks):
            raise DeliveryUnavailable(self.checks)


class DeliveryService:
    def __init__(
        self, *, reservations: ReservationReader | None = None, customers: CustomerReader | None = None,
        terms: TermsReader | None = None, payments: PaymentReader | None = None,
        fitness: VehicleFitnessReader | None = None, evidence: EvidenceReader | None = None,
        store: DeliveryStore | None = None,
    ) -> None:
        self.reservations = reservations
        self.customers = customers
        self.terms = terms
        self.payments = payments
        self.fitness = fitness
        self.evidence = evidence
        self.store = store
        self.contracts = ContractService()

    @staticmethod
    def branch(actor: UserProfile) -> int:
        if actor.id_sucursal is None or actor.id_sucursal <= 0:
            raise DeliveryNotFound()
        return actor.id_sucursal

    def candidates(self, actor: UserProfile, offset: int, limit: int) -> list[DeliveryCandidate]:
        branch = self.branch(actor)
        if self.reservations is None:
            raise DeliveryUnavailable()
        return [
            self._project(self._assess(reservation))
            for reservation in self.reservations.candidates(branch, offset, limit)
            if reservation.pickup_branch_id == branch and reservation.status == "confirmada"
        ]

    def candidate(self, actor: UserProfile, reservation_id: int) -> DeliveryCandidate:
        return self._project(self._assess(self._reservation(self.branch(actor), reservation_id)))

    def prepare(self, actor: UserProfile, request: PrepareDelivery) -> DeliveryPreparation:
        branch = self.branch(actor)
        assessment = self._assess(self._reservation(branch, request.reservation_id, request.expected_revision))
        assessment.require_eligible()
        if self.store is None or assessment.customer is None or assessment.terms is None:
            raise DeliveryUnavailable()
        preparation = self.contracts.prepare(
            self.contracts.document(assessment.reservation, assessment.customer, assessment.terms),
        )
        if assessment.fitness is not None:
            preparation = preparation.model_copy(update={"accessory_ids": tuple(sorted(assessment.fitness.accessory_ids))})
        self.store.save_preparation(actor.id_perfil, branch, preparation)
        return preparation

    def confirm(self, actor: UserProfile, request: DeliveryConfirmation) -> DeliveryReceipt:
        branch = self.branch(actor)
        if self.store is None or self.evidence is None:
            raise DeliveryUnavailable()
        inspection = request.inspection
        canonical_inspection = inspection.model_copy(update={
            "accessories": tuple(sorted(inspection.accessories, key=lambda item: item.id)),
            "photo_ids": tuple(sorted(inspection.photo_ids)),
        })
        intent = delivery_digest(request.model_copy(update={"inspection": canonical_inspection}))
        receipt = self.store.replay(actor.id_perfil, branch, request.idempotency_key, intent)
        if receipt is not None:
            return receipt
        reservation = self._reservation(branch, request.reservation_id, request.expected_revision)
        assessment = self._assess(reservation)
        assessment.require_eligible()
        if assessment.fitness is None or assessment.customer is None or assessment.terms is None:
            raise DeliveryUnavailable()

        preparation = self.store.preparation(actor.id_perfil, branch, request.preparation_id)
        if preparation is None or preparation.id != request.preparation_id:
            raise DeliveryNotFound()
        document = self.contracts.document(reservation, assessment.customer, assessment.terms)
        if (
            preparation.contract.reservation_id != reservation.id
            or preparation.contract_sha256 != request.contract_sha256
            or delivery_digest(preparation.contract) != request.contract_sha256
            or delivery_digest(document) != request.contract_sha256
        ):
            raise DeliveryConflict("contrato_modificado")
        self._validate_inspection(request, assessment.fitness)
        self._validate_evidence(self.evidence, request, reservation)
        return self.store.confirm(actor.id_perfil, branch, request, intent)

    def _reservation(self, branch: int, reservation_id: int, revision: str | None = None) -> ReservationForHandover:
        if self.reservations is None:
            raise DeliveryUnavailable()
        record = self.reservations.get(branch, reservation_id)
        if record is None or record.id != reservation_id or record.pickup_branch_id != branch:
            raise DeliveryNotFound()
        if revision is not None and record.revision != revision:
            raise DeliveryConflict("revision_modificada")
        return record

    def _assess(self, reservation: ReservationForHandover) -> DeliveryAssessment:
        if reservation.starts_at.utcoffset() is None or reservation.ends_at.utcoffset() is None:
            raise DeliveryUnavailable()
        customer = self.customers.eligibility(reservation) if self.customers else None
        if customer is not None:
            ids = {driver.id for driver in customer.drivers}
            if customer.customer_id != reservation.customer_id or len(ids) != len(customer.drivers):
                customer = None
        terms = self.terms.confirmed_terms(reservation) if self.terms else None
        if terms is not None and (
            terms.version != reservation.terms_version
            or not terms.confirmed_price.is_finite() or terms.confirmed_price < 0
            or not terms.deposit_required.is_finite() or terms.deposit_required < 0
            or (terms.daily_km is not None and terms.daily_km <= 0)
            or (terms.mileage_plan == "daily_limit") != (terms.daily_km is not None)
            or not re.fullmatch(r"[A-Z]{3}", terms.currency)
            or not terms.template_version.strip() or not terms.terms_text.strip()
        ):
            terms = None
        payment = self.payments.verification(reservation) if self.payments and terms is not None else None
        if payment is not None and not all(
            amount.is_finite() and amount >= 0 for amount in (payment.advance_amount, payment.deposit_amount)
        ):
            payment = None
        fitness = self.fitness.fitness(reservation) if self.fitness else None
        if fitness is not None and (fitness.vehicle_id != reservation.vehicle_id or fitness.mileage < 0):
            raise DeliveryUnavailable()
        checks = [
            check("reserva_confirmada", reservation.status == "confirmada"),
            check("periodo", reservation.starts_at < reservation.ends_at),
            check("condiciones_pactadas", True if terms is not None else None),
            *customer_checks(reservation, customer),
            *payment_checks(terms, payment),
            *fitness_checks(fitness),
        ]
        return DeliveryAssessment(reservation, customer, terms, fitness, tuple(checks))

    @staticmethod
    def _project(assessment: DeliveryAssessment) -> DeliveryCandidate:
        reservation = assessment.reservation
        return DeliveryCandidate(
            reservation_id=reservation.id, revision=reservation.revision, vehicle_id=reservation.vehicle_id,
            pickup_branch_id=reservation.pickup_branch_id, starts_at=reservation.starts_at, ends_at=reservation.ends_at,
            requirements=[*assessment.checks, *[check(code, None) for code in ("acta", "fotografias", "firma")]],
        )

    @staticmethod
    def _validate_inspection(request: DeliveryConfirmation, fitness: VehicleFitness) -> None:
        inspection = request.inspection
        if inspection.vehicle_id != fitness.vehicle_id:
            raise DeliveryConflict("vehiculo_distinto")
        if inspection.mileage < fitness.mileage:
            raise DeliveryConflict("kilometraje_inferior")
        if {item.id for item in inspection.accessories} != fitness.accessory_ids:
            raise DeliveryConflict("accesorios_no_coinciden")

    @staticmethod
    def _validate_evidence(evidence: EvidenceReader, request: DeliveryConfirmation, reservation: ReservationForHandover) -> None:
        ids = (*request.inspection.photo_ids, request.signature_id)
        metadata = evidence.for_preparation(request.preparation_id, ids)
        if len(metadata) != len(ids) or {item.id for item in metadata} != set(ids):
            raise DeliveryConflict("evidencias_incompletas")
        for item in metadata:
            if (
                item.preparation_id != request.preparation_id or item.reservation_id != reservation.id
                or item.status != "provisional" or item.size <= 0 or not re.fullmatch(r"[0-9a-f]{64}", item.sha256)
                or (item.captured_at is not None and item.captured_at.utcoffset() is None)
                or item.received_at.utcoffset() is None
            ):
                raise DeliveryConflict("evidencia_invalida")
            if item.id == request.signature_id:
                if (
                    item.kind != "signature" or item.mime != "image/png" or not item.signature_verified
                    or item.signer_customer_id != reservation.customer_id
                    or item.contract_sha256 != request.contract_sha256
                ):
                    raise DeliveryConflict("firma_no_verificada")
            elif item.kind != "photo" or item.mime not in FORMATS or item.contract_sha256 != request.contract_sha256:
                raise DeliveryConflict("evidencia_invalida")
