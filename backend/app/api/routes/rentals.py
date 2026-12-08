from typing import Annotated
from uuid import UUID

from fastapi import APIRouter, Depends, Path, Query, Response

from app.api.dependencies import get_authenticated_profile, require_permission
from app.api.routes.deliveries import delivery_errors, require_handover_evidence, require_handover_writes
from app.core.database import get_supabase_client
from app.models.user import UserProfile
from app.repositories.handover_adapters import HandoverAdapters, OperationEvidenceReader
from app.repositories.rental_repository import RentalRepository
from app.schemas.rental_return import (
    CleaningReceipt, CleaningTask, CompleteCleaning, LateRental, PrepareReturn, RentalDetail, RentalView,
    ReturnConfirmation, ReturnPreparation, ReturnReceipt,
)
from app.services.cleaning_service import CleaningService
from app.services.return_service import ReturnService


router = APIRouter(tags=["Alquileres y limpieza"])
Reader = Annotated[UserProfile, Depends(require_permission("returns", "read"))]
Operator = Annotated[UserProfile, Depends(require_permission("returns", "confirm"))]
CleaningReader = Annotated[UserProfile, Depends(require_permission("cleaning", "read"))]
Cleaner = Annotated[UserProfile, Depends(require_permission("cleaning", "complete"))]
RentalId = Annotated[int, Path(gt=0, le=2147483647)]
Offset = Annotated[int, Query(ge=0, le=2147483547)]
Limit = Annotated[int, Query(ge=1, le=100)]


def get_return_service(actor: Annotated[UserProfile, Depends(get_authenticated_profile)]) -> ReturnService:
    if not actor.id_sucursal:
        return ReturnService()
    client = get_supabase_client()
    adapters = HandoverAdapters(client, actor.id_perfil, actor.id_sucursal)
    return ReturnService(
        store=RentalRepository(client), policies=adapters, operations=adapters, upcoming=adapters,
        evidence=OperationEvidenceReader(client, actor.id_perfil, actor.id_sucursal, "return"),
    )


def get_cleaning_service(actor: Annotated[UserProfile, Depends(get_authenticated_profile)]) -> CleaningService:
    if not actor.id_sucursal:
        return CleaningService()
    client = get_supabase_client()
    return CleaningService(RentalRepository(client), HandoverAdapters(client, actor.id_perfil, actor.id_sucursal))


Returns = Annotated[ReturnService, Depends(get_return_service)]
Cleaning = Annotated[CleaningService, Depends(get_cleaning_service)]


@router.get("/rentals", response_model=list[RentalView])
def rentals(
    actor: Reader, service: Returns, response: Response, active: bool = True,
    rental_id: Annotated[int | None, Query(gt=0, le=2147483647)] = None, offset: Offset = 0, limit: Limit = 25,
):
    with delivery_errors(response, "devolucion_no_verificable"):
        return service.rentals(actor, active, rental_id, offset, limit)


@router.get("/rentals/late", response_model=list[LateRental])
def late(actor: Reader, service: Returns, response: Response, offset: Offset = 0, limit: Limit = 25):
    with delivery_errors(response, "devolucion_no_verificable"):
        return service.late(actor, offset, limit)


@router.get("/rentals/{rental_id}", response_model=RentalDetail)
def rental(rental_id: RentalId, actor: Reader, service: Returns, response: Response):
    with delivery_errors(response, "devolucion_no_verificable"):
        return service.rental(actor, rental_id)


@router.post("/rentals/{rental_id}/return/preparations", response_model=ReturnPreparation, status_code=201)
def prepare(rental_id: RentalId, request: PrepareReturn, actor: Operator, service: Returns, response: Response):
    require_handover_writes()
    with delivery_errors(response, "devolucion_no_verificable"):
        return service.prepare(actor, rental_id, request)


@router.post("/rentals/{rental_id}/return", response_model=ReturnReceipt, status_code=201)
def confirm(rental_id: RentalId, request: ReturnConfirmation, actor: Operator, service: Returns, response: Response):
    require_handover_writes()
    require_handover_evidence()
    with delivery_errors(response, "devolucion_no_verificable"):
        return service.confirm(actor, rental_id, request)


@router.get("/cleaning-tasks", response_model=list[CleaningTask])
def cleaning_tasks(actor: CleaningReader, service: Cleaning, response: Response, offset: Offset = 0, limit: Limit = 25):
    with delivery_errors(response, "limpieza_no_verificable"):
        return service.queue(actor, offset, limit)


@router.post("/cleaning-tasks/{task_id}/complete", response_model=CleaningReceipt)
def complete(task_id: UUID, request: CompleteCleaning, actor: Cleaner, service: Cleaning, response: Response):
    require_handover_writes()
    with delivery_errors(response, "limpieza_no_verificable"):
        return service.complete(actor, task_id, request.idempotency_key)
