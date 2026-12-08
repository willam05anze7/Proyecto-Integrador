import httpx
from fastapi import HTTPException
from postgrest.exceptions import APIError

from app.core.supabase_auth import (
    IdentityConflictError, IdentityProviderUnavailableError, IdentityRateLimitedError,
    InvalidIdentityError,
)
from app.services.account_provisioning import AccountConflictError


ACCOUNT_ERRORS = (
    APIError, httpx.HTTPError, AccountConflictError, IdentityConflictError,
    IdentityProviderUnavailableError, IdentityRateLimitedError, InvalidIdentityError,
)


def account_error(error: Exception) -> HTTPException:
    code = getattr(error, "code", None)
    if code == "AR403":
        return HTTPException(403, "No tienes permiso para esta operación.")
    if code == "AR404":
        return HTTPException(404, "Empleado no encontrado.")
    if code == "AR412":
        return HTTPException(409, "Debe quedar al menos un administrador activo y recuperable.")
    if code == "AR413":
        return HTTPException(409, "El empleado necesita una identidad vinculada para activarse.")
    if code in {"AR409", "23505"} or isinstance(error, (AccountConflictError, IdentityConflictError)):
        return HTTPException(409, "Ya existe un registro con los datos ingresados.")
    if code in {"23503", "AR422"} or isinstance(error, InvalidIdentityError):
        return HTTPException(422, "Revisa los datos ingresados y las opciones seleccionadas.")
    if isinstance(error, IdentityRateLimitedError):
        return HTTPException(429, "Demasiadas solicitudes. Intenta más tarde.")
    return HTTPException(503, "La operación no se pudo confirmar. Intenta más tarde.")
