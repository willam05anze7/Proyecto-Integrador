from typing import Annotated
from uuid import NAMESPACE_URL, uuid5

import httpx
from fastapi import APIRouter, Depends, HTTPException, Query, Response
from postgrest.exceptions import APIError

from app.api.dependencies import require_permission
from app.api.routes.finance import Limit, NO_STORE, Offset, RecordId
from app.core.config import get_settings
from app.core.database import get_supabase_client
from app.models.user import UserProfile
from app.repositories.workshop_incident_repository import WorkshopIncidentRepository
from app.schemas.workshop_incidents import (
    FineInput, IncidentChargeApproval, IncidentChargeInput, IncidentFollowup, IncidentInput, MaintenanceComplete,
    MaintenanceInput, MaintenanceStart, MaintenanceUpdate, OperationalInput, PartInput, PartUse, Transition,
    WorkshopInput, WorkshopUpdate,
)
from app.services.workshop_incident_service import OperationNotFound, WorkshopIncidentService

router = APIRouter(tags=["Mantenimiento e incidentes"])
WorkshopReader = Annotated[UserProfile, Depends(require_permission("workshops", "read"))]
WorkshopManager = Annotated[UserProfile, Depends(require_permission("workshops", "manage"))]
Maintainer = Annotated[UserProfile, Depends(require_permission("workshops", "maintain"))]
StockOperator = Annotated[UserProfile, Depends(require_permission("workshops", "stock"))]
FitnessReader = Annotated[UserProfile, Depends(require_permission("workshops", "fitness"))]
IncidentReader = Annotated[UserProfile, Depends(require_permission("incidents", "read"))]
ChargeReader = Annotated[UserProfile, Depends(require_permission("incidents", "read_charges"))]
EvidenceReader = Annotated[UserProfile, Depends(require_permission("incidents", "read_evidence"))]
Reporter = Annotated[UserProfile, Depends(require_permission("incidents", "report"))]
FineRecorder = Annotated[UserProfile, Depends(require_permission("incidents", "fine"))]
Investigator = Annotated[UserProfile, Depends(require_permission("incidents", "followup"))]
Search = Annotated[str, Query(max_length=120)]


def execute(
    response: Response, actor: UserProfile, domain: str, action: str, *,
    item: int | None = None, body: OperationalInput | None = None,
    offset: int = 0, limit: int = 25, filters: dict[str, object] | None = None,
) -> object:
    response.headers.update(NO_STORE)
    settings = get_settings()
    enabled = settings.maintenance_writes_enabled if domain == "maintenance" else settings.incident_writes_enabled
    if body is not None and not (enabled and settings.audit_enabled):
        raise HTTPException(503, {"code": "escrituras_operativas_no_habilitadas"}, headers=NO_STORE)
    try:
        service = WorkshopIncidentService(WorkshopIncidentRepository(get_supabase_client()))
        return service.run(actor, domain, action, record=item, request=body, filters=filters, offset=offset, limit=limit)
    except OperationNotFound as error:
        raise HTTPException(404, {"code": "expediente_no_encontrado"}, headers=NO_STORE) from error
    except APIError as error:
        errors = {
            "AM404": (404, "expediente_no_encontrado"),
            "AM409": (409, "operacion_incompatible"),
            "AM410": (409, "idempotencia_en_conflicto"),
            "AM412": (409, "revision_modificada"),
            "AM422": (422, "datos_operativos_invalidos"),
        }
        status, code = errors.get(error.code, (503, "fuente_operativa_no_disponible"))
        raise HTTPException(status, {"code": code}, headers=NO_STORE) from error
    except httpx.HTTPError as error:
        raise HTTPException(503, {"code": "fuente_operativa_no_disponible"}, headers=NO_STORE) from error


@router.get("/workshops")
def workshops(response: Response, actor: WorkshopReader, offset: Offset = 0, limit: Limit = 25, q: Search = ""):
    return execute(response, actor, "maintenance", "workshops", offset=offset, limit=limit, filters={"q": q})


@router.get("/workshops/{item}")
def workshop(response: Response, actor: WorkshopReader, item: RecordId):
    return execute(response, actor, "maintenance", "workshop", item=item)


@router.post("/workshops")
def create_workshop(response: Response, actor: WorkshopManager, body: WorkshopInput):
    return execute(response, actor, "maintenance", "create_workshop", body=body)


@router.patch("/workshops/{item}")
def update_workshop(response: Response, actor: WorkshopManager, item: RecordId, body: WorkshopUpdate):
    return execute(response, actor, "maintenance", "update_workshop", item=item, body=body)


@router.get("/maintenances")
def maintenances(response: Response, actor: WorkshopReader, offset: Offset = 0, limit: Limit = 25):
    return execute(response, actor, "maintenance", "maintenances", offset=offset, limit=limit)


@router.get("/maintenances/{item}")
def maintenance(response: Response, actor: WorkshopReader, item: RecordId):
    return execute(response, actor, "maintenance", "maintenance", item=item)


@router.post("/maintenances")
def create_maintenance(response: Response, actor: Maintainer, body: MaintenanceInput):
    return execute(response, actor, "maintenance", "create_maintenance", body=body)


@router.patch("/maintenances/{item}")
def update_maintenance(response: Response, actor: Maintainer, item: RecordId, body: MaintenanceUpdate):
    return execute(response, actor, "maintenance", "update_maintenance", item=item, body=body)


