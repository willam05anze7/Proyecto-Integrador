from datetime import timezone
from decimal import Decimal
from typing import Annotated, Literal
from uuid import UUID

from pydantic import AwareDatetime, BaseModel, ConfigDict, Field, PlainSerializer, StringConstraints, field_validator

from app.models.finance import Accreditation, PaymentKind, PaymentMethod
from app.schemas.delivery import Identifier, Revision


def decimal_text(value: Decimal) -> str:
    if value.is_zero():
        return "0"
    text = format(value, "f")
    return text.rstrip("0").rstrip(".") if "." in text else text


Currency = Annotated[str, StringConstraints(pattern=r"^[A-Z]{3}$")]
Money = Annotated[
    Decimal, Field(ge=0, lt=10**18, allow_inf_nan=False, max_digits=28, decimal_places=10),
    PlainSerializer(decimal_text, return_type=str, when_used="json"),
]
PositiveMoney = Annotated[Money, Field(gt=0)]
Reference = Annotated[str, StringConstraints(pattern=r"^OP-[A-Za-z0-9][A-Za-z0-9._-]{0,60}$")]


class MovementInput(BaseModel):
    model_config = ConfigDict(extra="forbid", str_strip_whitespace=True, hide_input_in_errors=True)

    amount: PositiveMoney
    currency: Currency
    method: PaymentMethod
    reference: Reference | None = None
    effective_at: AwareDatetime
    expected_revision: Revision
    idempotency_key: UUID

    @field_validator("amount", mode="before")
    @classmethod
    def exact_input(cls, value: object) -> str | Decimal:
        if not isinstance(value, (str, Decimal)) or len(str(value)) > 32:
            raise ValueError("Indica el importe como cadena decimal.")
        return value

    @field_validator("reference")
    @classmethod
    def no_card_numbers(cls, value: str | None) -> str | None:
        if value and sum(character.isdigit() for character in value) >= 13:
            raise ValueError("Usa una referencia operativa sin números de tarjeta.")
        return value

    @field_validator("effective_at")
    @classmethod
    def utc_instant(cls, value: AwareDatetime) -> AwareDatetime:
        return value.astimezone(timezone.utc)


class RegisterPayment(MovementInput):
    kind: PaymentKind
    charge_id: UUID | None = None


class RegisterGuarantee(MovementInput):
    """Only deposits are accepted in this phase."""


class AccreditAdvance(BaseModel):
    model_config = ConfigDict(extra="forbid", hide_input_in_errors=True)

    expected_revision: Revision
    idempotency_key: UUID
    evidence_pdf: Annotated[str, StringConstraints(max_length=174764, pattern=r"^[A-Za-z0-9+/]+={0,2}$")] | None = None


class AccreditGuarantee(AccreditAdvance):
    """Cashier verification of a registered deposit; amounts come from PostgreSQL."""


class AccreditationReceipt(BaseModel):
    payment_id: Identifier
    reservation_id: Identifier
    receipt_number: str
    actor_id: Identifier
    branch_id: Identifier
    amount: PositiveMoney
    currency: Currency
    method: PaymentMethod
    effective_at: AwareDatetime
    accredited_at: AwareDatetime
    reservation_confirmed: bool


class MovementView(BaseModel):
    reservation_id: Identifier
    actor_id: Identifier
    branch_id: Identifier
    amount: PositiveMoney
    currency: Currency
    method: PaymentMethod
    effective_at: AwareDatetime
    registered_at: AwareDatetime
    accreditation: Accreditation


class PaymentReceipt(MovementView):
    payment_id: Identifier
    receipt_number: str
    kind: PaymentKind
    concept: str
    reservation_confirmed: bool


class GuaranteeMovement(MovementView):
    movement_id: UUID
    receipt_number: str
    nature: Literal["aporte"]
    accreditation_receipt: str | None = None
    accredited_at: AwareDatetime | None = None


class GuaranteeAccreditationReceipt(BaseModel):
    movement_id: UUID
    reservation_id: Identifier
    receipt_number: str
    actor_id: Identifier
    branch_id: Identifier
    amount: PositiveMoney
    currency: Currency
    method: PaymentMethod
    effective_at: AwareDatetime
    accredited_at: AwareDatetime
    required: Money
    in_custody: Money
    outstanding: Money
    deposit_accredited: bool


class GuaranteeBalance(BaseModel):
    reservation_id: Identifier
    currency: Currency
    required: Money
    in_custody: Money
    outstanding: Money
