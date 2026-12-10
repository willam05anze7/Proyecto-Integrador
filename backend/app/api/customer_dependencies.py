from contextlib import contextmanager
from typing import Annotated

import httpx
from fastapi import Depends, HTTPException, Path
from postgrest.exceptions import APIError

from app.api.dependencies import get_authenticated_profile, require_permission
from app.core.database import get_supabase_client
from app.models.customer import CustomerNotFoundError, CustomerValidationError
from app.models.user import UserProfile
from app.repositories.customer_repository import CustomerRepository
from app.services.customer_service import CustomerService

CustomerId = Annotated[int, Path(gt=0, le=2147483647)]

read_customers   = require_permission("customers", "read")
manage_customers = require_permission("customers", "manage")
status_customers = require_permission("customers", "status")

Reader  = Annotated[UserProfile, Depends(read_customers)]
Manager = Annotated[UserProfile, Depends(manage_customers)]
Admin   = Annotated[UserProfile, Depends(status_customers)]


def get_customer_service() -> CustomerService:
    return CustomerService(CustomerRepository(get_supabase_client()))


Service = Annotated[CustomerService, Depends(get_customer_service)]


@contextmanager
def customer_errors():
    try:
        yield
    except CustomerNotFoundError as error:
        raise HTTPException(404, "Cliente no encontrado.") from error
    except CustomerValidationError as error:
        raise HTTPException(422, error.message) from error
    except APIError as error:
        responses = {
            "AR403": (403, "No tienes permiso para esta operación."),
            "AR404": (404, "Cliente no encontrado."),
            "AR409": (409, "La clasificación empresarial requiere un cliente activo sin historial de alquiler pendiente de conciliación."),
            "AR422": (422, "Los datos enviados no son válidos."),
            "23505": (409, "Ya existe un cliente con ese documento o correo."),
        }
        code, detail = responses.get(error.code, (503, "No se pudo confirmar la operación."))
        raise HTTPException(code, detail) from error
    except httpx.HTTPError as error:
        raise HTTPException(503, "No se pudo conectar con el servicio.") from error
