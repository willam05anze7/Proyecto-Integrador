import re
from datetime import date
from typing import Annotated, Literal

from pydantic import BaseModel, ConfigDict, Field, field_validator, model_validator

from app.schemas.auth import EmailAddress

ShortText = Annotated[str, Field(min_length=1, max_length=100)]
Phone = Annotated[str, Field(min_length=1, max_length=30)]

MIN_AGE = 21


class CompanyRegistration(BaseModel):
    id_cliente: int
    tipo_cliente: Literal["empresa"]


def _validate_age(birth: date) -> date:
    today = date.today()
    age = today.year - birth.year - ((today.month, today.day) < (birth.month, birth.day))
    if age < MIN_AGE:
        raise ValueError(f"El cliente debe tener al menos {MIN_AGE} años.")
    return birth


class CustomerInput(BaseModel):
    model_config = ConfigDict(extra="forbid", str_strip_whitespace=True, hide_input_in_errors=True)


# ---------------------------------------------------------------------------
# Respuestas
# ---------------------------------------------------------------------------

class CustomerResponse(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id_cliente: int
    tipo_documento: str
    numero_documento: str
    nombre: str
    apellido: str
    telefono: str
    email: str
    fecha_nacimiento: date
    tipo_cliente: str
    numero_licencia: str | None
    vencimiento_licencia: date | None
    fecha_expedicion_licencia: date | None = None
    estado: str
    limite_credito: float | None
    plazo_credito: int | None


class CustomerSummary(BaseModel):
    """Proyección reducida para listados."""
    model_config = ConfigDict(from_attributes=True)

    id_cliente: int
    nombre: str
    apellido: str
    email: str
    tipo_documento: str
    numero_documento: str
    tipo_cliente: str
    estado: str
    numero_licencia: str | None
    vencimiento_licencia: date | None
    fecha_expedicion_licencia: date | None = None


# ---------------------------------------------------------------------------
# Escrituras de empleados
# ---------------------------------------------------------------------------

class CustomerEditRequest(CustomerInput):
    """Edición de datos personales (Administrador o Vendedor)."""
    nombre: ShortText | None = None
    apellido: ShortText | None = None
    telefono: Phone | None = None
    tipo_documento: Literal["CI", "PASAPORTE"] | None = None
    numero_documento: str | None = Field(default=None, min_length=1, max_length=40)
    fecha_nacimiento: date | None = None
    tipo_cliente: Literal["local", "turista"] | None = None

    @model_validator(mode="after")
    def at_least_one(self):
        if not self.model_dump(exclude_unset=True):
            raise ValueError("Indica al menos un campo a modificar.")
        return self

    @field_validator("telefono")
    @classmethod
    def valid_phone(cls, value: str | None) -> str | None:
        if value is None:
            return value
        digits = re.sub(r"[^0-9]", "", value)
        if not 6 <= len(digits) <= 15:
            raise ValueError("Ingresa un número de teléfono válido.")
        return value

    @field_validator("fecha_nacimiento")
    @classmethod
    def valid_birth(cls, value: date | None) -> date | None:
        if value is None:
            return value
        return _validate_age(value)


class CustomerStatusRequest(CustomerInput):
    """Cambio de estado (solo Administrador)."""
    estado: Literal["activo", "inactivo", "bloqueado"]
    motivo: Annotated[str, Field(min_length=1, max_length=250)]


class CustomerLicenseRequest(CustomerInput):
    """Registro o actualización de licencia (Administrador o Vendedor)."""
    numero_licencia: str = Field(min_length=1, max_length=50)
    vencimiento_licencia: date
    # La validación de experiencia mínima mide la antigüedad desde la expedición.
    fecha_expedicion_licencia: date

    @field_validator("fecha_expedicion_licencia")
    @classmethod
    def issued_in_past(cls, value: date) -> date:
        if value > date.today():
            raise ValueError("La fecha de expedición no puede ser futura.")
        return value

    @model_validator(mode="after")
    def issued_before_expiry(self):
        if self.fecha_expedicion_licencia >= self.vencimiento_licencia:
            raise ValueError("La expedición debe ser anterior al vencimiento.")
        return self

    @field_validator("vencimiento_licencia")
    @classmethod
    def license_not_expired(cls, value: date) -> date:
        if value <= date.today():
            raise ValueError("La licencia ya está vencida.")
        return value


# ---------------------------------------------------------------------------
# Escrituras del propio cliente
# ---------------------------------------------------------------------------

class CustomerSelfEditRequest(CustomerInput):
    """El cliente edita sus propios datos básicos."""
    nombre: ShortText | None = None
    apellido: ShortText | None = None
    telefono: Phone | None = None

    @model_validator(mode="after")
    def at_least_one(self):
        if not self.model_dump(exclude_unset=True):
            raise ValueError("Indica al menos un campo a modificar.")
        return self

    @field_validator("telefono")
    @classmethod
    def valid_phone(cls, value: str | None) -> str | None:
        if value is None:
            return value
        digits = re.sub(r"[^0-9]", "", value)
        if not 6 <= len(digits) <= 15:
            raise ValueError("Ingresa un número de teléfono válido.")
        return value


# ---------------------------------------------------------------------------
# Historial
# ---------------------------------------------------------------------------

class CustomerHistoryResponse(BaseModel):
    """
    Historial completo del cliente siguiendo las relaciones existentes.
    Los módulos que aún no están listos devuelven lista vacía.
    """
    reservas: list[dict] | None
    alquileres: list[dict]
    pagos: list[dict] | None
    garantias: list[dict] | None
    incidentes: list[dict] | None
    facturas: list[dict] | None
    no_disponible: list[str]


# ---------------------------------------------------------------------------
# Elegibilidad (para el módulo de reservas)
# ---------------------------------------------------------------------------

class EligibilityResult(BaseModel):
    elegible: bool
    motivo: str | None = None
    verificable: bool = True
