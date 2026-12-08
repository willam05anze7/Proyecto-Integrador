from decimal import Decimal
from typing import Annotated, Literal
from uuid import UUID

from pydantic import AwareDatetime, BaseModel, ConfigDict, Field, StringConstraints, model_validator


Identifier = Annotated[int, Field(strict=True, gt=0, le=2147483647)]
Digest = Annotated[str, StringConstraints(pattern=r"^[a-f0-9]{64}$")]
Revision = Annotated[str, StringConstraints(min_length=1, max_length=128)]
CheckStatus = Literal["verificado", "incumplido", "no_verificable"]


class DeliveryInput(BaseModel):
    model_config = ConfigDict(extra="forbid", str_strip_whitespace=True)


class DeliveryCheck(BaseModel):
    code: str
    status: CheckStatus


class DeliveryCandidate(BaseModel):
    reservation_id: Identifier
    revision: Revision
    vehicle_id: Identifier
    pickup_branch_id: Identifier
    starts_at: AwareDatetime
    ends_at: AwareDatetime
    requirements: list[DeliveryCheck]


class PrepareDelivery(DeliveryInput):
    reservation_id: Identifier
    expected_revision: Revision


class ContractExtra(BaseModel):
    code: str
    quantity: Annotated[int, Field(gt=0)]
    amount: Annotated[Decimal, Field(ge=0, allow_inf_nan=False)]


class ContractDocument(BaseModel):
    reservation_id: Identifier
    revision: Revision
    customer_id: Identifier
    driver_ids: tuple[Identifier, ...]
    vehicle_id: Identifier
    pickup_branch_id: Identifier
    return_branch_id: Identifier
    starts_at: AwareDatetime
    ends_at: AwareDatetime
    terms_version: Revision
    template_version: Revision
    currency: Annotated[str, StringConstraints(pattern=r"^[A-Z]{3}$")]
    confirmed_price: Annotated[Decimal, Field(ge=0, allow_inf_nan=False)]
    deposit_required: Annotated[Decimal, Field(ge=0, allow_inf_nan=False)]
    mileage_plan: Literal["unlimited", "daily_limit"]
    daily_km: Annotated[int, Field(gt=0)] | None
    extras: tuple[ContractExtra, ...]
    terms_text: Annotated[str, StringConstraints(min_length=1)]
    return_policy_reference: Revision


class DeliveryPreparation(BaseModel):
    id: UUID
    contract: ContractDocument
    contract_sha256: Digest
    status: Literal["preliminar"] = "preliminar"
    accessory_ids: tuple[Identifier, ...] = ()


class InspectedAccessory(DeliveryInput):
    id: Identifier
    condition: Annotated[str, StringConstraints(min_length=1, max_length=300)]


class DeliveryInspection(DeliveryInput):
    vehicle_id: Identifier
    mileage: Annotated[int, Field(strict=True, ge=0, le=2147483647)]
    fuel: Literal["lleno"]
    physical_condition: Annotated[str, StringConstraints(min_length=1, max_length=2000)]
    observations: Annotated[str, StringConstraints(max_length=2000)] | None = None
    accessories: tuple[InspectedAccessory, ...]
    photo_ids: Annotated[tuple[UUID, ...], Field(min_length=1)]

    @model_validator(mode="after")
    def distinct_references(self):
        if len(set(self.photo_ids)) != len(self.photo_ids):
            raise ValueError("Las fotografías deben tener referencias distintas.")
        if len({item.id for item in self.accessories}) != len(self.accessories):
            raise ValueError("Los accesorios deben tener referencias distintas.")
        return self


class DeliveryConfirmation(PrepareDelivery):
    preparation_id: UUID
    contract_sha256: Digest
    signature_id: UUID
    idempotency_key: UUID
    inspection: DeliveryInspection

    @model_validator(mode="after")
    def signature_is_separate(self):
        if self.signature_id in self.inspection.photo_ids:
            raise ValueError("La firma debe tener su propia referencia.")
        return self


class DeliveryReceipt(BaseModel):
    rental_id: Identifier
    reservation_id: Identifier
    vehicle_id: Identifier
    contract_id: Identifier
    inspection_id: UUID
    confirmed_at: AwareDatetime
