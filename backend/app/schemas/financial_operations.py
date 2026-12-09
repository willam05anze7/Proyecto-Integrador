from datetime import date
from decimal import Decimal
from typing import Annotated, Literal
from uuid import UUID

from pydantic import AwareDatetime, BaseModel, ConfigDict, Field, PlainSerializer, model_validator

from app.models.finance import PaymentMethod
from app.schemas.delivery import Identifier, Revision
from app.schemas.finance import Currency, Money, PositiveMoney, decimal_text
from app.schemas.rental_return import ChargeLine


SignedMoney = Annotated[
    Decimal, Field(gt=-(10**18), lt=10**18, max_digits=28, decimal_places=10, allow_inf_nan=False),
    PlainSerializer(decimal_text, return_type=str, when_used="json"),
]


class FinanceContract(BaseModel):
    model_config = ConfigDict(extra="forbid", frozen=True)


class CancellationEvent(FinanceContract):
    reservation_id: Identifier
    event_id: UUID
    revision: Revision
    effective_at: AwareDatetime
    pickup_at: AwareDatetime
    kind: Literal["cancelacion", "no_presentacion"]


class ReservationFinanceSummary(FinanceContract):
    reservation_id: Identifier
    branch_id: Identifier
    revision: Revision
    currency: Currency
    state: str = Field(min_length=1)
    agreed_price: Money
    advance_required: Money
    advance_accredited: Money
    advance_pending: Money
    advance_deadline: AwareDatetime | None


class ReservationFinanceStatus(ReservationFinanceSummary):
    writes_enabled: bool


class RefundAuthorization(FinanceContract):
    authorization_id: UUID
    reservation_id: Identifier
    event_id: UUID
    revision: Revision
    owner_id: Identifier
    reason: str = Field(min_length=1, max_length=250)
    approved_at: AwareDatetime
    expires_at: AwareDatetime | None = None
    amount: Money
    currency: Currency
    original_policy: Literal["RN020"]
    used: bool


class RefundEntitlement(FinanceContract):
    policy: Literal["RN018", "RN019", "RN020"]
    amount: Money
    authorization_id: UUID | None = None


class GuaranteeContribution(FinanceContract):
    movement_id: UUID
    reservation_id: Identifier
    method: PaymentMethod
    currency: Currency
    accredited: PositiveMoney
    deducted: Money
    returned: Money
    reversed: Money


class VerifiedCharge(FinanceContract):
    charge_id: UUID
    revision: Revision
    line: ChargeLine
    paid: Money
    deducted: Money


class SettlementSource(FinanceContract):
    rental_id: Identifier
    reservation_id: Identifier
    branch_id: Identifier
    revision: Revision
    currency: Currency
    agreed_price: Money
    # Net accredited base payments. The authority subtracts effective refunds
    # and reversals once, excluding movements allocated to additional charges.
    base_accredited: Money
    custody: Money
    charges: tuple[VerifiedCharge, ...]
    authorized_credit: Money
    open_obligations: tuple[str, ...]


class SettlementView(FinanceContract):
    rental_id: Identifier
    reservation_id: Identifier
    revision: Revision
    currency: Currency
    agreed_price: Money
    due: Money
    accredited: Money
    covered_by_guarantee: Money
    balance: Money
    authorized_credit: Money
    custody: Money
    pending_charge_ids: tuple[UUID, ...]
    determined_charges: tuple[VerifiedCharge, ...]
    pending_determination_amount: None = None
    open_obligations: tuple[str, ...]
    ready: bool


class RefundReceipt(FinanceContract):
    refund_id: UUID
    payment_id: Identifier
    reservation_id: Identifier
    branch_id: Identifier
    actor_id: Identifier
    authorizer_id: Identifier | None = None
    receipt_number: str
    amount: PositiveMoney
    currency: Currency
    method: PaymentMethod
    policy: Literal["RN018", "RN019", "RN020"]
    policy_revision: Revision
    effective_at: AwareDatetime
    registered_at: AwareDatetime


