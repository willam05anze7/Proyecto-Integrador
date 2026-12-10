from datetime import date
from typing import Annotated, Literal
from uuid import UUID

from pydantic import AwareDatetime, BaseModel, ConfigDict, Field, StringConstraints, field_validator

from app.schemas.delivery import Identifier
from app.schemas.finance import Currency, Money, PositiveMoney

Text = Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=250)]
Description = Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=2000)]
Mileage = Annotated[int, Field(ge=0, le=2147483647)]
Revision = Annotated[int, Field(gt=0, le=2147483647)]


class OperationalInput(BaseModel):
    model_config = ConfigDict(extra="forbid", hide_input_in_errors=True)
    key: UUID


class WorkshopInput(OperationalInput):
    name: Text
    address: Text
    phone: Annotated[str, StringConstraints(pattern=r"^[+0-9() .-]{3,32}$")]


class WorkshopUpdate(WorkshopInput):
    revision: Revision


class PartInput(OperationalInput):
    name: Text
    quantity: Mileage
    minimum: Mileage


class PartUse(OperationalInput):
    revision: Revision
    quantity: Annotated[int, Field(gt=0, le=2147483647)]


class MaintenanceInput(OperationalInput):
    vehicle_id: Identifier
    workshop_id: Identifier
    kind: Literal["preventivo", "correctivo"]
    urgent: bool = False
    scheduled_on: date
    target_mileage: Mileage | None = None
    description: Description
    estimate: Money | None = None
    currency: Currency
    oil_change: bool = False

    @field_validator("estimate", mode="before")
    @classmethod
    def decimal_only(cls, value: object) -> object:
        if value is not None and not isinstance(value, str):
            raise ValueError("El importe debe ser una cadena decimal.")
        return value


class MaintenanceUpdate(MaintenanceInput):
    revision: Revision


class Transition(OperationalInput):
    revision: Revision


class MaintenanceStart(Transition):
    mileage: Mileage
    expected_exit: date
    authorization_id: UUID


class MaintenanceComplete(Transition):
    mileage: Mileage
    actual_cost: Money
    result: Description

    _decimal_only = field_validator("actual_cost", mode="before")(MaintenanceInput.decimal_only)


class IncidentInput(OperationalInput):
    rental_id: Identifier
    kind: Literal["choque", "pinchazo", "pérdida de llaves", "robo", "batería", "otros"]
    occurred_at: AwareDatetime
    location: Text
    description: Description


class FineInput(OperationalInput):
    vehicle_id: Identifier
    occurred_at: AwareDatetime
    description: Description
    fine_reference: Text
    amount: PositiveMoney
    currency: Currency

    _decimal_only = field_validator("amount", mode="before")(MaintenanceInput.decimal_only)


class IncidentFollowup(Transition):
    notes: Description
    maintenance_id: Identifier | None = None


class IncidentChargeInput(Transition):
    authorization_id: UUID


class IncidentChargeApproval(Transition):
    status: Literal["calculado", "no_aplicable"]
    currency: Currency | None = None
    repair_cost: Money | None = None
    insurance_coverage: Money | None = None
    lost_income: Money | None = None
    administrative_charge: Money | None = None
    exclusion_verified: bool | None = None
    exclusion_reason: Literal["licencia_vencida", "alcohol", "conductor_no_registrado"] | None = None

    _decimal_only = field_validator(
        "repair_cost", "insurance_coverage", "lost_income", "administrative_charge", mode="before",
    )(MaintenanceInput.decimal_only)


class IncidentFinancialSource(BaseModel):
    charge_id: UUID
    origin_id: UUID | None
    incident_id: Identifier
    rental_id: Identifier
    concept: str
    status: Literal["calculado", "pendiente", "no_aplicable"]
    amount: Money | None
    currency: Currency | None
    revision: Revision
    authorization_id: UUID | None
    policy_revision: str | None
