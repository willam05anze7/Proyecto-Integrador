from contextlib import contextmanager
from datetime import date
from typing import Annotated
from uuid import uuid5

import httpx
from fastapi import APIRouter, Cookie, Depends, HTTPException, Path, Query, Request
from fastapi.security import HTTPAuthorizationCredentials, HTTPBearer
from postgrest.exceptions import APIError

from app.api.customer_dependencies import Service as Customers
from app.api.dependencies import (
    AUTH_ERRORS, authentication_error, get_auth_service, require_permission, require_web_origin,
)
from app.api.pricing_dependencies import Service as Pricing
from app.core.config import get_settings
from app.core.database import get_supabase_client
from app.core.security import SESSION_COOKIE_NAME
from app.models.pricing import PricingConflictError, PricingNotFoundError, PricingRuleError
from app.models.reservation import ReservationConflict, ReservationStatus
from app.models.user import UserProfile
from app.schemas.pricing import QuoteResponse
from app.repositories.reservation_repository import ReservationRepository
from app.schemas.reservation import (
    AvailabilityQuery, ReservationAction, ReservationCancellation, ReservationChange, ReservationCreate,
    QrPaymentInput, QrPaymentResult, RentalCloseInput, ReservationNoticeInput, ReservationQuote, ReservationResponse, ReservationTerms,
    ReservationTermsPublication,
)
from app.services.auth_service import AuthService
from app.services.reservation_service import ReservationAvailability, ReservationService

router = APIRouter(prefix="/reservations", tags=["Reservas"])
bearer = HTTPBearer(auto_error=False)
Identifier = Annotated[int, Path(gt=0, le=2147483647)]


def actor(
    request: Request,
    auth: Annotated[AuthService, Depends(get_auth_service)],
    mobile: Annotated[HTTPAuthorizationCredentials | None, Depends(bearer)],
    token: Annotated[str | None, Cookie(alias=SESSION_COOKIE_NAME)] = None,
) -> tuple[UserProfile, bool]:
    try:
        if mobile is not None:
            profile = auth.get_access_token_profile(mobile.credentials)
            if profile.tipo_perfil != "cliente":
                raise HTTPException(403, "La aplicación móvil requiere un perfil de cliente.")
            return profile, True
        if not token:
            raise HTTPException(401, "Inicia sesión para continuar.")
        if request.method != "GET":
            require_web_origin(request)
        return auth.get_profile(token), False
    except AUTH_ERRORS as error:
        raise authentication_error(error) from error


def repository() -> ReservationRepository:
    return ReservationRepository(get_supabase_client())


def service(customers: Customers, pricing: Pricing,
            repo: Annotated[ReservationRepository, Depends(repository)]) -> ReservationService:
    return ReservationService(repo, customers, pricing)


def require_writes() -> None:
    settings = get_settings()
    if not settings.reservation_writes_enabled or not settings.audit_enabled:
        raise HTTPException(503, "La gestión de reservas aún no está habilitada.")


def require_qr_payments() -> None:
    settings = get_settings()
    if not (settings.reservation_writes_enabled and settings.finance_writes_enabled and settings.audit_enabled):
        raise HTTPException(503, "Los pagos con QR aún no están habilitados.")


@contextmanager
def reservation_errors():
    try:
        yield
    except (ReservationConflict, PricingConflictError) as error:
        raise HTTPException(409, str(error)) from error
    except PricingRuleError as error:
        raise HTTPException(422, str(error)) from error
    except PricingNotFoundError as error:
        raise HTTPException(404, "No se encontró la tarifa solicitada.") from error
    except APIError as error:
        messages = {
            "RS403": (403, "No tienes permiso para esta operación."),
            "RS404": (404, "Reserva o recurso no encontrado."),
            "RS409": (409, error.message),
            "23P01": (409, "El vehículo ya está reservado en ese intervalo."),
            "RS422": (422, error.message),
            "RS503": (503, error.message),
            "QR403": (403, error.message),
            "QR404": (404, error.message),
            "QR409": (409, error.message),
            "QR422": (422, error.message),
            "AN403": (403, error.message),
            "AN404": (404, error.message),
            "AN409": (409, error.message),
            "AN422": (422, error.message),
            "PGRST202": (503, "La base de datos aún no tiene instaladas las funciones del módulo 06 de Reservas."),
        }
        code, detail = messages.get(error.code, (503, "No se pudo verificar la operación de reservas."))
        raise HTTPException(code, detail) from error
    except httpx.HTTPError as error:
        raise HTTPException(503, "No se pudo conectar con el servicio de reservas.") from error


