from collections.abc import Callable
from datetime import datetime, timedelta, timezone
from hashlib import sha256
import re
from uuid import UUID, uuid4

from app.core.image_upload import FORMATS
from app.models.rental_return import (
    ReturnChargePolicy, ReturnEvidenceReader, ReturnOperations, ReturnPolicyReader, UpcomingReservationReader,
)
from app.models.user import UserProfile
from app.repositories.rental_repository import ReturnStore
from app.schemas.rental_return import (
    ChargeLine, LateRental, PrepareReturn, RentalDetail, RentalView, ReturnConfirmation, ReturnFacts,
    ReturnInspection, ReturnPreparation, ReturnReceipt,
)
from app.services.delivery_checks import check
from app.services.delivery_contract import delivery_digest
from app.services.delivery_service import DeliveryConflict, DeliveryNotFound, DeliveryService, DeliveryUnavailable
from app.services.return_charges import InspectionComparator, ReturnChargeCalculator, late_seconds


class ReturnService:
    def __init__(
        self, *, store: ReturnStore | None = None, policies: ReturnPolicyReader | None = None,
        evidence: ReturnEvidenceReader | None = None, operations: ReturnOperations | None = None,
        upcoming: UpcomingReservationReader | None = None,
        clock: Callable[[], datetime] = lambda: datetime.now(timezone.utc),
    ) -> None:
        self.store = store
        self.policies = policies
        self.evidence = evidence
        self.operations = operations
        self.upcoming = upcoming
        self.clock = clock
        self.comparator = InspectionComparator()
        self.calculator = ReturnChargeCalculator()

    def _store(self) -> ReturnStore:
        if self.store is None:
            raise DeliveryUnavailable()
        return self.store

    def rentals(self, actor: UserProfile, active: bool, rental_id: int | None, offset: int, limit: int) -> list[RentalView]:
        branch = DeliveryService.branch(actor)
        return [
            RentalView.model_validate(record.model_dump())
            for record in self._store().rentals(actor.id_perfil, branch, active, rental_id, offset, limit)
            if record.receive_branch_id == branch and (not active or record.state == "activo")
            and (rental_id is None or record.rental_id == rental_id)
        ]

    def rental(self, actor: UserProfile, rental_id: int) -> RentalDetail:
        branch = DeliveryService.branch(actor)
        record = self._store().rental(actor.id_perfil, branch, rental_id)
        if record is None or record.rental_id != rental_id or record.receive_branch_id != branch:
            raise DeliveryNotFound()
        return record

    def late(self, actor: UserProfile, offset: int, limit: int) -> list[LateRental]:
        branch = DeliveryService.branch(actor)
        now = self.clock()
        late = []
        for record in self._store().late_rentals(actor.id_perfil, branch, now, offset, limit):
            if record.receive_branch_id != branch or record.state != "activo" or record.due_at >= now:
                continue
            next_reservation = self.upcoming.next_pickup(record) if self.upcoming else None
            impact = "no_verificable"
            pickup = None
            if next_reservation and next_reservation.verified:
                pickup = next_reservation.pickup
                if pickup is None:
                    impact = "sin_impacto"
                elif pickup.vehicle_id == record.vehicle_id and pickup.starts_at.utcoffset() is not None:
                    impact = "afectada" if pickup.starts_at < now + timedelta(hours=2) else "sin_impacto"
                else:
                    pickup = None
            late.append(LateRental(
                **RentalView.model_validate(record.model_dump()).model_dump(), late_seconds=late_seconds(record.due_at, now),
                next_reservation_id=pickup.reservation_id if pickup else None,
                next_pickup_at=pickup.starts_at if pickup else None, next_reservation_impact=impact,
            ))
        return late

    def prepare(self, actor: UserProfile, rental_id: int, request: PrepareReturn) -> ReturnPreparation:
        rental = self._open_rental(actor, rental_id, request)
        inspection = self._canonical_inspection(request.inspection)
        facts, charges, policy = self._estimate(rental, inspection)
        preparation_id = uuid4()
        preparation = ReturnPreparation(
            id=preparation_id, rental=rental, inspection=inspection,
            act_sha256=self._act_digest(preparation_id, rental, inspection), facts=facts, estimated_charges=charges,
            requirements=(
                check("alquiler_activo", True), check("inspeccion_original", True),
                check("politica_cargos", True if policy else None), check("evidencias", None), check("firma", None),
                check("liquidacion", None), check("resolucion_operativa", None),
            ),
        )
        self._store().save_return_preparation(actor.id_perfil, rental.receive_branch_id, preparation)
        return preparation

    @staticmethod
    def _act_digest(preparation_id: UUID, rental: RentalDetail, inspection: ReturnInspection) -> str:
        # The persisted original document is part of the signed context.
        payload = f"{preparation_id}:{delivery_digest(rental)}:{delivery_digest(inspection)}"
        return sha256(payload.encode("ascii")).hexdigest()

    @staticmethod
    def _canonical_inspection(inspection: ReturnInspection) -> ReturnInspection:
        return inspection.model_copy(update={
            "accessories": tuple(sorted(inspection.accessories, key=lambda item: item.id)),
            "photo_ids": tuple(sorted(inspection.photo_ids)),
        })

    def confirm(self, actor: UserProfile, rental_id: int, request: ReturnConfirmation) -> ReturnReceipt:
        store = self._store()
        branch = DeliveryService.branch(actor)
        if self.evidence is None or self.operations is None:
            raise DeliveryUnavailable()
        inspection = self._canonical_inspection(request.inspection)
        request = request.model_copy(update={"inspection": inspection})
        intent = delivery_digest(request)
        if (receipt := store.replay_return(actor.id_perfil, branch, rental_id, request.idempotency_key, intent)) is not None:
            return receipt
        rental = self._open_rental(actor, rental_id, request)
        preparation = store.return_preparation(actor.id_perfil, branch, rental_id, request.preparation_id)
        if preparation is None or preparation.id != request.preparation_id or preparation.rental.rental_id != rental_id:
            raise DeliveryNotFound()
        if (
            preparation.act_sha256 != request.act_sha256
            or self._act_digest(preparation.id, preparation.rental, preparation.inspection) != request.act_sha256
            or self._act_digest(preparation.id, rental, inspection) != request.act_sha256
        ):
            raise DeliveryConflict("acta_modificada")
        self._validate_evidence(rental, request, self.evidence)
        facts, charges, policy = self._estimate(rental, inspection)
        authorization = self.operations.authorize(rental, facts)
        if authorization is None:
            raise DeliveryUnavailable()
        if inspection.mileage < authorization.current_vehicle_mileage:
            raise DeliveryConflict("kilometraje_inferior_al_historial")
        needs_cleaning = inspection.cleaning != "no_requiere"
        flagged_damage = any(damage.needs_review for damage in inspection.damages)
        if authorization.disposition == "disponible" and (needs_cleaning or flagged_damage):
            raise DeliveryConflict("vehiculo_no_liberable")
        if (authorization.disposition == "en limpieza") and not needs_cleaning:
            raise DeliveryConflict("limpieza_no_registrada")
        if not authorization.allow_unsettled_receipt:
            raise DeliveryUnavailable((check("recepcion_sin_liquidacion", None),))
        if any(line.status == "pendiente" for line in charges) and not authorization.allow_pending_financial_determination:
            raise DeliveryUnavailable((check("determinacion_financiera", None),))
        return store.confirm_return(actor.id_perfil, branch, rental_id, request, intent, policy.version if policy else None)

    def _open_rental(self, actor: UserProfile, rental_id: int, request: PrepareReturn) -> RentalDetail:
        rental = self.rental(actor, rental_id)
        if rental.revision != request.expected_revision:
            raise DeliveryConflict("revision_modificada")
        if rental.state != "activo":
            raise DeliveryConflict("alquiler_no_activo")
        original = rental.original_inspection
        contract = rental.contract
        if (
            original is None or contract is None or rental.contract_id is None or rental.due_at < rental.started_at
            or contract.reservation_id != rental.reservation_id or contract.vehicle_id != rental.vehicle_id
            or contract.customer_id != rental.customer_id
        ):
            raise DeliveryUnavailable((check("expediente_original", None),))
        if request.inspection.mileage < original.mileage:
            raise DeliveryConflict("kilometraje_inferior_a_entrega")
        original_ids = {item.id for item in original.accessories}
        if len(original_ids) != len(original.accessories):
            raise DeliveryUnavailable((check("accesorios_entrega", None),))
        if {item.id for item in request.inspection.accessories} != original_ids:
            raise DeliveryConflict("accesorios_no_coinciden")
        return rental

    def _estimate(
        self, rental: RentalDetail, inspection: ReturnInspection,
    ) -> tuple[ReturnFacts, tuple[ChargeLine, ...], ReturnChargePolicy | None]:
        original, contract = rental.original_inspection, rental.contract
        if original is None or contract is None:
            raise DeliveryUnavailable()
        facts = self.comparator.compare(original, inspection, rental.due_at, self.clock())
        policy = self.policies.for_rental(rental) if self.policies else None
        if policy and (
            policy.reference != contract.return_policy_reference or policy.currency != contract.currency
            or not policy.version.strip()
        ):
            policy = None
        return facts, self.calculator.calculate(facts, contract, policy), policy

    @staticmethod
    def _validate_evidence(rental: RentalDetail, request: ReturnConfirmation, evidence: ReturnEvidenceReader) -> None:
        ids = (*request.inspection.photo_ids, request.signature_id)
        records = evidence.for_preparation(request.preparation_id, ids)
        if len(records) != len(ids) or {item.id for item in records} != set(ids):
            raise DeliveryConflict("evidencias_incompletas")
        for item in records:
            if (
                item.rental_id != rental.rental_id or item.reservation_id != rental.reservation_id
                or item.preparation_id != request.preparation_id or item.status != "provisional"
                or item.size <= 0 or not re.fullmatch(r"[0-9a-f]{64}", item.sha256)
                or (item.captured_at is not None and item.captured_at.utcoffset() is None)
                or item.received_at.utcoffset() is None
            ):
                raise DeliveryConflict("evidencia_invalida")
            if item.id == request.signature_id:
                if (
                    item.kind != "signature" or item.mime != "image/png"
                    or not item.signature_verified or item.contract_sha256 is not None
                    or item.signer_customer_id != rental.customer_id or item.act_sha256 != request.act_sha256
                ):
                    raise DeliveryConflict("firma_no_verificada")
            elif (
                item.kind != "photo" or item.mime not in FORMATS
                or item.contract_sha256 is not None or item.act_sha256 != request.act_sha256
            ):
                raise DeliveryConflict("evidencia_invalida")

