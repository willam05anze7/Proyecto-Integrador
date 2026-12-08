from typing import Annotated, Literal
from uuid import UUID

from fastapi import APIRouter, Depends, Query, Response
from pydantic import AwareDatetime, BaseModel, TypeAdapter

from app.api.dependencies import require_permission
from app.api.routes.deliveries import delivery_errors
from app.core.database import get_supabase_client
from app.models.user import UserProfile
from app.schemas.delivery import ContractDocument, Identifier
from app.schemas.rental_return import ChargeLine
from app.services.delivery_service import DeliveryService

router = APIRouter(tags=["Historial de operaciones"])


class OperationHistory(BaseModel):
    id: Identifier
    rental_id: Identifier
    vehicle_id: Identifier
    occurred_at: AwareDatetime
    evidence_ids: tuple[UUID, ...]
    contract: ContractDocument | None = None
    charges: tuple[ChargeLine, ...] = ()


def history(actor: UserProfile, phase: Literal["delivery", "return"], offset: int, limit: int) -> list[OperationHistory]:
    data = get_supabase_client().rpc("autoruta_operation_history", {
        "p_actor": actor.id_perfil, "p_branch": DeliveryService.branch(actor), "p_phase": phase,
        "p_offset": offset, "p_limit": limit,
    }).execute().data
    return TypeAdapter(list[OperationHistory]).validate_python(data)


@router.get("/deliveries/history", response_model=list[OperationHistory])
def deliveries(
    actor: Annotated[UserProfile, Depends(require_permission("deliveries", "read"))], response: Response,
    offset: Annotated[int, Query(ge=0, le=2147483547)] = 0, limit: Annotated[int, Query(ge=1, le=100)] = 10,
):
    with delivery_errors(response):
        return history(actor, "delivery", offset, limit)


@router.get("/rentals/history", response_model=list[OperationHistory])
def returns(
    actor: Annotated[UserProfile, Depends(require_permission("returns", "read"))], response: Response,
    offset: Annotated[int, Query(ge=0, le=2147483547)] = 0, limit: Annotated[int, Query(ge=1, le=100)] = 10,
):
    with delivery_errors(response, "devolucion_no_verificable"):
        return history(actor, "return", offset, limit)
