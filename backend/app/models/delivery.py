from dataclasses import dataclass
from collections.abc import Sequence
from datetime import date, datetime
from decimal import Decimal
from typing import Literal, Protocol
from uuid import UUID


@dataclass(frozen=True)
class ReservationForHandover:
    id: int
    revision: str
    status: str
    customer_id: int
    vehicle_id: int
    category_id: int
    starts_at: datetime
    ends_at: datetime
    pickup_branch_id: int
    return_branch_id: int
    terms_version: str


@dataclass(frozen=True)
class DriverEligibility:
    id: int
    birth_date: date | None
    identity_verified: bool | None
    authorized: bool | None
    license_issued_on: date | None
    license_valid_until: date | None
    category_experience_met: bool | None


@dataclass(frozen=True)
class CustomerEligibility:
    customer_id: int
    unblocked: bool | None
    identity_verified: bool | None
    drivers: tuple[DriverEligibility, ...]
    # The customer module attests the complete roster and its document checks.
    roster_verified: bool | None


@dataclass(frozen=True)
class RentalExtra:
    code: str
    quantity: int
    amount: Decimal


@dataclass(frozen=True)
class RentalTerms:
    version: str
    currency: str
    confirmed_price: Decimal
    deposit_required: Decimal
    mileage_plan: Literal["unlimited", "daily_limit"]
    daily_km: int | None
    extras: tuple[RentalExtra, ...]
    terms_text: str
    template_version: str
    return_policy_reference: str


@dataclass(frozen=True)
class PaymentVerification:
    currency: str
    advance_accredited: bool | None
    advance_amount: Decimal
    advance_references: tuple[str, ...]
    deposit_accredited: bool | None
    deposit_amount: Decimal
    deposit_references: tuple[str, ...]
    revision: str | None = None
    advance_required: Decimal | None = None
    deposit_required: Decimal | None = None


@dataclass(frozen=True)
class VehicleFitness:
    vehicle_id: int
    operating_status: str
    mileage: int
    accessory_ids: frozenset[int]
    tracker_active: bool | None
    mandatory_insurance_valid: bool | None
    technical_inspection_valid: bool | None
    no_urgent_maintenance: bool | None
    no_active_rental: bool | None
    no_incompatible_transfer: bool | None
    available_for_reservation: bool | None


@dataclass(frozen=True)
class DeliveryEvidence:
    id: UUID
    preparation_id: UUID
    reservation_id: int
    kind: Literal["photo", "signature"]
    sha256: str
    mime: str
    size: int
    captured_at: datetime | None
    received_at: datetime
    status: Literal["provisional", "confirmed"]
    contract_sha256: str | None = None
    signer_customer_id: int | None = None
    signature_verified: bool = False


class ReservationReader(Protocol):
    def candidates(self, branch_id: int, offset: int, limit: int) -> list[ReservationForHandover]: ...
    def get(self, branch_id: int, reservation_id: int) -> ReservationForHandover | None: ...


class CustomerReader(Protocol):
    def eligibility(self, reservation: ReservationForHandover) -> CustomerEligibility | None: ...


class TermsReader(Protocol):
    def confirmed_terms(self, reservation: ReservationForHandover) -> RentalTerms | None: ...


class PaymentReader(Protocol):
    def verification(self, reservation: ReservationForHandover) -> PaymentVerification | None: ...


class VehicleFitnessReader(Protocol):
    def fitness(self, reservation: ReservationForHandover) -> VehicleFitness | None: ...


class EvidenceReader(Protocol):
    def for_preparation(self, preparation_id: UUID, ids: tuple[UUID, ...]) -> Sequence[DeliveryEvidence]: ...
