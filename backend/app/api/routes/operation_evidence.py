from typing import Annotated
from uuid import UUID

from fastapi import APIRouter, Depends, File, Form, HTTPException, Response, UploadFile

from app.api.dependencies import require_permission
from app.api.routes.deliveries import delivery_errors, require_handover_evidence, require_handover_writes
from app.core.config import get_settings
from app.core.database import get_supabase_client
from app.core.image_upload import MAX_IMAGE_BYTES
from app.models.user import UserProfile
from app.services.delivery_service import DeliveryService
from app.services.operation_evidence import EvidenceKind, InvalidEvidenceFile, OperationEvidence, Phase

router = APIRouter(prefix="/operation-evidence", tags=["Evidencias privadas"])
Writer = Annotated[UserProfile, Depends(require_permission("operation_evidence", "write"))]
Reader = Annotated[UserProfile, Depends(require_permission("operation_evidence", "read"))]


def evidence_service() -> OperationEvidence:
    return OperationEvidence(get_supabase_client(), get_settings().handover_evidence_bucket)


@router.post("", status_code=201)
def upload(
    actor: Writer, response: Response, file: Annotated[UploadFile, File()],
    preparation_id: Annotated[UUID, Form()], evidence_id: Annotated[UUID, Form()],
    phase: Annotated[Phase, Form()], kind: Annotated[EvidenceKind, Form()],
    fingerprint: Annotated[str, Form(pattern=r"^[a-f0-9]{64}$")],
):
    require_handover_writes()
    require_handover_evidence()
    with delivery_errors(response, "evidencia_no_verificable"):
        data = file.file.read(MAX_IMAGE_BYTES + 1)
        if len(data) > MAX_IMAGE_BYTES:
            raise HTTPException(413, "La evidencia supera el límite permitido.")
        try:
            evidence = evidence_service().upload(
                actor.id_perfil, DeliveryService.branch(actor), preparation_id, evidence_id,
                phase, kind, fingerprint, file.content_type or "", data,
            )
        except InvalidEvidenceFile as error:
            raise HTTPException(415, "El archivo de evidencia no es válido.") from error
        return {"id": evidence}


@router.get("/{evidence_id}/access")
def access(evidence_id: UUID, actor: Reader, response: Response):
    require_handover_evidence()
    with delivery_errors(response, "evidencia_no_verificable"):
        return evidence_service().access(actor.id_perfil, DeliveryService.branch(actor), evidence_id)