Actor = Annotated[tuple[UserProfile, bool], Depends(actor)]
Service = Annotated[ReservationService, Depends(service)]
writes = [Depends(require_writes)]
TermsPublisher = Annotated[UserProfile, Depends(require_permission("reservations", "publish_terms"))]


@router.get("/availability")
def availability(
    period: Annotated[AvailabilityQuery, Query()],
    repo: Annotated[ReservationRepository, Depends(repository)],
) -> list[int]:
    with reservation_errors():
        return ReservationAvailability(repo).available(
            period, period.id_vehiculo, period.id_sucursal, period.offset, period.limit, period.id_categoria,
        )


@router.get("", response_model=list[ReservationResponse])
def list_reservations(current: Actor, manager: Service,
                      q: str = Query("", max_length=30), estado: ReservationStatus | None = None,
                      fecha_desde: date | None = None, fecha_hasta: date | None = None,
                      offset: int = Query(0, ge=0, le=2147483547), limit: int = Query(50, ge=1, le=100)):
    if fecha_desde and fecha_hasta and fecha_desde > fecha_hasta:
        raise HTTPException(422, "El final de búsqueda debe ser igual o posterior al inicio.")
    with reservation_errors():
        return manager.list(current[0], q=q.strip(), estado=estado, offset=offset, limit=limit,
                            fecha_desde=fecha_desde.isoformat() if fecha_desde else None,
                            fecha_hasta=fecha_hasta.isoformat() if fecha_hasta else None)


@router.get("/scope")
def reservation_scope(current: Actor, repo: Annotated[ReservationRepository, Depends(repository)]) -> dict[str, int | None]:
    with reservation_errors():
        return repo.lookup(current[0], "scope")


@router.get("/terms", response_model=ReservationTerms)
def reservation_terms(current: Actor, repo: Annotated[ReservationRepository, Depends(repository)]) -> dict[str, str]:
    with reservation_errors():
        return repo.lookup(current[0], "terms")


@router.post("/terms", status_code=201, response_model=ReservationTerms, dependencies=writes)
def publish_reservation_terms(data: ReservationTermsPublication, current: TermsPublisher,
                              repo: Annotated[ReservationRepository, Depends(repository)]):
    with reservation_errors():
        try:
            return repo.publish_terms(current.id_perfil, **data.model_dump(mode="json"))
        except APIError as error:
            if error.code == "PGRST202":
                raise HTTPException(503, "Falta aplicar la migración 07b para publicar los términos.") from error
            raise


@router.post("/quote", response_model=QuoteResponse)
def quote_reservation(data: ReservationQuote, current: Actor, manager: Service):
    with reservation_errors():
        return manager.quote(current[0], data)


@router.post("", status_code=201, response_model=ReservationResponse, dependencies=writes)
def create_reservation(data: ReservationCreate, current: Actor, manager: Service):
    with reservation_errors():
        return manager.create(current[0], data, current[1])


@router.get("/{reservation}", response_model=ReservationResponse)
def get_reservation(reservation: Identifier, current: Actor, manager: Service):
    with reservation_errors():
        return manager.detail(current[0], reservation)


@router.patch("/{reservation}", response_model=ReservationResponse, dependencies=writes)
def change_reservation(reservation: Identifier, data: ReservationChange, current: Actor, manager: Service):
    with reservation_errors():
        return manager.change(current[0], reservation, data)


@router.post("/{reservation}/confirm", response_model=ReservationResponse, dependencies=writes)
def confirm_reservation(reservation: Identifier, data: ReservationAction, current: Actor, manager: Service):
    if current[0].tipo_perfil != "empleado":
        raise HTTPException(403, "La confirmación corresponde al personal de mostrador.")
    with reservation_errors():
        return manager.confirm(current[0], reservation, data.revision)


def require_employee(current: tuple[UserProfile, bool]) -> UserProfile:
    if current[0].tipo_perfil != "empleado":
        raise HTTPException(403, "Solo el cajero puede cerrar el alquiler.")
    return current[0]


