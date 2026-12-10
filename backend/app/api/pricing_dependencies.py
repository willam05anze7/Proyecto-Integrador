from contextlib import contextmanager
from typing import Annotated
from uuid import UUID

import httpx
from fastapi import Depends, HTTPException, Path
from postgrest.exceptions import APIError

from app.core.config import get_settings
from app.core.database import get_supabase_client
from app.models.pricing import PricingConflictError, PricingNotFoundError, PricingRuleError
from app.repositories.pricing_repository import PricingRepository
from app.services.pricing_service import PricingService

Identifier = Annotated[int, Path(gt=0, le=2147483647)]
UuidIdentifier = Annotated[UUID, Path()]


def get_pricing_service() -> PricingService:
    return PricingService(PricingRepository(get_supabase_client()))


def require_pricing_writes() -> None:
    settings = get_settings()
    if not settings.pricing_writes_enabled or not settings.audit_enabled:
        raise HTTPException(503, "Las escrituras de tarifas requieren la migración y bitácora habilitadas.")


@contextmanager
def pricing_errors():
    try:
        yield
    except PricingNotFoundError as error:
        raise HTTPException(404, "No se encontró el recurso de tarifas solicitado.") from error
    except PricingConflictError as error:
        raise HTTPException(409, str(error)) from error
    except PricingRuleError as error:
        raise HTTPException(422, str(error)) from error
    except APIError as error:
        if error.code == "AR404":
            raise HTTPException(404, "No se encontró el recurso de tarifas solicitado.") from error
        if error.code == "AR403":
            raise HTTPException(403, "No tienes permiso para esta operación.") from error
        if error.code in {"AR409", "23P01"}:
            raise HTTPException(409, "La configuración se cruza con otra vigente.") from error
        if error.code == "23505":
            raise HTTPException(409, "Ya existe un registro con esos datos.") from error
        if error.code in {"AR422", "23503", "23514"}:
            raise HTTPException(422, "Revisa los datos de tarifas enviados.") from error
        raise HTTPException(503, "No se pudo confirmar la operación de tarifas.") from error
    except httpx.HTTPError as error:
        raise HTTPException(503, "No se pudo conectar con el servicio de tarifas.") from error


Service = Annotated[PricingService, Depends(get_pricing_service)]
