from datetime import date
from typing import Annotated, Literal, TypeVar

from uuid import UUID

from fastapi import APIRouter, Depends, HTTPException, Query, Response
from pydantic import TypeAdapter

from app.api.dependencies import require_permission
from app.api.routes.finance import Limit, NO_STORE, Offset, RecordId, finance_errors, require_finance_writes
from app.core.config import get_settings
from app.core.database import get_supabase_client
from app.models.user import UserProfile
from app.repositories.finance_repository import FinanceRepository
from app.schemas.finance import PaymentReceipt
from app.schemas.financial_operations import (
    CashClosingIntent, CashClosingView, CompanyCreditApproval, CompanyInvoiceRequest, CreditAuthorization, DeductionIntent,
    DisbursementReceipt, GuaranteeRefundIntent,
    InvoiceDetail, InvoiceIntent, InvoiceView, ReceivableCollection, ReceivableView, RefundEntitlementView, RefundIntent, RefundReceipt,
    ReservationFinanceStatus, ReservationFinanceSummary, SettlementChargeResolution, SettlementConfirmation,
    SettlementPlanRequest, SettlementSource, SettlementView,
)
from app.services.finance_service import FinanceNotFound, FinanceService
from app.services.financial_operations import SettlementService

router = APIRouter(tags=["Liquidación y facturación"])
CreditApprover = Annotated[UserProfile, Depends(require_permission("finance", "approve_company_credit"))]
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


def record_disbursement(
    actor: UserProfile, response: Response, operation: str, record: int, body: RefundIntent,
) -> DisbursementReceipt:
    require_finance_writes()
    with finance_errors(response):
        scope = FinanceService._scope(actor)
        receipt = FinanceRepository(get_supabase_client()).record_disbursement(*scope, operation, record, body)
        if (receipt.branch_id != scope[1] or receipt.actor_id != scope[0]
            or (operation == "refund" and receipt.payment_id != record)
            or (isinstance(body, GuaranteeRefundIntent) and (
                receipt.reservation_id != record or receipt.contribution_id != body.contribution_id
            ))
        ):
            raise FinanceNotFound()
        return receipt


def read_disbursements(
    actor: UserProfile, response: Response, operation: str, record: int, offset: int, limit: int,
) -> list[DisbursementReceipt]:
    with finance_errors(response):
        scope = FinanceService._scope(actor)
        receipts = FinanceRepository(get_supabase_client()).disbursements(*scope, operation, record, offset, limit)
        if any(row.branch_id != scope[1] or (
            row.payment_id != record if operation == "refund" else row.reservation_id != record
        ) for row in receipts):
            raise FinanceNotFound()
        return receipts


@router.get("/payments/{payment_id}/disbursements", response_model=list[DisbursementReceipt])
def payment_disbursements(payment_id: RecordId, actor: Reader, response: Response, offset: Offset = 0, limit: Limit = 25):
    return read_disbursements(actor, response, "refund", payment_id, offset, limit)


@router.get("/reservations/{reservation_id}/guarantee/disbursements", response_model=list[DisbursementReceipt])
def guarantee_disbursements(reservation_id: RecordId, actor: Reader, response: Response, offset: Offset = 0, limit: Limit = 25):
    return read_disbursements(actor, response, "guarantee_return", reservation_id, offset, limit)


@router.post("/payments/{payment_id}/refunds", status_code=201, response_model=DisbursementReceipt)
def record_refund(payment_id: RecordId, body: RefundIntent, actor: Cashier, response: Response):
    return record_disbursement(actor, response, "refund", payment_id, body)


@router.post("/reservations/{reservation_id}/guarantee/deductions", status_code=201)
def deduct_guarantee(reservation_id: RecordId, body: DeductionIntent, actor: Reader):
    unavailable()


@router.post("/reservations/{reservation_id}/guarantee/refunds", status_code=201, response_model=DisbursementReceipt)
def refund_guarantee(reservation_id: RecordId, body: GuaranteeRefundIntent, actor: Cashier, response: Response):
    return record_disbursement(actor, response, "guarantee_return", reservation_id, body)


@router.get("/rentals/{rental_id}/settlement", response_model=SettlementView)
def settlement(rental_id: RecordId, actor: Reader, response: Response):
    with finance_errors(response):
        source = read_projection(actor, "settlement", TypeAdapter(SettlementSource), record_id=rental_id)
        if source.rental_id != rental_id or source.branch_id != actor.id_sucursal:
            raise FinanceNotFound()
        return SettlementService().project(source)


def settlement_operation(actor: UserProfile, response: Response, action: str, rental_id: int, request: dict) -> dict:
    with finance_errors(response):
        scope = FinanceService._scope(actor)
        data = FinanceRepository(get_supabase_client()).settlement_operation(*scope, action, rental_id, request)
        if not isinstance(data, dict) or (data.get("rental_id") != rental_id):
            raise FinanceNotFound()
        if "branch_id" in data and data["branch_id"] != scope[1]:
            raise FinanceNotFound()
        return data


@router.get("/rentals/{rental_id}/settlement-plan")
def settlement_plan(rental_id: RecordId, actor: Reader, response: Response):
    """Saldo, cargos, garantía disponible y propuesta de deducción y devolución."""
    return settlement_operation(actor, response, "preview", rental_id, {})


