from contextlib import contextmanager
from typing import Annotated

import httpx
from fastapi import HTTPException, Path
from postgrest.exceptions import APIError

from app.core.config import get_settings
from app.core.database import get_supabase_client
from app.models.configuration import ConfigurationNotFound
from app.repositories.branch_repository import BranchRepository
from app.repositories.category_repository import CategoryRepository
from app.services.branch_service import BranchService
from app.services.category_service import CategoryService

Identifier = Annotated[int, Path(gt=0, le=2147483647)]


def require_configuration_writes() -> None:
    settings = get_settings()
    if not settings.configuration_writes_enabled or not settings.audit_enabled:
        raise HTTPException(503, "Las escrituras de configuración requieren la bitácora y la migración habilitadas.")


def get_branch_service() -> BranchService:
    return BranchService(BranchRepository(get_supabase_client()))


def get_category_service() -> CategoryService:
    return CategoryService(CategoryRepository(get_supabase_client()))


@contextmanager
def configuration_errors():
    try:
        yield
    except ConfigurationNotFound as error:
        raise HTTPException(404, "No se encontró el registro solicitado.") from error
    except APIError as error:
        if error.code == "AR404":
            raise HTTPException(404, "No se encontró el registro solicitado.") from error
        if error.code == "AR403":
            raise HTTPException(403, "No tienes permiso para esta operación.") from error
        if error.code == "23505":
            raise HTTPException(409, "Ya existe un registro con esos datos.") from error
        if error.code == "AR409":
            raise HTTPException(409, "Los horarios cambiaron. Vuelve a consultar la sucursal.") from error
        if error.code == "AR422":
            raise HTTPException(422, "Revisa los datos de configuración.") from error
        raise HTTPException(503, "No se pudo confirmar la operación de configuración.") from error
    except httpx.HTTPError as error:
        raise HTTPException(503, "No se pudo conectar con el servicio de configuración.") from error
