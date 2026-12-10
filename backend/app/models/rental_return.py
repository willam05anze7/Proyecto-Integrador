from dataclasses import dataclass
from datetime import datetime
from decimal import Decimal
from typing import Literal, Protocol
from uuid import UUID

from app.models.delivery import DeliveryEvidence, PaymentVerification, VehicleFitness
from app.schemas.rental_return import ChargeLine, CleaningTask, RentalDetail, RentalView, ReturnFacts


@dataclass(frozen=True)
class ReturnChargePolicy:
    reference: str
    version: str
    currency: str
    # Approved conversion for this vehicle. Missing values leave the relevant line pending.
    liters_per_point: Decimal | None = None
    fuel_per_liter: Decimal | None = None
    refill_fee: Decimal | None = None
    agreed_km_allowance: int | None = None
    per_extra_km: Decimal | None = None
    late_day_threshold_hours: Decimal | None = None
    late_hourly: Decimal | None = None
    late_daily: Decimal | None = None
    hourly_rounding: Literal["exact", "up", "down"] | None = None
    special_cleaning_amount: Decimal | None = None


@dataclass(frozen=True)
class ReturnEvidence(DeliveryEvidence):
    rental_id: int | None = None
    act_sha256: str | None = None


@dataclass(frozen=True)
class NextPickup:
    reservation_id: int
    vehicle_id: int
    starts_at: datetime


@dataclass(frozen=True)
class UpcomingReservation:
    verified: bool
    pickup: NextPickup | None = None


@dataclass(frozen=True)
class ReturnAuthorization:
    """Operational decision from an approved workflow, subject to RPC revalidation."""

    current_vehicle_mileage: int
    disposition: Literal["disponible", "en limpieza", "en taller"]
    allow_unsettled_receipt: bool
    allow_pending_financial_determination: bool


@dataclass(frozen=True)
class CleaningRelease:
    fitness: VehicleFitness
    no_other_cleaning: bool | None
    no_damage_block: bool | None
    no_workshop: bool | None
    no_other_restrictions: bool | None

    def may_release(self, vehicle_id: int) -> bool:
        return self.fitness.vehicle_id == vehicle_id and self.fitness.operating_status == "en limpieza" and all(
            value is True for value in (
                self.no_other_cleaning, self.no_damage_block, self.no_workshop, self.no_other_restrictions,
                self.fitness.tracker_active,
                self.fitness.mandatory_insurance_valid, self.fitness.technical_inspection_valid,
                self.fitness.no_urgent_maintenance, self.fitness.no_active_rental, self.fitness.no_incompatible_transfer,
            )
        )


class ReturnPolicyReader(Protocol):
    def for_rental(self, rental: RentalDetail) -> ReturnChargePolicy | None: ...


class ReturnEvidenceReader(Protocol):
    def for_preparation(self, preparation_id: UUID, ids: tuple[UUID, ...]) -> list[ReturnEvidence]: ...


class UpcomingReservationReader(Protocol):
    def next_pickup(self, rental: RentalView) -> UpcomingReservation: ...


class ReturnOperations(Protocol):
    def authorize(self, rental: RentalDetail, facts: ReturnFacts) -> ReturnAuthorization | None: ...


class CleaningFitnessReader(Protocol):
    def release_conditions(self, task: CleaningTask) -> CleaningRelease | None: ...


@dataclass(frozen=True)
class FinancialClosure:
    pending_concepts: tuple[str, ...]
    discount_authorization_ids: tuple[str, ...]
    refund_reference: str | None
    invoice_reference: str | None
    settled: bool


class ReturnFinance(Protocol):
    """Boundary owned by module 08. Module 07 does not invoke settlement on receipt."""

    def guarantee(self, rental_id: int) -> PaymentVerification | None: ...
    def receive_charges(self, return_id: int, charges: tuple[ChargeLine, ...], key: UUID) -> None: ...
    def closure(self, return_id: int) -> FinancialClosure | None: ...
