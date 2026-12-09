from typing import Protocol

from pydantic import TypeAdapter
from supabase import Client

from app.models.delivery import PaymentVerification
from app.schemas.finance import AccreditAdvance, AccreditationReceipt, GuaranteeBalance, GuaranteeMovement, PaymentReceipt, RegisterGuarantee, RegisterPayment
from app.schemas.workshop_incidents import IncidentFinancialSource


class FinanceStore(Protocol):
    def accredit_advance(self, actor: int, branch: int, reservation: int, payment: int, request: AccreditAdvance) -> AccreditationReceipt: ...
    def payments(self, actor: int, branch: int, reservation: int, offset: int, limit: int) -> list[PaymentReceipt]: ...
    def receipt(self, actor: int, branch: int, payment: int) -> PaymentReceipt: ...
    def record_payment(self, actor: int, branch: int, reservation: int, request: RegisterPayment) -> PaymentReceipt: ...
    def guarantee(self, actor: int, branch: int, reservation: int) -> GuaranteeBalance: ...
    def movements(self, actor: int, branch: int, reservation: int, offset: int, limit: int) -> list[GuaranteeMovement]: ...
    def record_guarantee(self, actor: int, branch: int, reservation: int, request: RegisterGuarantee) -> GuaranteeMovement: ...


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

    def verification(self, actor: int, branch: int, reservation: int, revision: str) -> PaymentVerification:
        return TypeAdapter(PaymentVerification).validate_python(self._call(
            "autoruta_finance_verification", actor, branch, p_reservation=reservation, p_revision=revision,
        ))

    def operation_projection(self, actor: int, branch: int, operation: str, **params: object) -> object:
        """Read a scoped projection; the RPC verifies the actor and expediente again."""
        if operation == "reservation_summary":
            return self._call("autoruta_reservation_finance_summary", actor, branch, p_reservation=params["p_record"])
        return self._call("autoruta_read_financial_operation", actor, branch, p_operation=operation, **params)

    def incident_sources(self, actor: int, branch: int, rental: int) -> list[IncidentFinancialSource]:
        data = self._call("autoruta_incident_finance_read", actor, branch, p_rental=rental)
        return TypeAdapter(list[IncidentFinancialSource]).validate_python(data)
