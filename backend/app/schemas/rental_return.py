from decimal import Decimal
from typing import Annotated, Literal
from uuid import UUID

from pydantic import AwareDatetime, BaseModel, Field, PlainSerializer, StringConstraints, model_validator

from app.schemas.delivery import (
    ContractDocument, DeliveryCheck, DeliveryInput, Digest, Identifier, InspectedAccessory, Revision,
)

FuelPercent = Annotated[int, Field(strict=True, ge=0, le=100)]
Mileage = Annotated[int, Field(strict=True, ge=0, le=2147483647)]
NonnegativeDecimal = Annotated[
    Decimal,
    Field(ge=0, allow_inf_nan=False),
    PlainSerializer(lambda value: "0" if value.is_zero() else format(value, "f"), return_type=str, when_used="json"),
]
Observation = Annotated[str, StringConstraints(min_length=1, max_length=2000)]
CleaningCondition = Literal["no_requiere", "ordinaria", "especial"]
RentalState = Literal["activo", "cerrado", "inconsistente"]
ChargeConcept = Literal["combustible", "llenado", "kilometraje", "retraso", "limpieza", "danos", "accesorios"]


class OriginalInspection(BaseModel):
    mileage: Mileage
    fuel_percent: FuelPercent
    physical_condition: Observation
    accessories: tuple[InspectedAccessory, ...]
    evidence_ids: tuple[UUID, ...]


class RentalView(BaseModel):
    rental_id: Identifier
    reservation_id: Identifier
    vehicle_id: Identifier
    receive_branch_id: Identifier
    revision: Revision
    state: RentalState
    started_at: AwareDatetime
    due_at: AwareDatetime


class RentalDetail(RentalView):
    customer_id: Identifier
    contract_id: Identifier | None = None
    contract: ContractDocument | None = None
    original_inspection: OriginalInspection | None = None


class ReturnedAccessory(DeliveryInput):
    id: Identifier
    present: Annotated[bool, Field(strict=True)]
    condition: Observation | None = None


class DamageObservation(DeliveryInput):
    affected_area: Annotated[str, StringConstraints(min_length=1, max_length=150)]
    description: Observation
    needs_review: Annotated[bool, Field(strict=True)]
    photo_ids: tuple[UUID, ...] = ()


class ReturnInspection(DeliveryInput):
    mileage: Mileage
    fuel_percent: FuelPercent
    physical_condition: Observation
    accessories: tuple[ReturnedAccessory, ...]
    cleaning: CleaningCondition
    observations: Observation | None = None
    damages: tuple[DamageObservation, ...] = ()
    photo_ids: Annotated[tuple[UUID, ...], Field(min_length=1)]

    @model_validator(mode="after")
    def validate_references(self):
        photos = set(self.photo_ids)
        accessories = {item.id for item in self.accessories}
        if len(photos) != len(self.photo_ids) or len(accessories) != len(self.accessories):
            raise ValueError("El acta contiene referencias duplicadas.")
        if any(not set(item.photo_ids) <= photos for item in self.damages):
            raise ValueError("Las fotos de daños deben pertenecer al acta.")
        return self


class PrepareReturn(DeliveryInput):
    expected_revision: Revision
    inspection: ReturnInspection


class ReturnFacts(BaseModel):
    driven_km: int
    missing_fuel_points: int
    missing_accessory_ids: tuple[int, ...]
    changed_accessory_ids: tuple[int, ...]
    condition_changed: bool
    damages: tuple[DamageObservation, ...]
    cleaning: CleaningCondition
    late_seconds: Decimal


class ChargeLine(BaseModel):
    concept: ChargeConcept
    status: Literal["calculado", "no_aplicable", "pendiente"]
    quantity: NonnegativeDecimal | None = None
    unit: str | None = None
    rate: NonnegativeDecimal | None = None
    amount: NonnegativeDecimal | None = None
    currency: Annotated[str, StringConstraints(pattern=r"^[A-Z]{3}$")]
    policy_reference: str | None = None
    policy_version: str | None = None
    reason: str

    @model_validator(mode="after")
    def amount_matches_determination(self):
        if (self.status == "calculado") != (self.amount is not None):
            raise ValueError("El importe existe solamente cuando el cargo está calculado.")
        return self


class ReturnPreparation(BaseModel):
    id: UUID
    status: Literal["preliminar"] = "preliminar"
    rental: RentalDetail
    inspection: ReturnInspection
    act_sha256: Digest
    facts: ReturnFacts
    estimated_charges: tuple[ChargeLine, ...]
    requirements: tuple[DeliveryCheck, ...]


class ReturnConfirmation(PrepareReturn):
    preparation_id: UUID
    act_sha256: Digest
    signature_id: UUID
    idempotency_key: UUID

    @model_validator(mode="after")
    def distinct_signature(self):
        if self.signature_id in self.inspection.photo_ids:
            raise ValueError("La firma debe tener una referencia independiente.")
        return self


class ReturnReceipt(BaseModel):
    return_id: Identifier
    rental_id: Identifier
    inspection_id: UUID
    received_at: AwareDatetime
    charges: tuple[ChargeLine, ...]
    cleaning_task_id: UUID | None = None
    vehicle_status: str
    financial_status: Literal["no_liquidado"] = "no_liquidado"


class LateRental(RentalView):
    late_seconds: Decimal
    next_reservation_id: Identifier | None = None
    next_pickup_at: AwareDatetime | None = None
    next_reservation_impact: Literal["afectada", "sin_impacto", "no_verificable"]


class CleaningTask(BaseModel):
    id: UUID
    return_id: Identifier
    vehicle_id: Identifier
    branch_id: Identifier
    created_at: AwareDatetime
    next_pickup_at: AwareDatetime | None = None
    state: Literal["pendiente", "completada"]
    completed_at: AwareDatetime | None = None
    completed_by: Identifier | None = None


class CompleteCleaning(DeliveryInput):
    idempotency_key: UUID


class CleaningReceipt(BaseModel):
    task: CleaningTask
    vehicle_status: str
    released: bool
