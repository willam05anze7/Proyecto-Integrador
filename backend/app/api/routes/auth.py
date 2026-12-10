from time import time

from fastapi import APIRouter, Cookie, Depends, HTTPException, Response
from app.api.account_errors import ACCOUNT_ERRORS, account_error
from app.api.audit_dependencies import get_optional_audit

from app.api.dependencies import (
    AUTH_ERRORS,
    authentication_error,
    get_auth_service,
    get_account_provisioning,
    get_authenticated_profile,
    get_identity_provider,
    require_account_writes,
    require_session_token,
    require_web_origin,
)
from app.core.config import get_settings
from app.core.security import SESSION_COOKIE_NAME
from app.core.supabase_auth import InvalidIdentityError, SupabaseAuth
from app.models.user import UserProfile
from app.models.audit import AuditEvent
from app.schemas.auth import (
    AcceptInvitationRequest, LoginRequest, LoginResponse, LogoutResponse, MessageResponse,
    RegisterCustomerRequest,
)
from app.schemas.user import UserProfileResponse
from app.services.auth_service import AuthService, InvitationPasswordError, ProfileAccessDeniedError
from app.services.access_control import TemporaryAccessBlock
from app.services.account_provisioning import AccountProvisioning
from app.services.audit_service import AuditService

router = APIRouter(prefix="/auth", tags=["Autenticación"])


@router.post("/login", response_model=LoginResponse, dependencies=[Depends(require_web_origin)])
def login(
    credentials: LoginRequest,
    response: Response,
    auth_service: AuthService = Depends(get_auth_service),
    audit: AuditService | None = Depends(get_optional_audit),
) -> LoginResponse:
    try:
        session = auth_service.login(credentials.email, credentials.password.get_secret_value())
        remaining = session.expires_at - int(time())
        if remaining <= 0:
            raise InvalidIdentityError()
    except (ProfileAccessDeniedError, TemporaryAccessBlock) as error:
        if audit:
            audit.record(AuditEvent("auth", "login", "denied"))
        raise authentication_error(InvalidIdentityError()) from error
    except AUTH_ERRORS as error:
        if audit:
            audit.record(AuditEvent("auth", "login", "denied" if isinstance(error, InvalidIdentityError) else "failed"))
        raise authentication_error(error) from error

    if audit:
        audit.record(AuditEvent("auth", "login", "success", session.profile.tipo_perfil, session.profile.id_perfil))
    response.headers["Cache-Control"] = "no-store"
    response.set_cookie(
        SESSION_COOKIE_NAME,
        session.token,
        max_age=remaining,
        httponly=True,
        secure=get_settings().is_production,
        samesite="lax",
        path="/",
    )
    return LoginResponse(user=UserProfileResponse.model_validate(session.profile))


@router.post("/register", response_model=MessageResponse, status_code=201, dependencies=[Depends(require_web_origin)])
def register(
    registration: RegisterCustomerRequest,
    response: Response,
    provisioning: AccountProvisioning = Depends(get_account_provisioning),
    identity: SupabaseAuth = Depends(get_identity_provider),
) -> MessageResponse:
    try:
        provisioning.create(
            "customer", registration.email,
            registration.model_dump(mode="json", exclude={"password"}),
            lambda ticket: identity.sign_up(registration.email, registration.password.get_secret_value(), ticket),
        )
    except ACCOUNT_ERRORS as error:
        public_error = account_error(error)
        if public_error.status_code != 409:
            raise public_error from error
    response.headers["Cache-Control"] = "no-store"
    return MessageResponse(message="Si la solicitud puede completarse, recibirás un correo de confirmación.")


@router.post(
    "/accept-invitation", response_model=MessageResponse,
    dependencies=[Depends(require_web_origin), Depends(require_account_writes)],
)
def accept_invitation(
    data: AcceptInvitationRequest,
    response: Response,
    auth_service: AuthService = Depends(get_auth_service),
) -> MessageResponse:
    try:
        auth_service.accept_invitation(data.token_hash.get_secret_value(), data.password.get_secret_value())
    except InvitationPasswordError as error:
        raise HTTPException(422, "Supabase rechazó la contraseña. Solicita ayuda al administrador para completar la activación.") from error
    except AUTH_ERRORS as error:
        if isinstance(error, InvalidIdentityError):
            raise HTTPException(401, "La invitación es inválida o ya fue utilizada.") from error
        raise authentication_error(error) from error
    response.headers["Cache-Control"] = "no-store"
    return MessageResponse(message="Contraseña guardada. Ya puedes iniciar sesión.")


@router.get("/me", response_model=UserProfileResponse)
def current_user(
    response: Response,
    profile: UserProfile = Depends(get_authenticated_profile),
) -> UserProfileResponse:
    response.headers["Cache-Control"] = "no-store"
    return UserProfileResponse.model_validate(profile)


@router.post("/activity", status_code=204, dependencies=[Depends(require_web_origin)])
def activity(
    token: str = Depends(require_session_token),
    auth_service: AuthService = Depends(get_auth_service),
) -> Response:
    try:
        auth_service.record_activity(token)
    except AUTH_ERRORS as error:
        raise authentication_error(error) from error
    return Response(status_code=204, headers={"Cache-Control": "no-store"})


@router.post("/logout", response_model=LogoutResponse, dependencies=[Depends(require_web_origin)])
def logout(
    response: Response,
    session_token: str | None = Cookie(default=None, alias=SESSION_COOKIE_NAME),
    auth_service: AuthService = Depends(get_auth_service),
    audit: AuditService | None = Depends(get_optional_audit),
) -> LogoutResponse:
    provider_confirmed = False
    actor = None
    if session_token:
        if audit:
            try:
                actor = auth_service.get_profile(session_token)
            except AUTH_ERRORS:
                pass
        try:
            auth_service.logout(session_token)
            provider_confirmed = True
        except AUTH_ERRORS:
            provider_confirmed = False
        if audit:
            audit.record(AuditEvent(
                "auth", "logout", "success" if provider_confirmed else "failed",
                actor.tipo_perfil if actor else None, actor.id_perfil if actor else None,
            ))
    response.headers["Cache-Control"] = "no-store"
    response.delete_cookie(
        SESSION_COOKIE_NAME,
        httponly=True,
        secure=get_settings().is_production,
        samesite="lax",
        path="/",
    )
    return LogoutResponse(message="Sesión cerrada en el navegador.", proveedor_confirmado=provider_confirmed)
