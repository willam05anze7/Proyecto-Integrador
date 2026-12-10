from datetime import date
from typing import Annotated

from fastapi import APIRouter, Depends, HTTPException, Query, Response

from app.api.customer_dependencies import (
    Admin, CustomerId, Manager, Reader, Service, customer_errors,
)
from app.api.dependencies import get_authenticated_profile, require_account_writes, require_web_origin
from app.core.config import get_settings
from app.models.customer import CustomerNotFoundError
from app.models.user import UserProfile
from app.schemas.customer import (
    CompanyRegistration,
    CustomerEditRequest,
    CustomerHistoryResponse,
    CustomerLicenseRequest,
    CustomerResponse,
    CustomerSelfEditRequest,
    CustomerStatusRequest,
    CustomerSummary,
    EligibilityResult,
)
from app.services.customer_service import CustomerService
from app.api.customer_dependencies import get_customer_service

router = APIRouter(prefix="/customers", tags=["Clientes"])


def require_customer_writes() -> None:
    require_account_writes()
    if not get_settings().audit_enabled:
        raise HTTPException(503, "La bitácora de clientes no está disponible.")


# ---------------------------------------------------------------------------
# Listado y búsqueda (empleados autorizados)
# ---------------------------------------------------------------------------

@router.get("", response_model=list[CustomerSummary])
def list_customers(
    _: Reader,
    service: Service,
    q: str = Query("", max_length=100, pattern=r"^[\w @.+-]*$"),
    estado: str | None = Query(default=None, max_length=20),
    offset: int = Query(0, ge=0, le=2147483547),
    limit: int = Query(50, ge=1, le=100),
):
    with customer_errors():
        return service.list_customers(q.strip(), estado or None, offset, limit)


# ---------------------------------------------------------------------------
# Perfil propio del cliente autenticado
# ---------------------------------------------------------------------------

@router.get("/me", response_model=CustomerResponse)
def get_my_profile(
    response: Response,
    profile: UserProfile = Depends(get_authenticated_profile),
    service: CustomerService = Depends(get_customer_service),
):
    if profile.tipo_perfil != "cliente":
        from fastapi import HTTPException
        raise HTTPException(403, "Esta ruta es solo para clientes.")
    with customer_errors():
        customer = service.get(profile.id_perfil)
        response.headers["Cache-Control"] = "no-store"
        return customer


@router.patch("/me", response_model=CustomerResponse, dependencies=[
    Depends(require_web_origin), Depends(require_customer_writes),
])
def edit_my_profile(
    data: CustomerSelfEditRequest,
    response: Response,
    profile: UserProfile = Depends(get_authenticated_profile),
    service: CustomerService = Depends(get_customer_service),
):
    if profile.tipo_perfil != "cliente" or profile.estado.strip().casefold() != "activo":
        raise HTTPException(403, "Esta ruta es solo para clientes.")
    with customer_errors():
        result = service.self_edit(profile.id_perfil, data)
        response.headers["Cache-Control"] = "no-store"
        return result


# ---------------------------------------------------------------------------
# Detalle de cliente (empleados)
# ---------------------------------------------------------------------------

@router.get("/{customer_id}", response_model=CustomerResponse)
def get_customer(customer_id: CustomerId, _: Reader, service: Service):
    with customer_errors():
        return service.get(customer_id)


@router.patch("/{customer_id}/company", response_model=CompanyRegistration, dependencies=[
    Depends(require_web_origin), Depends(require_customer_writes),
])
def register_company(customer_id: CustomerId, actor: Admin, service: Service, response: Response):
    with customer_errors():
        response.headers["Cache-Control"] = "no-store"
        return service.register_company(actor.id_perfil, customer_id)


# ---------------------------------------------------------------------------
# Edición de datos personales (Administrador y Vendedor)
# ---------------------------------------------------------------------------

@router.patch("/{customer_id}", response_model=CustomerResponse, dependencies=[Depends(require_customer_writes)])
def edit_customer(customer_id: CustomerId, data: CustomerEditRequest, actor: Manager, service: Service):
    with customer_errors():
        return service.edit(actor.id_perfil, customer_id, data)


# ---------------------------------------------------------------------------
# Cambio de estado (solo Administrador)
# ---------------------------------------------------------------------------

@router.patch("/{customer_id}/status", response_model=CustomerResponse, dependencies=[Depends(require_customer_writes)])
def update_status(customer_id: CustomerId, data: CustomerStatusRequest, actor: Admin, service: Service):
    with customer_errors():
        return service.update_status(actor.id_perfil, customer_id, data)


# ---------------------------------------------------------------------------
# Licencia (Administrador y Vendedor)
# ---------------------------------------------------------------------------

@router.patch("/{customer_id}/license", response_model=CustomerResponse, dependencies=[Depends(require_customer_writes)])
def update_license(customer_id: CustomerId, data: CustomerLicenseRequest, actor: Manager, service: Service):
    with customer_errors():
        return service.update_license(actor.id_perfil, customer_id, data)


# ---------------------------------------------------------------------------
# Historial del cliente (empleados autorizados)
# ---------------------------------------------------------------------------

@router.get("/{customer_id}/history", response_model=CustomerHistoryResponse)
def customer_history(customer_id: CustomerId, actor: Reader, service: Service, response: Response):
    if not actor.id_sucursal:
        raise HTTPException(403, "El historial requiere una sucursal autorizada.")
    with customer_errors():
        response.headers["Cache-Control"] = "no-store"
        return service.history(customer_id, actor.id_sucursal)


# ---------------------------------------------------------------------------
# Elegibilidad — endpoint interno para el módulo de reservas
# ---------------------------------------------------------------------------

@router.get("/{customer_id}/eligibility", response_model=EligibilityResult)
def check_eligibility(
    customer_id: CustomerId,
    _: Reader,
    service: Service,
    category_id: int = Query(..., gt=0, le=2147483647),
    rental_end: date = Query(...),
):
    with customer_errors():
        return service.check_eligibility(customer_id, category_id, rental_end)
