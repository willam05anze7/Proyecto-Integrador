from dataclasses import replace
from datetime import date
from typing import TypeVar
from uuid import UUID

from postgrest.exceptions import APIError
from pydantic import TypeAdapter
from supabase import Client

from app.models.delivery import (
    CustomerEligibility, DriverEligibility, PaymentVerification, RentalTerms, ReservationForHandover, VehicleFitness,
)
from app.models.rental_return import CleaningRelease, ReturnAuthorization, ReturnChargePolicy, ReturnEvidence, UpcomingReservation
from app.repositories.finance_repository import FinanceRepository
from app.repositories.customer_repository import CustomerRepository
from app.schemas.rental_return import CleaningTask, RentalDetail, RentalView, ReturnFacts

T = TypeVar("T")


class HandoverAdapters:
    """Reads scoped, authoritative data via the agreed RPC boundary."""

    def __init__(self, client: Client, actor: int, branch: int) -> None:
        self.client = client
        self.actor = actor
        self.branch = branch

    def _read(
        self, action: str, adapter: TypeAdapter[T], *, reservation: int | None = None,
        rental: int | None = None, context: dict | None = None,
    ) -> T | None:
        try:
            data = self.client.rpc("autoruta_handover_context", {
                "p_actor": self.actor, "p_branch": self.branch, "p_action": action,
                "p_reservation": reservation, "p_rental": rental, "p_context": context or {},
            }).execute().data
        except APIError as error:
            if error.code in {"AD503", "PGRST202"}:
                return None
            raise
        return adapter.validate_python(data) if data is not None else None

    def eligibility(self, reservation: ReservationForHandover) -> CustomerEligibility | None:
        if reservation.pickup_branch_id != self.branch:
            return None
        authoritative = self._read("customer_eligibility", TypeAdapter(CustomerEligibility), reservation=reservation.id)
        if authoritative is not None:
            return authoritative if authoritative.customer_id == reservation.customer_id else None

        # The handover service supplies an already scoped reservation. Customer
        # registration provides declared facts, not a verified driver roster.
        try:
            customer = CustomerRepository(self.client).get(reservation.customer_id)
        except APIError as error:
            if error.code in {"PGRST202", "PGRST205", "42P01", "42703"}:
                return None
            raise
        if customer is None or customer.id_cliente != reservation.customer_id:
            return None
        birth = customer.fecha_nacimiento
        expires = customer.vencimiento_licencia if customer.numero_licencia else None
        driver = DriverEligibility(
            id=customer.id_cliente,
            birth_date=date.fromisoformat(birth) if isinstance(birth, str) else birth,
            license_valid_until=date.fromisoformat(expires) if isinstance(expires, str) else expires,
            identity_verified=None, authorized=None, license_issued_on=None, category_experience_met=None,
        )
        return CustomerEligibility(
            customer_id=customer.id_cliente,
            unblocked=customer.estado.strip().casefold() == "activo",
            identity_verified=None, drivers=(driver,), roster_verified=None,
        )

    def confirmed_terms(self, reservation: ReservationForHandover) -> RentalTerms | None:
        return self._read("rental_terms", TypeAdapter(RentalTerms), reservation=reservation.id)

    def verification(self, reservation: ReservationForHandover) -> PaymentVerification | None:
        return PaymentVerificationAdapter(self.client, self.actor, self.branch).verification(reservation)

    def fitness(self, reservation: ReservationForHandover) -> VehicleFitness | None:
        fitness = self._read("vehicle_fitness", TypeAdapter(VehicleFitness), reservation=reservation.id)
        if fitness is None or fitness.vehicle_id != reservation.vehicle_id:
            return None
        try:
            checks = self.client.rpc("autoruta_maintenance_operation", {
                "p_actor": self.actor, "p_branch": self.branch, "p_action": "fitness",
                "p_record": reservation.vehicle_id, "p_offset": 0, "p_limit": 1, "p_data": {},
            }).execute().data
        except APIError as error:
            if error.code == "PGRST202":
                return fitness
            if error.code in {"AM404", "AM503"}:
                return None
            raise
        if not isinstance(checks, dict):
            return None

        def combined(previous: bool | None, key: str) -> bool | None:
            current = checks.get(key)
            if previous is False or current is False:
                return False
            return True if previous is True and current is True else None

        availability_checks = tuple(checks.get(key) for key in (
            "fuera_de_taller", "sin_limpieza_pendiente", "sin_incidente_incompatible",
        ))
        if fitness.available_for_reservation is False or any(check is False for check in availability_checks):
            available = False
        elif fitness.available_for_reservation is True and all(check is True for check in availability_checks):
            available = True
        else:
            available = None
        return replace(
            fitness, no_urgent_maintenance=combined(fitness.no_urgent_maintenance, "sin_mantenimiento_urgente"),
            mandatory_insurance_valid=combined(fitness.mandatory_insurance_valid, "seguro_obligatorio"),
            technical_inspection_valid=combined(fitness.technical_inspection_valid, "revision_tecnica"),
            no_active_rental=combined(fitness.no_active_rental, "sin_alquiler_abierto"),
            no_incompatible_transfer=combined(fitness.no_incompatible_transfer, "sin_traslado_incompatible"),
            available_for_reservation=available,
        )

    def for_rental(self, rental: RentalDetail) -> ReturnChargePolicy | None:
        return self._read("return_policy", TypeAdapter(ReturnChargePolicy), rental=rental.rental_id)

    def next_pickup(self, rental: RentalView) -> UpcomingReservation:
        return self._read("next_pickup", TypeAdapter(UpcomingReservation), rental=rental.rental_id) or UpcomingReservation(False)

    def authorize(self, rental: RentalDetail, facts: ReturnFacts) -> ReturnAuthorization | None:
        return self._read("return_authorization", TypeAdapter(ReturnAuthorization), rental=rental.rental_id,
                          context={"facts": facts.model_dump(mode="json")})

    def release_conditions(self, task: CleaningTask) -> CleaningRelease | None:
        return self._read("cleaning_fitness", TypeAdapter(CleaningRelease), context={"task_id": str(task.id)})


class PaymentVerificationAdapter:
    def __init__(self, client: Client, actor: int, branch: int) -> None:
        self.repository = FinanceRepository(client)
        self.actor = actor
        self.branch = branch

    def verification(self, reservation: ReservationForHandover) -> PaymentVerification | None:
        if reservation.pickup_branch_id != self.branch:
            return None
        try:
            payment = self.repository.verification(self.actor, self.branch, reservation.id, reservation.revision)
        except APIError as error:
            if error.code in {"AF404", "AF412", "AF503", "PGRST202"}:
                return None
            raise
        if payment.revision != reservation.revision or payment.advance_required is None or payment.deposit_required is None:
            return None
        return payment


class OperationEvidenceReader:
    def __init__(self, client: Client, actor: int, branch: int, phase: str) -> None:
        self.client = client
        self.actor = actor
        self.branch = branch
        self.phase = phase

    def for_preparation(self, preparation_id: UUID, ids: tuple[UUID, ...]) -> list[ReturnEvidence]:
        data = self.client.rpc("autoruta_read_operation_evidence", {
            "p_actor": self.actor, "p_branch": self.branch, "p_phase": self.phase,
            "p_preparation": str(preparation_id), "p_ids": [str(item) for item in ids],
        }).execute().data
        return TypeAdapter(list[ReturnEvidence]).validate_python(data)
