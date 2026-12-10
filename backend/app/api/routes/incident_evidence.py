from typing import Annotated
from uuid import UUID

import httpx
from fastapi import APIRouter, Depends, File, Form, HTTPException, Response, UploadFile
from postgrest.exceptions import APIError
from storage3.exceptions import StorageException

from app.api.dependencies import require_permission
from app.api.routes.finance import NO_STORE, RecordId
from app.core.config import get_settings
from app.core.database import get_supabase_client
from app.core.image_upload import ImageDecoderUnavailable, MAX_IMAGE_BYTES
from app.models.user import UserProfile
from app.services.delivery_service import DeliveryUnavailable
from app.services.incident_evidence import IncidentEvidenceService
from app.services.operation_evidence import InvalidEvidenceFile

router = APIRouter(tags=["Evidencias de incidentes"])
Writer = Annotated[UserProfile, Depends(require_permission("incidents", "report"))]
Reader = Annotated[UserProfile, Depends(require_permission("incidents", "read_evidence"))]


def api_error(error: APIError) -> HTTPException:
    status = {"AM404": 404, "AM409": 409, "AM410": 409, "AM422": 422}.get(error.code, 503)
    return HTTPException(status, {"code": "evidencia_no_verificable"}, headers=NO_STORE)


@router.post("/incidents/{incident}/evidence", status_code=201)
def upload(incident: RecordId, actor: Writer, response: Response, file: Annotated[UploadFile, File()],
           evidence_id: Annotated[UUID, Form()]):
    response.headers.update(NO_STORE)
    settings = get_settings()
    if not (settings.incident_evidence_enabled and settings.incident_writes_enabled and settings.audit_enabled):
        raise HTTPException(503, "Evidencia no habilitada.", headers=NO_STORE)
    content = file.file.read(MAX_IMAGE_BYTES + 1)
    if len(content) > MAX_IMAGE_BYTES:
        raise HTTPException(413, "Evidencia demasiado grande.", headers=NO_STORE)
    try:
        service = IncidentEvidenceService(get_supabase_client(), settings.handover_evidence_bucket)
        return {"id": service.upload(actor, incident, evidence_id, file.content_type or "", content)}
    except InvalidEvidenceFile as error:
        raise HTTPException(415, "Evidencia inválida.", headers=NO_STORE) from error
    except APIError as error:
        raise api_error(error) from error
    except (httpx.HTTPError, StorageException, ImageDecoderUnavailable, DeliveryUnavailable) as error:
        raise HTTPException(503, "Evidencia no verificable.", headers=NO_STORE) from error


@router.get("/incidents/{incident}/evidence/{evidence_id}/access")
def access(incident: RecordId, evidence_id: UUID, actor: Reader, response: Response):
    response.headers.update(NO_STORE)
    settings = get_settings()
    if not settings.incident_evidence_enabled:
        raise HTTPException(503, "Evidencia no habilitada.", headers=NO_STORE)
    try:
        return IncidentEvidenceService(get_supabase_client(), settings.handover_evidence_bucket).access(actor, incident, evidence_id)
    except APIError as error:
        raise api_error(error) from error
    except (httpx.HTTPError, StorageException, DeliveryUnavailable, ValueError) as error:
        raise HTTPException(503, "Evidencia no verificable.", headers=NO_STORE) from error
