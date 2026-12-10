import asyncio
from contextlib import asynccontextmanager, suppress

from fastapi import FastAPI, Request
from fastapi.exception_handlers import request_validation_exception_handler
from fastapi.exceptions import RequestValidationError
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import JSONResponse

from app.api.routes.auth import router as auth_router
from app.api.routes.audit import router as audit_router
from app.api.routes.branches import router as branches_router
from app.api.routes.categories import router as categories_router
from app.api.routes.customers import router as customers_router
from app.api.routes.deliveries import router as deliveries_router
from app.api.routes.finance import router as finance_router
from app.api.routes.workshop_incidents import router as workshop_incidents_router
from app.api.routes.incident_evidence import router as incident_evidence_router
from app.api.routes.notification_reports import router as notification_reports_router
from app.api.routes.financial_operations import router as financial_operations_router
from app.api.routes.rentals import router as rentals_router
from app.api.routes.operation_evidence import router as operation_evidence_router
from app.api.routes.operation_history import router as operation_history_router
from app.api.routes.recovery import router as recovery_router
from app.api.routes.users import router as users_router
from app.api.routes.vehicles import router as vehicles_router
from app.api.routes.vehicles import catalog as catalog_router
from app.api.routes.fleet_operations import router as fleet_operations_router
from app.api.routes.pricing import router as pricing_router
from app.api.routes.reservations import router as reservations_router
from app.core.config import get_settings
from app.core.image_upload import LimitImageRequest
from app.services.reservation_expiration import expire_periodically

settings = get_settings()


@asynccontextmanager
async def lifespan(_: FastAPI):
    settings.validate()
    expiration_enabled = settings.reservation_writes_enabled and settings.audit_enabled
    worker = asyncio.create_task(expire_periodically()) if expiration_enabled else None
    try:
        yield
    finally:
        if worker is not None:
            worker.cancel()
            with suppress(asyncio.CancelledError):
                await worker


app = FastAPI(title="Global Car API", version="0.1.0", lifespan=lifespan)


@app.exception_handler(RequestValidationError)
async def handle_validation_error(request: Request, error: RequestValidationError):
    path = request.url.path.rstrip("/")
    account_paths = {
        "/api/v1/auth/register", "/api/v1/auth/accept-invitation",
        "/api/v1/auth/recover", "/api/v1/auth/reset-password",
    }
    if path == "/api/v1/auth/login":
        detail = "Ingresa un correo y una contraseña válidos."
    elif path in account_paths or path == "/api/v1/users" or path.startswith("/api/v1/users/"):
        detail = "Revisa los campos enviados e inténtalo nuevamente."
    elif path == "/api/v1/customers" or path.startswith("/api/v1/customers/"):
        detail = "Revisa los datos del cliente."
    elif path == "/api/v1/deliveries" or path.startswith("/api/v1/deliveries/"):
        detail = "Revisa los datos enviados para la entrega."
    elif path.startswith("/api/v1/payments/") or (
        path.startswith("/api/v1/reservations/") and path.split("/")[5:6] in (["payments"], ["guarantee"])
    ):
        detail = "Revisa los datos enviados para el registro financiero."
    elif path in {"/api/v1/rentals", "/api/v1/cleaning-tasks", "/api/v1/operation-evidence"} or path.startswith(
        ("/api/v1/rentals/", "/api/v1/cleaning-tasks/", "/api/v1/operation-evidence/")
    ):
        detail = "Revisa los datos enviados para el alquiler o la limpieza."
    elif path in {"/api/v1/branches", "/api/v1/categories"} or path.startswith(
        ("/api/v1/branches/", "/api/v1/categories/", "/api/v1/pricing/")
    ):
        detail = "Revisa los datos de configuración."
        for issue in error.errors():
            validation_error = issue.get("ctx", {}).get("error")
            if isinstance(validation_error, ValueError):
                detail = str(validation_error)
                break
    else:
        return await request_validation_exception_handler(request, error)
    return JSONResponse({"detail": detail}, status_code=422, headers={"Cache-Control": "no-store"})

app.add_middleware(LimitImageRequest)
app.add_middleware(
    CORSMiddleware,
    allow_origins=settings.frontend_origins,
    allow_credentials=True,
    allow_methods=["GET", "POST", "PUT", "PATCH", "DELETE"],
    allow_headers=["Content-Type", "Authorization"],
)

app.include_router(auth_router, prefix="/api/v1")
app.include_router(audit_router, prefix="/api/v1")
app.include_router(branches_router, prefix="/api/v1")
app.include_router(categories_router, prefix="/api/v1")
app.include_router(customers_router, prefix="/api/v1")
app.include_router(deliveries_router, prefix="/api/v1")
app.include_router(finance_router, prefix="/api/v1")
app.include_router(workshop_incidents_router, prefix="/api/v1")
app.include_router(incident_evidence_router, prefix="/api/v1")
app.include_router(notification_reports_router, prefix="/api/v1")
app.include_router(financial_operations_router, prefix="/api/v1")
app.include_router(operation_history_router, prefix="/api/v1")
app.include_router(rentals_router, prefix="/api/v1")
app.include_router(operation_evidence_router, prefix="/api/v1")
app.include_router(recovery_router, prefix="/api/v1")
app.include_router(users_router, prefix="/api/v1")
app.include_router(vehicles_router, prefix="/api/v1")
app.include_router(catalog_router, prefix="/api/v1")
app.include_router(fleet_operations_router, prefix="/api/v1")
app.include_router(pricing_router, prefix="/api/v1")
app.include_router(reservations_router, prefix="/api/v1")


@app.get("/health")
def health_check() -> dict[str, str]:
    return {"status": "ok"}