class RefundEntitlementView(RefundEntitlement):
    payment_id: Identifier
    branch_id: Identifier
    currency: Currency
    method: PaymentMethod
    pending: Money
    returned: Money
    reason: str | None = None


class InvoiceLine(FinanceContract):
    source_id: UUID
    reservation_id: Identifier
    vehicle_id: Identifier
    starts_on: date
    ends_on: date
    concept: str = Field(min_length=1)
    currency: Currency
    subtotal: PositiveMoney
    discount: Money


class InvoiceView(FinanceContract):
    invoice_id: Identifier
    customer_id: Identifier
    branch_id: Identifier
    actor_id: Identifier
    request_id: UUID
    kind: Literal["individual", "empresarial"]
    document: Literal["interno", "fiscal"]
    issued_at: AwareDatetime
    currency: Currency
    total: Money
    fiscal_reference: str | None = None

    @model_validator(mode="after")
    def fiscal_source(self):
        if (self.document == "fiscal") != bool(self.fiscal_reference):
            raise ValueError("Referencia fiscal incompatible.")
        return self


class InvoiceDetail(InvoiceView):
    lines: tuple[InvoiceLine, ...]
    legal_name: str | None = None
    tax_id: str | None = None
    fiscal_data_verified: bool | None = None
    period_start: date | None = None
    period_end: date | None = None


class Receivable(FinanceContract):
    obligation_id: UUID
    customer_id: Identifier
    branch_id: Identifier
    currency: Currency
    originated_on: date
    due_on: date
    amount: PositiveMoney
    applied: Money


class CreditPosition(FinanceContract):
    limit: Money
    used: Money
    available: Money
    overdue: bool


class ReceivableView(Receivable):
    balance: Money
    age_days: int = Field(ge=0)
    status: Literal["vigente", "en_mora", "saldada"]
    credit_position: CreditPosition | None = None


class CreditAuthorization(FinanceContract):
    customer_id: Identifier
    authorization_id: UUID
    owner_id: Identifier
    revision: Revision
    currency: Currency
    limit: PositiveMoney
    term_days: int = Field(gt=0)
    valid_from: date
    valid_through: date


class CashMovement(FinanceContract):
    movement_id: UUID
    actor_id: Identifier
    branch_id: Identifier
    effective_at: AwareDatetime
    currency: Currency
    method: PaymentMethod
    amount: PositiveMoney
    kind: Literal[
        "cobro", "garantia", "reembolso", "devolucion_garantia", "deduccion", "reverso",
    ]
    closure_id: UUID | None = None


class CashMethodTotal(FinanceContract):
    method: PaymentMethod
    collections: Money
    deposits: Money
    refunds: Money
    guarantee_returns: Money
    deductions: Money
    reversals: Money
    expected_flow: SignedMoney


class CashClosingView(FinanceContract):
    closing_id: UUID
    actor_id: Identifier
    branch_id: Identifier
    responsible_id: Identifier
    starts_at: AwareDatetime
    ends_at: AwareDatetime
    registered_at: AwareDatetime
    currency: Currency
    receipt_number: str
    totals: tuple[CashMethodTotal, ...]
    counted_cash: Money | None = None
    cash_difference: SignedMoney | None = None
    included_movement_ids: tuple[str, ...] = ()
    observations: str | None = None


class FinancialIntent(FinanceContract):
    expected_revision: Revision
    idempotency_key: UUID


class RefundIntent(FinancialIntent):
    event_id: UUID
    evidence_id: UUID
    authorization_id: UUID | None = None


class GuaranteeRefundIntent(FinancialIntent):
    contribution_id: UUID
    evidence_id: UUID


class DeductionIntent(FinancialIntent):
    contribution_id: UUID
    charge_id: UUID
    charge_revision: Revision
    authorization_id: UUID


class InvoiceIntent(FinancialIntent):
    request_id: UUID


class CashClosingIntent(FinancialIntent):
    reconciliation_id: UUID
