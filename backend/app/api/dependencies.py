from collections.abc import Iterator
import logging

import httpx
from cryptography.fernet import Fernet
from fastapi import Cookie, Depends, HTTPException, Request
from postgrest.exceptions import APIError
from app.api.audit_dependencies import get_optional_audit

from app.core.config import get_settings
from app.core.database import get_supabase_client
from app.core.security import SESSION_COOKIE_NAME
from app.core.supabase_auth import (
    IdentityProviderUnavailableError,
    IdentityRateLimitedError,
    InvalidIdentityError,
    SupabaseAuth,
)
from app.models.user import UserProfile
from app.models.audit import AuditEvent
from app.repositories.user_repository import UserRepository
from app.repositories.access_repository import AccessRepository
from app.repositories.session_repository import SessionRepository
from app.repositories.account_provisioning_repository import AccountProvisioningRepository
from app.services.account_provisioning import AccountProvisioning
from app.services.access_control import AccessControl, AccessPolicy, TemporaryAccessBlock
from app.services.web_sessions import WebSessions
from app.services.auth_service import AuthService, ProfileAccessDeniedError
from app.services.authorization import allows, belongs_to_branch, owns_resource

logger = logging.getLogger(__name__)


AUTH_ERRORS = (
    InvalidIdentityError, ProfileAccessDeniedError, IdentityRateLimitedError, TemporaryAccessBlock,
    IdentityProviderUnavailableError, APIError, httpx.HTTPError,
)


def authentication_error(error: Exception) -> HTTPException:
    if isinstance(error, InvalidIdentityError):
        return HTTPException(401, "Credenciales o sesión inválidas.")
    if isinstance(error, (ProfileAccessDeniedError, TemporaryAccessBlock)):
        return HTTPException(403, "La cuenta no tiene un perfil operativo habilitado.")
    if isinstance(error, IdentityRateLimitedError):
        return HTTPException(429, "Demasiadas solicitudes. Intenta más tarde.")
    return HTTPException(503, "No se pudo comprobar la autenticación. Intenta más tarde.")


def require_web_origin(request: Request) -> None:
    if request.headers.get("origin") not in get_settings().frontend_origins:
        raise HTTPException(403, "Origen de la solicitud no autorizado.")


def require_account_writes() -> None:
    if not get_settings().account_writes_enabled:
        raise HTTPException(503, "Los cambios de cuentas aún no están habilitados.")


def get_account_provisioning(_: None = Depends(require_account_writes)) -> AccountProvisioning:
    return AccountProvisioning(AccountProvisioningRepository(get_supabase_client()))


def get_identity_provider() -> Iterator[SupabaseAuth]:
    settings = get_settings()
    with httpx.Client(timeout=5.0, follow_redirects=False) as client:
        yield SupabaseAuth(settings.supabase_url, settings.supabase_publishable_key, client)


def get_auth_service() -> Iterator[AuthService]:
    settings = get_settings()
    with httpx.Client(timeout=5.0, follow_redirects=False) as client:
        identity = SupabaseAuth(settings.supabase_url, settings.supabase_publishable_key, client)
        database = get_supabase_client()
        access = (
            AccessControl(AccessRepository(database), AccessPolicy(*settings.access_limits()))
            if settings.access_policy_enabled else None
        )
        sessions = (
            WebSessions(SessionRepository(database), identity, Fernet(settings.session_key), *settings.session_limits())
            if settings.sessions_enabled else None
        )
        yield AuthService(UserRepository(database), identity, access=access, sessions=sessions)


def require_session_token(
    session_token: str | None = Cookie(default=None, alias=SESSION_COOKIE_NAME),
) -> str:
    if not session_token:
        raise HTTPException(401, "Inicia sesión para continuar.")
    return session_token


def get_authenticated_profile(
    session_token: str = Depends(require_session_token),
    auth_service: AuthService = Depends(get_auth_service),
) -> UserProfile:
    try:
        return auth_service.get_profile(session_token)
    except AUTH_ERRORS as error:
        raise authentication_error(error) from error


def require_employee(profile: UserProfile = Depends(get_authenticated_profile)) -> UserProfile:
    if profile.tipo_perfil != "empleado":
        raise HTTPException(403, "Esta operación requiere un perfil de empleado.")
    return profile


def require_customer(profile: UserProfile = Depends(get_authenticated_profile)) -> UserProfile:
    if profile.tipo_perfil != "cliente":
        raise HTTPException(403, "Esta operación requiere un perfil de cliente.")
    return profile


def require_permission(module: str, action: str):
    def authorize(
        request: Request, profile: UserProfile = Depends(get_authenticated_profile),
        audit=Depends(get_optional_audit),
    ) -> UserProfile:
        if not allows(profile, module, action):
            if audit:
                audit.record(AuditEvent(module, action, "denied", profile.tipo_perfil, profile.id_perfil))
            logger.info("Operation denied", extra={
                "profile_id": profile.id_perfil, "profile_kind": profile.tipo_perfil,
                "module": module, "action": action,
            })
            raise HTTPException(403, "No tienes permiso para esta operación.")
        if request.method not in {"GET", "HEAD", "OPTIONS"}:
            require_web_origin(request)
        return profile

    return authorize


def require_owner(profile: UserProfile, kind: str, owner_id: int) -> None:
    if not owns_resource(profile, kind, owner_id):
        raise HTTPException(404, "Recurso no encontrado.")


def require_branch(profile: UserProfile, branch_id: int) -> None:
    if not belongs_to_branch(profile, branch_id):
        raise HTTPException(404, "Recurso no encontrado.")


def get_admin_user_id(
    request: Request,
    profile: UserProfile = Depends(get_authenticated_profile),
) -> int:
    if not allows(profile, "fleet", "legacy_admin"):
        raise HTTPException(403, "Esta operación requiere permisos de administración.")
    if request.method not in {"GET", "HEAD", "OPTIONS"}:
        require_web_origin(request)
    return profile.id_perfil
