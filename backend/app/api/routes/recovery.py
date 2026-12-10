import logging

from fastapi import APIRouter, BackgroundTasks, Depends, HTTPException, Response

from app.api.audit_dependencies import get_optional_audit
from app.api.dependencies import AUTH_ERRORS, authentication_error, get_identity_provider, require_web_origin
from app.core.config import get_settings
from app.core.database import get_supabase_client
from app.core.supabase_auth import InvalidIdentityError, SupabaseAuth
from app.schemas.auth import MessageResponse, RecoverPasswordRequest, ResetPasswordRequest
from app.models.audit import AuditEvent
from app.repositories.session_repository import SessionRepository
from app.services.audit_service import AuditService
from app.services.password_recovery import PasswordRecovery, RecoveryPasswordRejected

logger = logging.getLogger(__name__)


def require_recovery_enabled() -> None:
    if not get_settings().recovery_enabled:
        raise HTTPException(503, "La recuperación de contraseña aún no está habilitada.")


router = APIRouter(prefix="/auth", tags=["Autenticación"], dependencies=[
    Depends(require_web_origin), Depends(require_recovery_enabled),
])


def deliver_recovery(email: str, identity: SupabaseAuth, audit: AuditService | None) -> None:
    try:
        PasswordRecovery(identity).request(email)
    except AUTH_ERRORS:
        # A provider/SMTP failure can be specific to an existing address.
        logger.warning("Password recovery delivery could not be confirmed")
        if audit:
            audit.record(AuditEvent("auth", "recover", "failed"))
    else:
        if audit:
            audit.record(AuditEvent("auth", "recover", "submitted"))


@router.post("/recover", response_model=MessageResponse, status_code=202)
def recover(
    data: RecoverPasswordRequest, response: Response, background: BackgroundTasks,
    identity: SupabaseAuth = Depends(get_identity_provider),
    audit: AuditService | None = Depends(get_optional_audit),
):
    background.add_task(deliver_recovery, data.email, identity, audit)
    response.headers["Cache-Control"] = "no-store"
    return MessageResponse(message="Si el correo tiene una cuenta, recibirá las instrucciones.")


@router.post("/reset-password", response_model=MessageResponse)
def reset(
    data: ResetPasswordRequest, response: Response,
    identity: SupabaseAuth = Depends(get_identity_provider),
    audit: AuditService | None = Depends(get_optional_audit),
):
    settings = get_settings()
    sessions = SessionRepository(get_supabase_client()) if settings.sessions_enabled else None
    try:
        subject = PasswordRecovery(identity, sessions).reset(
            data.token_hash.get_secret_value(), data.password.get_secret_value(), identify=audit is not None,
        )
    except InvalidIdentityError as error:
        raise HTTPException(401, "El enlace es inválido, venció o ya se utilizó.") from error
    except RecoveryPasswordRejected as error:
        raise HTTPException(422, "La contraseña fue rechazada. Solicita un enlace nuevo e inténtalo otra vez.") from error
    except AUTH_ERRORS as error:
        raise authentication_error(error) from error
    if audit:
        audit.record(AuditEvent("auth", "reset_password", "success"), subject)
    response.headers["Cache-Control"] = "no-store"
    return MessageResponse(message="Contraseña actualizada. Ya puedes iniciar sesión.")
