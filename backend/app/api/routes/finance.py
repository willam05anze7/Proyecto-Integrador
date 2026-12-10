from contextlib import contextmanager
from typing import Annotated
from uuid import UUID

import httpx
from fastapi import APIRouter, Depends, HTTPException, Path, Query, Response
from postgrest.exceptions import APIError
from pydantic import ValidationError

from app.api.dependencies import require_permission
from app.core.config import get_settings
from app.core.database import get_supabase_client
from app.models.user import UserProfile
from app.repositories.finance_repository import FinanceRepository
from app.schemas.finance import (
    AccreditAdvance, AccreditGuarantee, AccreditationReceipt, GuaranteeAccreditationReceipt, GuaranteeBalance,
    GuaranteeMovement, PaymentReceipt, RegisterGuarantee, RegisterPayment,
)
from app.services.finance_service import FinanceConflict, FinanceNotFound, FinanceService

router = APIRouter(tags=["Pagos y garantías"])
Reader = Annotated[UserProfile, Depends(require_permission("finance", "read"))]
PaymentWriter = Annotated[UserProfile, Depends(require_permission("finance", "record_payment"))]
Cashier = Annotated[UserProfile, Depends(require_permission("finance", "cashier_operations"))]
GuaranteeWriter = Annotated[UserProfile, Depends(require_permission("finance", "record_guarantee"))]
RecordId = Annotated[int, Path(gt=0, le=2147483647)]
Offset = Annotated[int, Query(ge=0, le=2147483547)]
Limit = Annotated[int, Query(ge=1, le=100)]
NO_STORE = {"Cache-Control": "no-store"}


def get_finance_service() -> FinanceService:
    return FinanceService(FinanceRepository(get_supabase_client()))


def require_finance_writes() -> None:
    settings = get_settings()
    if not settings.finance_writes_enabled or not settings.audit_enabled:
        raise HTTPException(503, {"code": "escrituras_financieras_no_habilitadas"}, headers=NO_STORE)


@contextmanager
def finance_errors(response: Response):
    response.headers.update(NO_STORE)
    try:
        yield
    except FinanceNotFound as error:
        raise HTTPException(404, "Expediente no encontrado.", headers=NO_STORE) from error
    except FinanceConflict as error:
        raise HTTPException(409, {"code": str(error)}, headers=NO_STORE) from error
    except APIError as error:
        if error.code == "AF404":
            raise HTTPException(404, "Expediente no encontrado.", headers=NO_STORE) from error
        conflicts = {
            "AF409": "operacion_financiera_incompatible", "AF410": "idempotencia_en_conflicto",
            "AF412": "revision_modificada", "AF422": "moneda_incompatible",
            "AF403": "autorizacion_requerida",
        }
        if error.code in conflicts:
            raise HTTPException(409, {"code": conflicts[error.code]}, headers=NO_STORE) from error
        raise HTTPException(503, {"code": "operacion_financiera_no_verificable"}, headers=NO_STORE) from error
    except (httpx.HTTPError, ValidationError) as error:
        raise HTTPException(503, {"code": "operacion_financiera_no_verificable"}, headers=NO_STORE) from error


@router.get("/reservations/{reservation_id}/payments", response_model=list[PaymentReceipt])
def payments(reservation_id: RecordId, actor: Reader, response: Response, offset: Offset = 0, limit: Limit = 25):
    with finance_errors(response):
        return get_finance_service().payments(actor, reservation_id, offset, limit)


@router.post("/reservations/{reservation_id}/payments", response_model=PaymentReceipt, status_code=201)
def record_payment(reservation_id: RecordId, body: RegisterPayment, actor: PaymentWriter, response: Response):
    require_finance_writes()
    with finance_errors(response):
        return get_finance_service().record_payment(actor, reservation_id, body)


@router.get("/payments/{payment_id}/receipt", response_model=PaymentReceipt)
def receipt(payment_id: RecordId, actor: Reader, response: Response):
    with finance_errors(response):
        return get_finance_service().receipt(actor, payment_id)


@router.post("/reservations/{reservation_id}/payments/{payment_id}/accreditation", response_model=AccreditationReceipt)
def accredit_advance(reservation_id: RecordId, payment_id: RecordId, body: AccreditAdvance, actor: Cashier, response: Response):
    require_finance_writes()
    with finance_errors(response):
        return get_finance_service().accredit_advance(actor, reservation_id, payment_id, body)


@router.get("/reservations/{reservation_id}/guarantee", response_model=GuaranteeBalance)
def guarantee(reservation_id: RecordId, actor: Reader, response: Response):
    with finance_errors(response):
        return get_finance_service().guarantee(actor, reservation_id)


@router.get("/reservations/{reservation_id}/guarantee/movements", response_model=list[GuaranteeMovement])
def movements(reservation_id: RecordId, actor: Reader, response: Response, offset: Offset = 0, limit: Limit = 25):
    with finance_errors(response):
        return get_finance_service().movements(actor, reservation_id, offset, limit)


@router.post("/reservations/{reservation_id}/guarantee/movements", response_model=GuaranteeMovement, status_code=201)
def record_guarantee(reservation_id: RecordId, body: RegisterGuarantee, actor: GuaranteeWriter, response: Response):
    require_finance_writes()
    with finance_errors(response):
        return get_finance_service().record_guarantee(actor, reservation_id, body)


@router.post(
    "/reservations/{reservation_id}/guarantee/movements/{movement_id}/accreditation",
    response_model=GuaranteeAccreditationReceipt,
)
def accredit_guarantee(
    reservation_id: RecordId, movement_id: UUID, body: AccreditGuarantee, actor: Cashier, response: Response,
):
    require_finance_writes()
    with finance_errors(response):
        return get_finance_service().accredit_guarantee(actor, reservation_id, movement_id, body)
