from typing import Annotated
from uuid import UUID

import httpx
from fastapi import APIRouter, Depends, Header, HTTPException, Query, Response
from postgrest.exceptions import APIError
from pydantic import ValidationError

from app.api.dependencies import require_permission
from app.core.config import get_settings
from app.core.database import get_supabase_client
from app.core.firebase_identity import verify_firebase_subject
from app.models.user import UserProfile
from app.repositories.notification_report_repository import NotificationReportRepository
from app.schemas.notification_reports import DeviceInput, InboxFilters, Notice, ReportFilters, ReportResult, ReportType
from app.services.notification_report_service import NotificationService, ReportService
from app.services.report_pdf import export_pdf

router = APIRouter(tags=["Notificaciones y reportes"])
Reader = Annotated[UserProfile, Depends(require_permission("notifications", "read"))]
Writer = Annotated[UserProfile, Depends(require_permission("notifications", "mark"))]
Owner = Annotated[UserProfile, Depends(require_permission("reports", "read"))]
NO_STORE = {"Cache-Control": "no-store"}


def backend_error(error: Exception) -> HTTPException:
    code = error.code if isinstance(error, APIError) else None
    status = {"AN404": 404, "AN403": 403, "AN409": 409, "AN422": 422}.get(code, 503)
    return HTTPException(status, {"code": "fuente_operativa_no_disponible" if status == 503 else code}, headers=NO_STORE)


def notice_operation(actor: UserProfile, action: str, **data: object) -> object:
    cfg = get_settings()
    if action in {"read", "read_all"} and not getattr(cfg, "notification_writes_enabled", False):
        raise HTTPException(503, {"code": "notificaciones_escritura_deshabilitada"}, headers=NO_STORE)
    try:
        return NotificationService(NotificationReportRepository(get_supabase_client())).inbox(actor, action, **data)
    except (APIError, httpx.HTTPError, ValidationError) as error:
        raise backend_error(error) from error


@router.get("/notifications", response_model=list[Notice])
def notifications(actor: Reader, filters: Annotated[InboxFilters, Query()], response: Response):
    response.headers.update(NO_STORE)
    return notice_operation(actor, "list", **filters.model_dump())


@router.get("/notifications/unread-count")
def unread_count(actor: Reader, response: Response):
    response.headers.update(NO_STORE)
    return notice_operation(actor, "count")


@router.post("/notifications/read-all")
def read_all(actor: Writer, response: Response):
    response.headers.update(NO_STORE)
    return notice_operation(actor, "read_all")


@router.get("/notifications/{notice_id}", response_model=Notice)
def notification(notice_id: UUID, actor: Reader, response: Response):
    response.headers.update(NO_STORE)
    return notice_operation(actor, "get", id=str(notice_id))


@router.post("/notifications/{notice_id}/read")
def mark_read(notice_id: UUID, actor: Writer, response: Response):
    response.headers.update(NO_STORE)
    return notice_operation(actor, "read", id=str(notice_id))


@router.get("/reports/{kind}", response_model=ReportResult)
def reports(kind: ReportType, actor: Owner, filters: Annotated[ReportFilters, Query()], response: Response):
    response.headers.update(NO_STORE)
    try:
        return ReportService(NotificationReportRepository(get_supabase_client())).report(actor, kind, filters)
    except (APIError, httpx.HTTPError, ValidationError) as error:
        raise backend_error(error) from error


@router.get("/reports/{kind}/export")
def download_pdf(kind: ReportType, actor: Owner, filters: Annotated[ReportFilters, Query()], response: Response):
    result = reports(kind, actor, filters, response)
    return Response(export_pdf(kind, result), media_type="application/pdf", headers={
        **NO_STORE, "Content-Disposition": f'attachment; filename="autoruta-{kind}.pdf"',
    })

def mobile_device(authorization: str | None, action: str, installation: UUID, token: str | None = None):
    cfg = get_settings()
    if not getattr(cfg, "notification_writes_enabled", False):
        raise HTTPException(503, {"code": "notificaciones_escritura_deshabilitada"}, headers=NO_STORE)
    subject = verify_firebase_subject(authorization, cfg.firebase_project)
    try:
        return NotificationReportRepository(get_supabase_client()).call(
            "autoruta_notice_mobile", p_project=cfg.firebase_project, p_subject=subject, p_action=action,
            p_installation=str(installation), p_token=token,
        )
    except (APIError, httpx.HTTPError) as error:
        raise backend_error(error) from error


@router.post("/notifications/devices")
def register_device(body: DeviceInput, response: Response, authorization: Annotated[str | None, Header()] = None):
    response.headers.update(NO_STORE)
    return mobile_device(authorization, "register", body.installation_id, body.token.get_secret_value())


@router.delete("/notifications/devices/{installation_id}")
def deactivate_device(installation_id: UUID, response: Response, authorization: Annotated[str | None, Header()] = None):
    response.headers.update(NO_STORE)
    return mobile_device(authorization, "deactivate", installation_id)
