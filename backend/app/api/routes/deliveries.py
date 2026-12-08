from contextlib import contextmanager
import logging
from typing import Annotated

import httpx
from fastapi import APIRouter, Depends, HTTPException, Path, Query, Response
from postgrest.exceptions import APIError
from pydantic import ValidationError

from app.api.dependencies import get_authenticated_profile, require_permission
from app.core.config import get_settings
from app.core.database import get_supabase_client
from app.models.user import UserProfile
from app.repositories.handover_adapters import HandoverAdapters, OperationEvidenceReader
from app.repositories.rental_repository import DeliveryReservations, RentalRepository
from app.schemas.delivery import DeliveryCandidate, DeliveryConfirmation, DeliveryPreparation, DeliveryReceipt, PrepareDelivery
from app.services.delivery_service import DeliveryConflict, DeliveryNotFound, DeliveryService, DeliveryUnavailable


router = APIRouter(prefix="/deliveries", tags=["Entregas"])
logger = logging.getLogger(__name__)
Reader = Annotated[UserProfile, Depends(require_permission("deliveries", "read"))]
Operator = Annotated[UserProfile, Depends(require_permission("deliveries", "confirm"))]


def get_delivery_service(actor: Annotated[UserProfile, Depends(get_authenticated_profile)]) -> DeliveryService:
    client = get_supabase_client()
    branch = actor.id_sucursal
    if not branch:
        return DeliveryService()
    adapters = HandoverAdapters(client, actor.id_perfil, branch)
    return DeliveryService(
        reservations=DeliveryReservations(client, actor.id_perfil), store=RentalRepository(client),
        customers=adapters, terms=adapters, payments=adapters, fitness=adapters,
        evidence=OperationEvidenceReader(client, actor.id_perfil, branch, "delivery"),
    )


Service = Annotated[DeliveryService, Depends(get_delivery_service)]


def require_handover_writes() -> None:
    settings = get_settings()
    if not settings.handover_writes_enabled or not settings.audit_enabled:
        raise HTTPException(503, "La entrega requiere las escrituras y la auditoría habilitadas.")


def require_handover_evidence() -> None:
    if not get_settings().handover_evidence_enabled:
        raise HTTPException(503, "Las evidencias privadas de entrega aún no están habilitadas.")


@contextmanager
def delivery_errors(response: Response, unavailable_code: str = "entrega_no_verificable"):
    response.headers["Cache-Control"] = "no-store"
    headers = {"Cache-Control": "no-store"}
    try:
        yield
    except DeliveryNotFound as error:
        logger.info("Delivery resource unavailable in authorized scope")
        raise HTTPException(404, "Expediente no encontrado.", headers=headers) from error
    except DeliveryConflict as error:
        raise HTTPException(409, {
            "code": error.code, "requirements": [item.model_dump() for item in error.requirements],
        }, headers=headers) from error
    except DeliveryUnavailable as error:
        raise HTTPException(503, {
            "code": unavailable_code, "requirements": [item.model_dump() for item in error.requirements],
        }, headers=headers) from error
    except APIError as error:
        if error.code == "AD404":
            logger.info("Delivery resource rejected by database authorization")
            raise HTTPException(404, "Expediente no encontrado.", headers=headers) from error
        conflicts = {
            "AD409": "entrega_incompatible" if unavailable_code == "entrega_no_verificable" else "operacion_incompatible",
            "AD410": "idempotencia_en_conflicto", "AD412": "revision_modificada",
        }
        if error.code in conflicts:
            raise HTTPException(409, {"code": conflicts[error.code]}, headers=headers) from error
        raise HTTPException(503, "No se pudo confirmar la operación.", headers=headers) from error
    except (httpx.HTTPError, ValidationError) as error:
        raise HTTPException(503, "No se pudo verificar la operación.", headers=headers) from error


@router.get("/candidates", response_model=list[DeliveryCandidate])
def candidates(
    actor: Reader, service: Service, response: Response,
    offset: Annotated[int, Query(ge=0, le=2147483547)] = 0, limit: Annotated[int, Query(ge=1, le=100)] = 25,
):
    with delivery_errors(response):
        return service.candidates(actor, offset, limit)


@router.get("/candidates/{reservation_id}", response_model=DeliveryCandidate)
def candidate(reservation_id: Annotated[int, Path(gt=0, le=2147483647)], actor: Reader, service: Service, response: Response):
    with delivery_errors(response):
        return service.candidate(actor, reservation_id)


@router.post("/preparations", response_model=DeliveryPreparation, status_code=201)
def prepare(request: PrepareDelivery, actor: Operator, service: Service, response: Response):
    require_handover_writes()
    with delivery_errors(response):
        return service.prepare(actor, request)


@router.post("", response_model=DeliveryReceipt, status_code=201)
def confirm(request: DeliveryConfirmation, actor: Operator, service: Service, response: Response):
    require_handover_writes()
    require_handover_evidence()
    with delivery_errors(response):
        return service.confirm(actor, request)