@router.get("/{reservation}/close", dependencies=[Depends(require_qr_payments)])
def rental_close_view(reservation: Identifier, current: Actor,
                      repo: Annotated[ReservationRepository, Depends(repository)]):
    """Resumen para la caja: saldo del alquiler, extras y garantía disponible."""
    profile = require_employee(current)
    with reservation_errors():
        return repo.close_view(profile, reservation)


@router.post("/{reservation}/close", dependencies=[Depends(require_qr_payments)])
def rental_close(reservation: Identifier, data: RentalCloseInput, current: Actor,
                 repo: Annotated[ReservationRepository, Depends(repository)]):
    """Un solo paso para el cajero: cobra lo pendiente y, si el vehículo ya volvió, devuelve la garantía."""
    profile = require_employee(current)
    with reservation_errors():
        collected = repo.close_collect(profile, reservation, {
            "key": str(data.clave), "method": data.metodo, "mode": data.modo,
            "charges": {str(key): value for key, value in data.cargos.items()},
        })
        view = repo.close_view(profile, reservation)
        if not isinstance(view, dict) or not view.get("return_registered") or view.get("settled"):
            settled_before = bool(isinstance(view, dict) and view.get("settled"))
            return {"closed": settled_before, "paid": collected.get("paid", []),
                    "message": "El alquiler ya estaba cerrado." if settled_before
                    else "Saldo cobrado. Cuando el vehículo vuelva, cierra el alquiler aquí mismo.",
                    "invoice": view.get("invoice") if isinstance(view, dict) else None}
        settled = repo.close_settle(profile, reservation, str(uuid5(data.clave, "cierre")))
    # La factura interna se emite sola al cerrar (migración 30); a crédito va a la consolidada de la empresa.
    return {"closed": True, "paid": collected.get("paid", []), "message": settled.get("message"),
            "returned": settled.get("returned"), "deducted": settled.get("deducted"),
            "receipt_number": settled.get("receipt_number"), "credit_amount": settled.get("credit_amount"),
            "invoice": settled.get("invoice")}


@router.post("/{reservation}/notify", dependencies=writes)
def send_notice(reservation: Identifier, data: ReservationNoticeInput, current: Actor,
                repo: Annotated[ReservationRepository, Depends(repository)]):
    """Mostrador: envía al cliente un aviso de su reserva (confirmación, recordatorio o cambio)."""
    if current[0].tipo_perfil != "empleado":
        raise HTTPException(403, "Los avisos los envía el personal de mostrador.")
    with reservation_errors():
        return repo.send_notice(current[0], reservation, data.tipo)


@router.post("/{reservation}/qr-payment", response_model=QrPaymentResult, dependencies=[Depends(require_qr_payments)])
def verify_qr_payment(reservation: Identifier, data: QrPaymentInput, current: Actor,
                      repo: Annotated[ReservationRepository, Depends(repository)]):
    """QR de prueba: el cliente verifica su adelanto; el cajero, el adelanto o la garantía."""
    with reservation_errors():
        if current[0].tipo_perfil == "cliente" and data.metodo != "qr":
            raise HTTPException(403, "El pago en efectivo se hace en la sucursal, con el cajero.")
        result = repo.qr_payment(current[0], reservation, data.concepto, str(data.clave), data.metodo)
    if not isinstance(result, dict) or not result.get("ok"):
        raise HTTPException(503, "No se pudo verificar el pago. Intenta de nuevo.")
    return result


@router.post("/{reservation}/cancel", response_model=ReservationResponse, dependencies=writes)
def cancel_reservation(reservation: Identifier, data: ReservationCancellation, current: Actor, manager: Service):
    with reservation_errors():
        return manager.cancel(current[0], reservation, **data.model_dump(mode="json", exclude_none=True))


@router.post("/{reservation}/no-show", response_model=ReservationResponse, dependencies=writes)
def mark_no_show(reservation: Identifier, data: ReservationCancellation, current: Actor,
                 repo: Annotated[ReservationRepository, Depends(repository)]):
    with reservation_errors():
        return repo.write(current[0], "no_show", id_reserva=reservation, **data.model_dump(mode="json", exclude_none=True))
