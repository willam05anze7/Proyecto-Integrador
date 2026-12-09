from typing import Annotated, Literal, TypeVar

from fastapi import APIRouter, Depends, HTTPException, Query, Response
from pydantic import TypeAdapter

from app.api.dependencies import require_permission
from app.api.routes.finance import Limit, NO_STORE, Offset, RecordId, finance_errors, require_finance_writes
from app.core.config import get_settings
from app.core.database import get_supabase_client
from app.models.user import UserProfile
from app.repositories.finance_repository import FinanceRepository
from app.schemas.financial_operations import (
    CashClosingIntent, CashClosingView, DeductionIntent, FinancialIntent, GuaranteeRefundIntent,
    InvoiceDetail, InvoiceIntent, InvoiceView, ReceivableView, RefundEntitlementView, RefundIntent, RefundReceipt,
    ReservationFinanceStatus, ReservationFinanceSummary, SettlementSource, SettlementView,
)
from app.services.finance_service import FinanceNotFound, FinanceService
from app.services.financial_operations import SettlementService

router = APIRouter(tags=["Liquidación y facturación"])
Reader = Annotated[UserProfile, Depends(require_permission("finance", "read"))]
Cashier = Annotated[UserProfile, Depends(require_permission("finance", "cashier_operations"))]
SummaryReader = Annotated[UserProfile, Depends(require_permission("finance", "reservation_summary"))]
Projection = TypeVar("Projection")


def read_projection(
    actor: UserProfile, operation: str, adapter: TypeAdapter[Projection], *,
    record_id: int | None = None, offset: int = 0, limit: int = 25,
    filters: dict[str, object] | None = None,
) -> Projection:
    scope = FinanceService._scope(actor)
    data = FinanceRepository(get_supabase_client()).operation_projection(
        *scope, operation, p_record=record_id, p_offset=offset, p_limit=limit, p_filters=filters or {},
    )
    projection = adapter.validate_python(data)
    entries = projection if isinstance(projection, list) else [projection]
    if any(entry.branch_id != scope[1] for entry in entries):
        raise FinanceNotFound()
    return projection


def unavailable() -> None:
    require_finance_writes()
    raise HTTPException(503, {"code": "autoridad_financiera_no_disponible"}, headers=NO_STORE)


@router.get("/reservations/{reservation_id}/finance-summary", response_model=ReservationFinanceStatus)
def reservation_summary(reservation_id: RecordId, actor: SummaryReader, response: Response):
    with finance_errors(response):
        summary = read_projection(
            actor, "reservation_summary", TypeAdapter(ReservationFinanceSummary), record_id=reservation_id,
        )
        if summary.reservation_id != reservation_id:
            raise FinanceNotFound()
        settings = get_settings()
        return ReservationFinanceStatus(
            **summary.model_dump(), writes_enabled=settings.finance_writes_enabled and settings.audit_enabled,
        )


@router.get("/payments/{payment_id}/refunds", response_model=list[RefundReceipt])
def refunds(payment_id: RecordId, actor: Reader, response: Response, offset: Offset = 0, limit: Limit = 25):
    with finance_errors(response):
        entries = read_projection(actor, "refunds", TypeAdapter(list[RefundReceipt]), record_id=payment_id, offset=offset, limit=limit)
        if any(entry.payment_id != payment_id or entry.branch_id != actor.id_sucursal for entry in entries):
            raise FinanceNotFound()
        return entries


@router.get("/payments/{payment_id}/refund-entitlement", response_model=RefundEntitlementView)
def refund_entitlement(payment_id: RecordId, actor: Reader, response: Response):
    with finance_errors(response):
        result = read_projection(
            actor, "refund_entitlement", TypeAdapter(RefundEntitlementView), record_id=payment_id,
        )
        if result.payment_id != payment_id:
            raise FinanceNotFound()
        return result


@router.post("/payments/{payment_id}/refunds", status_code=201)
def record_refund(payment_id: RecordId, body: RefundIntent, actor: Reader):
    unavailable()


@router.post("/reservations/{reservation_id}/guarantee/deductions", status_code=201)
def deduct_guarantee(reservation_id: RecordId, body: DeductionIntent, actor: Reader):
    unavailable()


@router.post("/reservations/{reservation_id}/guarantee/refunds", status_code=201)
def refund_guarantee(reservation_id: RecordId, body: GuaranteeRefundIntent, actor: Cashier):
    unavailable()


@router.get("/rentals/{rental_id}/settlement", response_model=SettlementView)
def settlement(rental_id: RecordId, actor: Reader, response: Response):
    with finance_errors(response):
        source = read_projection(actor, "settlement", TypeAdapter(SettlementSource), record_id=rental_id)
        if source.rental_id != rental_id or source.branch_id != actor.id_sucursal:
            raise FinanceNotFound()
        return SettlementService().project(source)


@router.post("/rentals/{rental_id}/settlement", status_code=201)
def confirm_settlement(rental_id: RecordId, body: FinancialIntent, actor: Reader):
    unavailable()


@router.get("/invoices", response_model=list[InvoiceView])
def invoices(actor: Reader, response: Response, offset: Offset = 0, limit: Limit = 25):
    with finance_errors(response):
        return read_projection(actor, "invoices", TypeAdapter(list[InvoiceView]), offset=offset, limit=limit)


@router.get("/invoices/{invoice_id}", response_model=InvoiceDetail)
def invoice(invoice_id: RecordId, actor: Reader, response: Response):
    with finance_errors(response):
        entry = read_projection(actor, "invoice", TypeAdapter(InvoiceDetail), record_id=invoice_id)
        if entry.invoice_id != invoice_id or entry.branch_id != actor.id_sucursal:
            raise FinanceNotFound()
        return entry


@router.post("/invoices", status_code=201)
def record_invoice(body: InvoiceIntent, actor: Cashier):
    unavailable()


@router.get("/receivables", response_model=list[ReceivableView])
def receivables(
    actor: Reader, response: Response, offset: Offset = 0, limit: Limit = 25,
    customer_id: Annotated[int | None, Query(gt=0, le=2147483647)] = None,
    status: Literal["vigente", "en_mora", "saldada"] | None = None,
):
    with finance_errors(response):
        return read_projection(
            actor, "receivables", TypeAdapter(list[ReceivableView]), offset=offset, limit=limit,
            filters={"customer_id": customer_id, "status": status},
        )


@router.get("/cash-closings", response_model=list[CashClosingView])
def cash_closings(actor: Reader, response: Response, offset: Offset = 0, limit: Limit = 25):
    with finance_errors(response):
        return read_projection(actor, "cash_closings", TypeAdapter(list[CashClosingView]), offset=offset, limit=limit)


@router.post("/cash-closings", status_code=201)
def record_cash_closing(body: CashClosingIntent, actor: Cashier):
    unavailable()
