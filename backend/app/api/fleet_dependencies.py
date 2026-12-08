from contextlib import contextmanager
from typing import Annotated

import httpx
from fastapi import Depends, HTTPException, Query
from postgrest.exceptions import APIError
from pydantic import BaseModel, Field
from storage3.exceptions import StorageException

from app.api.dependencies import require_permission
from app.core.config import get_settings
from app.core.database import get_supabase_client
from app.models.user import UserProfile
from app.repositories.vehicle_repository import VehicleRepository
from app.services.vehicle_service import InvalidVehicleChange, VehicleNotFoundError, VehicleService

read = require_permission("fleet", "read")
manage = require_permission("fleet", "manage")
history_access = require_permission("fleet", "history")
documents_access = require_permission("fleet", "documents")
transfer_access = require_permission("fleet", "transfer")
Reader = Annotated[UserProfile, Depends(read)]
Manager = Annotated[UserProfile, Depends(manage)]
HistoryReader = Annotated[UserProfile, Depends(history_access)]
DocumentManager = Annotated[UserProfile, Depends(documents_access)]
TransferManager = Annotated[UserProfile, Depends(transfer_access)]


def get_vehicle_service() -> VehicleService:
    return VehicleService(VehicleRepository(get_supabase_client()))


Service = Annotated[VehicleService, Depends(get_vehicle_service)]


class Page(BaseModel):
    offset: int = Field(default=0, ge=0, le=2147483547)
    limit: int = Field(default=50, ge=1, le=100)


class Filters(Page):
    q: str | None = Field(default=None, pattern=r"^[A-Za-z0-9-]{1,20}$")
    id_modelo: int | None = Field(default=None, gt=0)
    id_categoria: int | None = Field(default=None, gt=0)
    id_sucursal: int | None = Field(default=None, gt=0)
    tipo_combustible: str | None = Field(default=None, max_length=40)
    min_price: float | None = Field(default=None, ge=0, allow_inf_nan=False)
    max_price: float | None = Field(default=None, ge=0, allow_inf_nan=False)


class InternalFilters(Filters):
    estado: str | None = Field(default=None, max_length=40)


Paging = Annotated[Page, Query()]


def require_fleet_writes() -> None:
    settings = get_settings()
    if not settings.fleet_writes_enabled or not settings.audit_enabled:
        raise HTTPException(503, "Las escrituras de flota requieren la migración y auditoría habilitadas.")


def require_transfer_writes() -> None:
    require_fleet_writes()
    if not get_settings().transfer_writes_enabled:
        raise HTTPException(503, "Los traslados requieren verificar los controles operativos.")


def require_documents() -> None:
    if not get_settings().fleet_documents_enabled:
        raise HTTPException(503, "La persistencia de documentos y rastreadores está pendiente.")


def require_image_uploads() -> None:
    if not get_settings().vehicle_images_enabled:
        raise HTTPException(503, "La subida de fotos está pendiente de verificar Storage.")


WRITES = [Depends(manage), Depends(require_fleet_writes)]
IMAGE_WRITES = [*WRITES, Depends(require_image_uploads)]
TRANSFERS = [Depends(transfer_access), Depends(require_transfer_writes)]
DOCUMENTS = [Depends(documents_access), Depends(require_documents)]
DOCUMENT_WRITES = [Depends(documents_access), Depends(require_fleet_writes), Depends(require_documents)]


@contextmanager
def fleet_errors():
    try:
        yield
    except VehicleNotFoundError as error:
        raise HTTPException(404, "No se encontró el registro solicitado.") from error
    except InvalidVehicleChange as error:
        raise HTTPException(422, "La placa, la sucursal, la imagen y el estado tienen operaciones específicas.") from error
    except APIError as error:
        responses = {
            "AR403": (403, "No tienes permiso para esta operación."),
            "AR404": (404, "No se encontró el registro solicitado."),
            "AR410": (503, "Los traslados requieren verificar los controles operativos."),
            "AR409": (409, "El estado o la ubicación no permiten esta operación."),
            "AR422": (422, "Los datos de la operación no son válidos."),
            "23503": (422, "El modelo, la sucursal o la categoría no existen."),
            "23505": (409, "Ya existe un registro equivalente."),
        }
        code, detail = responses.get(error.code, (503, "No se pudo confirmar la operación de flota."))
        raise HTTPException(code, detail) from error
    except (httpx.HTTPError, StorageException) as error:
        raise HTTPException(503, "No se pudo confirmar la operación de flota.") from error