@router.post("/rentals/{rental_id}/settlement-plan/charge-resolutions")
def resolve_settlement_charge(rental_id: RecordId, body: SettlementChargeResolution, actor: Reader, response: Response):
    """El Administrador determina un cargo de devolución pendiente."""
    require_finance_writes()
    return settlement_operation(actor, response, "resolve_charge", rental_id, body.model_dump(mode="json", exclude_none=True))


@router.post("/rentals/{rental_id}/settlement-plan/approvals")
def approve_settlement(rental_id: RecordId, body: SettlementPlanRequest, actor: Reader, response: Response):
    """El Administrador autoriza las deducciones de garantía de la revisión vigente."""
    require_finance_writes()
    return settlement_operation(actor, response, "approve", rental_id, body.model_dump(mode="json"))


@router.post("/rentals/{rental_id}/settlement", status_code=201)
def confirm_settlement(rental_id: RecordId, body: SettlementConfirmation, actor: Cashier, response: Response):
    """Caja aplica las deducciones autorizadas y devuelve el remanente de la garantía."""
    require_finance_writes()
    return settlement_operation(actor, response, "settle", rental_id, body.model_dump(mode="json", exclude_none=True))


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


@router.post("/rentals/{rental_id}/internal-invoice", status_code=201, response_model=InvoiceDetail)
def issue_internal_invoice(rental_id: RecordId, actor: Cashier, response: Response):
    require_finance_writes()
    with finance_errors(response):
        scope = FinanceService._scope(actor)
        repository = FinanceRepository(get_supabase_client())
        invoice = InvoiceDetail.model_validate(repository.internal_invoice(*scope, "issue", rental_id))
        if invoice.branch_id != scope[1]:
            raise FinanceNotFound()
        return invoice


@router.post("/company-invoices/{customer_id}", status_code=201, response_model=InvoiceDetail)
def issue_company_invoice(customer_id: RecordId, body: CompanyInvoiceRequest, actor: Cashier, response: Response):
    require_finance_writes()
    with finance_errors(response):
        scope = FinanceService._scope(actor)
        result = FinanceRepository(get_supabase_client()).issue_company_invoice(*scope, customer_id, body.model_dump(mode="json"))
        invoice = InvoiceDetail.model_validate(result)
        if invoice.branch_id != scope[1] or invoice.customer_id != customer_id or invoice.kind != "empresarial":
            raise FinanceNotFound()
        return invoice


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


@router.post("/receivables/{obligation_id}/payments", status_code=201, response_model=PaymentReceipt)
def collect_receivable(obligation_id: UUID, body: ReceivableCollection, actor: Cashier, response: Response):
    require_finance_writes()
    with finance_errors(response):
        scope = FinanceService._scope(actor)
        receipt = FinanceRepository(get_supabase_client()).collect_receivable(
            *scope, str(obligation_id), body.model_dump(mode="json", exclude_none=True),
        )
        if receipt.actor_id != scope[0] or receipt.branch_id != scope[1]:
            raise FinanceNotFound()
        return receipt


@router.post("/company-credit/{customer_id}", response_model=CreditAuthorization)
def approve_company_credit(customer_id: RecordId, body: CompanyCreditApproval, actor: CreditApprover, response: Response):
    require_finance_writes()
    with finance_errors(response):
        scope = FinanceService._scope(actor)
        approval = CreditAuthorization.model_validate(FinanceRepository(get_supabase_client()).approve_company_credit(
            *scope, customer_id, body.model_dump(mode="json"),
        ))
        if approval.customer_id != customer_id or approval.owner_id != scope[0]:
            raise FinanceNotFound()
        return approval


@router.get("/cash-closings", response_model=list[CashClosingView])
def cash_closings(actor: Reader, response: Response, offset: Offset = 0, limit: Limit = 25):
    with finance_errors(response):
        return read_projection(actor, "cash_closings", TypeAdapter(list[CashClosingView]), offset=offset, limit=limit)


@router.get("/cash-closings/preview")
def cash_closing_preview(actor: Cashier, response: Response, business_day: date | None = None) -> dict:
    """Totales del día por método antes de cerrar (movimientos aún no incluidos en otro cierre)."""
    with finance_errors(response):
        scope = FinanceService._scope(actor)
        request = {"business_day": business_day.isoformat()} if business_day else {}
        result = FinanceRepository(get_supabase_client()).cash_closing(*scope, "preview", request=request)
        if not isinstance(result, dict):
            raise FinanceNotFound()
        return result


@router.post("/cash-closings", status_code=201, response_model=CashClosingView)
def record_cash_closing(body: CashClosingIntent, actor: Cashier, response: Response):
    require_finance_writes()
    with finance_errors(response):
        scope = FinanceService._scope(actor)
        result = FinanceRepository(get_supabase_client()).cash_closing(
            *scope, "close", request=body.model_dump(mode="json"),
        )
        closing = CashClosingView.model_validate(result)
        if closing.actor_id != scope[0] or closing.branch_id != scope[1]:
            raise FinanceNotFound()
        return closing