@router.post("/maintenances/{item}/authorize-entry")
def authorize_entry(response: Response, actor: WorkshopManager, item: RecordId, body: Transition):
    return execute(response, actor, "maintenance", "authorize_entry", item=item, body=body)


@router.post("/maintenances/{item}/start")
def start(response: Response, actor: Maintainer, item: RecordId, body: MaintenanceStart):
    return execute(response, actor, "maintenance", "start", item=item, body=body)


@router.post("/maintenances/{item}/complete")
def complete(response: Response, actor: Maintainer, item: RecordId, body: MaintenanceComplete):
    return execute(response, actor, "maintenance", "complete", item=item, body=body)


@router.post("/maintenances/{item}/release")
def release(response: Response, actor: Maintainer, item: RecordId, body: Transition):
    return execute(response, actor, "maintenance", "release", item=item, body=body)


@router.get("/vehicles/{item}/maintenances")
def vehicle_history(response: Response, actor: WorkshopReader, item: RecordId, offset: Offset = 0, limit: Limit = 25):
    return execute(response, actor, "maintenance", "vehicle_history", item=item, offset=offset, limit=limit)


@router.get("/vehicles/{item}/fitness")
def fitness(response: Response, actor: FitnessReader, item: RecordId):
    return execute(response, actor, "maintenance", "fitness", item=item)


@router.get("/vehicles/{item}/oil-service")
def oil_service(response: Response, actor: WorkshopReader, item: RecordId):
    return execute(response, actor, "maintenance", "oil_service", item=item)


@router.get("/workshop-parts")
def parts(response: Response, actor: WorkshopReader, offset: Offset = 0, limit: Limit = 25):
    return execute(response, actor, "maintenance", "parts", offset=offset, limit=limit)


@router.post("/workshop-parts")
def create_part(response: Response, actor: StockOperator, body: PartInput):
    return execute(response, actor, "maintenance", "create_part", body=body)


@router.post("/workshop-parts/{item}/use")
def use_part(response: Response, actor: StockOperator, item: RecordId, body: PartUse):
    return execute(response, actor, "maintenance", "use_part", item=item, body=body)


@router.get("/incidents")
def incidents(response: Response, actor: IncidentReader, offset: Offset = 0, limit: Limit = 25):
    return execute(response, actor, "incident", "incidents", offset=offset, limit=limit)


@router.get("/incidents/{item}")
def incident(response: Response, actor: IncidentReader, item: RecordId):
    return execute(response, actor, "incident", "incident", item=item)


@router.post("/incidents")
def create_incident(response: Response, actor: Reporter, body: IncidentInput):
    return execute(response, actor, "incident", "create_incident", body=body)


@router.post("/incidents/fines")
def create_fine(response: Response, actor: FineRecorder, body: FineInput):
    return execute(response, actor, "incident", "create_fine", body=body)


@router.patch("/incidents/{item}")
def followup(response: Response, actor: Investigator, item: RecordId, body: IncidentFollowup):
    return execute(response, actor, "incident", "followup", item=item, body=body)


@router.post("/incidents/{item}/resolve")
def resolve(response: Response, actor: Investigator, item: RecordId, body: Transition):
    return execute(response, actor, "incident", "resolve", item=item, body=body)


@router.get("/incidents/{item}/charges")
def charges(response: Response, actor: ChargeReader, item: RecordId, offset: Offset = 0, limit: Limit = 25):
    return execute(response, actor, "incident", "charges", item=item, offset=offset, limit=limit)


@router.post("/incidents/{item}/charges")
def determine_charge(response: Response, actor: Investigator, item: RecordId, body: IncidentChargeInput):
    return execute(response, actor, "incident", "determine_charge", item=item, body=body)


@router.post("/incidents/{item}/charge-approval")
def approve_charge(response: Response, actor: Investigator, item: RecordId, body: IncidentChargeApproval):
    """RN023/RN024: el Administrador aprueba los importes y el cargo queda determinado con esa aprobación."""
    approved = execute(response, actor, "incident", "approve_charge", item=item, body=body)
    if not isinstance(approved, dict) or not approved.get("authorization_id"):
        raise HTTPException(503, {"code": "fuente_operativa_no_disponible"}, headers=NO_STORE)
    determination = IncidentChargeInput(
        key=uuid5(NAMESPACE_URL, f"autoruta:incident-charge:{body.key}"),
        revision=approved["autoruta_revision"], authorization_id=approved["authorization_id"],
    )
    return execute(response, actor, "incident", "determine_charge", item=item, body=determination)


@router.get("/incidents/{item}/evidence")
def evidence(response: Response, actor: EvidenceReader, item: RecordId, offset: Offset = 0, limit: Limit = 25):
    return execute(response, actor, "incident", "evidence", item=item, offset=offset, limit=limit)


@router.get("/vehicles/{item}/incidents")
def vehicle_incidents(response: Response, actor: IncidentReader, item: RecordId, offset: Offset = 0, limit: Limit = 25):
    return execute(response, actor, "incident", "vehicle_incidents", item=item, offset=offset, limit=limit)


@router.get("/rentals/{item}/incidents")
def rental_incidents(response: Response, actor: IncidentReader, item: RecordId, offset: Offset = 0, limit: Limit = 25):
    return execute(response, actor, "incident", "rental_incidents", item=item, offset=offset, limit=limit)

