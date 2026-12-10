from typing import Protocol
from uuid import UUID

from pydantic import TypeAdapter
from supabase import Client

from app.models.delivery import PaymentVerification
from app.schemas.finance import (
    AccreditAdvance, AccreditGuarantee, AccreditationReceipt, GuaranteeAccreditationReceipt, GuaranteeBalance,
    GuaranteeMovement, PaymentReceipt, RegisterGuarantee, RegisterPayment,
)
from app.schemas.financial_operations import DisbursementReceipt, RefundIntent
from app.schemas.workshop_incidents import IncidentFinancialSource


class FinanceStore(Protocol):
    def accredit_advance(self, actor: int, branch: int, reservation: int, payment: int, request: AccreditAdvance) -> AccreditationReceipt: ...
    def payments(self, actor: int, branch: int, reservation: int, offset: int, limit: int) -> list[PaymentReceipt]: ...
    def receipt(self, actor: int, branch: int, payment: int) -> PaymentReceipt: ...
    def record_payment(self, actor: int, branch: int, reservation: int, request: RegisterPayment) -> PaymentReceipt: ...
    def guarantee(self, actor: int, branch: int, reservation: int) -> GuaranteeBalance: ...
    def movements(self, actor: int, branch: int, reservation: int, offset: int, limit: int) -> list[GuaranteeMovement]: ...
    def record_guarantee(self, actor: int, branch: int, reservation: int, request: RegisterGuarantee) -> GuaranteeMovement: ...
    def accredit_guarantee(
        self, actor: int, branch: int, reservation: int, movement: UUID, request: AccreditGuarantee,
    ) -> GuaranteeAccreditationReceipt: ...


