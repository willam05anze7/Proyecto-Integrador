from typing import Annotated

import httpx
from fastapi import APIRouter, Depends, HTTPException, Query, Response
from postgrest.exceptions import APIError

from app.api.audit_dependencies import get_optional_audit
from app.api.dependencies import require_permission
from app.schemas.audit import AuditEventResponse, AuditFilters
from app.services.audit_service import AuditService

router = APIRouter(tags=["Auditoría"])


@router.get("/audit-events", response_model=list[AuditEventResponse], dependencies=[
    Depends(require_permission("audit", "read")),
])
def list_events(
    filters: Annotated[AuditFilters, Query()],
    response: Response,
    audit: AuditService | None = Depends(get_optional_audit),
):
    if filters.since and filters.until and filters.since >= filters.until:
        raise HTTPException(422, "La fecha inicial debe ser anterior a la fecha final.")
    if audit is None:
        raise HTTPException(503, "La bitácora aún no tiene persistencia habilitada.")
    try:
        events = audit.list(filters)
    except (APIError, httpx.HTTPError) as error:
        raise HTTPException(503, "No se pudo consultar la bitácora.") from error
    response.headers["Cache-Control"] = "no-store"
    return events