class FinanceRepository:
    def __init__(self, client: Client) -> None:
        self.client = client

    def _call(self, operation: str, actor: int, branch: int, **params: object) -> object:
        return self.client.rpc(
            operation, {"p_actor": actor, "p_branch": branch, **params},
        ).execute().data

    def payments(self, actor: int, branch: int, reservation: int, offset: int, limit: int) -> list[PaymentReceipt]:
        data = self._call("autoruta_read_payments", actor, branch, p_reservation=reservation, p_offset=offset, p_limit=limit)
        return TypeAdapter(list[PaymentReceipt]).validate_python(data)

    def receipt(self, actor: int, branch: int, payment: int) -> PaymentReceipt:
        return PaymentReceipt.model_validate(self._call("autoruta_payment_receipt", actor, branch, p_payment=payment))

    def accredit_advance(self, actor: int, branch: int, reservation: int, payment: int, request: AccreditAdvance) -> AccreditationReceipt:
        return AccreditationReceipt.model_validate(self._call(
            "autoruta_accredit_advance", actor, branch, p_reservation=reservation, p_payment=payment,
            p_request=request.model_dump(mode="json", exclude_none=True),
        ))

    def record_payment(self, actor: int, branch: int, reservation: int, request: RegisterPayment) -> PaymentReceipt:
        return PaymentReceipt.model_validate(self._call(
            "autoruta_record_payment", actor, branch, p_reservation=reservation, p_request=request.model_dump(mode="json"),
        ))

    def guarantee(self, actor: int, branch: int, reservation: int) -> GuaranteeBalance:
        return GuaranteeBalance.model_validate(self._call("autoruta_guarantee_balance", actor, branch, p_reservation=reservation))

    def movements(self, actor: int, branch: int, reservation: int, offset: int, limit: int) -> list[GuaranteeMovement]:
        data = self._call("autoruta_read_guarantee", actor, branch, p_reservation=reservation, p_offset=offset, p_limit=limit)
        return TypeAdapter(list[GuaranteeMovement]).validate_python(data)

    def record_guarantee(self, actor: int, branch: int, reservation: int, request: RegisterGuarantee) -> GuaranteeMovement:
        return GuaranteeMovement.model_validate(self._call(
            "autoruta_record_guarantee", actor, branch, p_reservation=reservation, p_request=request.model_dump(mode="json"),
        ))

    def accredit_guarantee(
        self, actor: int, branch: int, reservation: int, movement: UUID, request: AccreditGuarantee,
    ) -> GuaranteeAccreditationReceipt:
        return GuaranteeAccreditationReceipt.model_validate(self._call(
            "autoruta_accredit_guarantee", actor, branch, p_reservation=reservation, p_contribution=str(movement),
            p_request=request.model_dump(mode="json", exclude_none=True),
        ))

    def verification(self, actor: int, branch: int, reservation: int, revision: str) -> PaymentVerification:
        return TypeAdapter(PaymentVerification).validate_python(self._call(
            "autoruta_finance_verification", actor, branch, p_reservation=reservation, p_revision=revision,
        ))

    def operation_projection(self, actor: int, branch: int, operation: str, **params: object) -> object:
        """Read a scoped projection; the RPC verifies the actor and expediente again."""
        if operation == "reservation_summary":
            return self._call("autoruta_reservation_finance_summary", actor, branch, p_reservation=params["p_record"])
        if operation in {"invoices", "invoice"}:
            return self.internal_invoice(actor, branch, "list" if operation == "invoices" else "detail",
                                         params["p_record"], params["p_offset"], params["p_limit"])
        if operation == "cash_closings":
            return self.cash_closing(actor, branch, "list", params["p_offset"], params["p_limit"])
        if operation == "receivables":
            filters = params.get("p_filters") or {}
            return self._call("autoruta_receivable_list", actor, branch, p_offset=params["p_offset"],
                              p_limit=params["p_limit"], p_customer=filters.get("customer_id"),
                              p_status=filters.get("status"))
        return self._call("autoruta_read_financial_operation", actor, branch, p_operation=operation, **params)

    def internal_invoice(
        self, actor: int, branch: int, action: str, record: object, offset: object = 0, limit: object = 25,
    ) -> object:
        return self._call("autoruta_internal_invoice_operation", actor, branch, p_action=action,
                          p_record=record, p_offset=offset, p_limit=limit)

    def issue_company_invoice(self, actor: int, branch: int, customer: int, request: dict[str, object]) -> object:
        return self._call("autoruta_company_invoice_issue", actor, branch, p_customer=customer,
                          p_start=request["period_start"], p_end=request["period_end"], p_key=request["idempotency_key"])

    def cash_closing(
        self, actor: int, branch: int, action: str, offset: object = 0, limit: object = 25,
        request: dict[str, object] | None = None,
    ) -> object:
        return self._call("autoruta_cash_closing_operation", actor, branch, p_action=action,
                          p_offset=offset, p_limit=limit, p_request=request or {})

    def collect_receivable(self, actor: int, branch: int, obligation: str, request: dict[str, object]) -> PaymentReceipt:
        return PaymentReceipt.model_validate(self._call("autoruta_receivable_collect", actor, branch,
                                                       p_obligation=obligation, p_request=request))

    def approve_company_credit(
        self, actor: int, branch: int, customer: int, approval: dict[str, object],
    ) -> object:
        return self._call("autoruta_company_credit_approve", actor, branch, p_customer=customer,
                          p_revision=approval["expected_revision"], p_limit=approval["limit"],
                          p_days=approval["term_days"], p_valid_from=approval["valid_from"],
                          p_valid_through=approval["valid_through"], p_verified=approval["portfolio_verified"])

    def settlement_operation(self, actor: int, branch: int, action: str, rental: int, request: dict[str, object]) -> object:
        """Liquidación (migración 14): PostgreSQL valida rol, revisión, autorización e idempotencia."""
        return self._call(
            "autoruta_settlement_operation", actor, branch, p_action=action, p_rental=rental, p_request=request,
        )

    def record_disbursement(
        self, actor: int, branch: int, operation: str, record: int, request: RefundIntent,
    ) -> DisbursementReceipt:
        return DisbursementReceipt.model_validate(self._call(
            "autoruta_record_reservation_disbursement", actor, branch, p_operation=operation,
            p_record=record, p_request=request.model_dump(mode="json", exclude_none=True),
        ))

    def disbursements(
        self, actor: int, branch: int, operation: str, record: int, offset: int, limit: int,
    ) -> list[DisbursementReceipt]:
        return TypeAdapter(list[DisbursementReceipt]).validate_python(self._call(
            "autoruta_read_reservation_disbursements", actor, branch, p_operation=operation,
            p_record=record, p_offset=offset, p_limit=limit,
        ))

    def incident_sources(self, actor: int, branch: int, rental: int) -> list[IncidentFinancialSource]:
        data = self._call("autoruta_incident_finance_read", actor, branch, p_rental=rental)
        return TypeAdapter(list[IncidentFinancialSource]).validate_python(data)
