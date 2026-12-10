from datetime import datetime
from decimal import Decimal
from typing import Annotated, Literal
from uuid import UUID

from pydantic import BaseModel, ConfigDict, Field, model_validator

from app.models.reservation import ReservationStatus, local_datetime
from app.schemas.pricing import QuoteExtra

Identifier = Annotated[int, Field(gt=0, le=2147483647)]


class ReservationTerms(BaseModel):
    version: str
    text: str


class ReservationTermsPublication(BaseModel):
    model_config = ConfigDict(extra="forbid", str_strip_whitespace=True)

    version: str = Field(min_length=1, max_length=100)
    text: str = Field(min_length=1, max_length=20000)
    recargo_diario_joven: Decimal | None = Field(default=None, ge=0, max_digits=12, decimal_places=2)


class ReservationPeriod(BaseModel):
    model_config = ConfigDict(extra="forbid")

    fecha_inicio: datetime
    fecha_fin: datetime

    @model_validator(mode="after")
    def validate_period(self):
        self.fecha_inicio = local_datetime(self.fecha_inicio)
        self.fecha_fin = local_datetime(self.fecha_fin)
        if self.fecha_fin <= self.fecha_inicio:
            raise ValueError("La devolución debe ser posterior a la recogida.")
        return self


class ReservationCreate(ReservationPeriod):
    id_cliente: Identifier | None = None
    id_vehiculo: Identifier
    extras: list[QuoteExtra] = Field(default_factory=list, max_length=30)
    id_plan_kilometraje: UUID | None = None
    kilometros_estimados: int = Field(default=0, ge=0, le=1000000)
    clave: UUID
    huella_cotizacion: str = Field(pattern=r"^[a-f0-9]{64}$")
    terminos_aceptados: Literal[True]
    version_terminos: str = Field(min_length=1, max_length=100)
    canal_mostrador: Literal["mostrador", "telefono", "whatsapp", "redes"] | None = None

    @model_validator(mode="after")
    def unique_extras(self):
        if len({item.id_extra for item in self.extras}) != len(self.extras):
            raise ValueError("No repitas un servicio adicional.")
        return self


class ReservationQuote(ReservationPeriod):
    id_cliente: Identifier | None = None
    id_vehiculo: Identifier
    extras: list[QuoteExtra] = Field(default_factory=list, max_length=30)
    id_plan_kilometraje: UUID | None = None
    kilometros_estimados: int = Field(default=0, ge=0, le=1000000)

    @model_validator(mode="after")
    def unique_extras(self):
        if len({item.id_extra for item in self.extras}) != len(self.extras):
            raise ValueError("No repitas un servicio adicional.")
        return self


class AvailabilityQuery(ReservationPeriod):
    id_vehiculo: Identifier | None = None
    id_sucursal: Identifier | None = None
    id_categoria: Identifier | None = None
    offset: int = Field(default=0, ge=0, le=2147483547)
    limit: int = Field(default=100, ge=1, le=100)


class ReservationChange(ReservationPeriod):
    revision: int = Field(ge=1)
    huella_cotizacion: str = Field(pattern=r"^[a-f0-9]{64}$")
    id_vehiculo_reemplazo: Identifier | None = None


class ReservationAction(BaseModel):
    model_config = ConfigDict(extra="forbid")

    revision: int = Field(ge=1)


class QrPaymentInput(BaseModel):
    """Verificación de un pago con QR de prueba (adelanto o garantía)."""

    model_config = ConfigDict(extra="forbid")

    concepto: Literal["adelanto", "garantia"]
    clave: UUID
    # El cliente solo paga con QR; el cajero también puede cobrar en efectivo.
    metodo: Literal["qr", "efectivo"] = "qr"


class RentalCloseInput(BaseModel):
    """Cierre en caja: cobra saldo y extras (QR de prueba o efectivo) y devuelve la garantía."""

    model_config = ConfigDict(extra="forbid")

    clave: UUID
    metodo: Literal["qr", "efectivo"] = "efectivo"
    # descontar: los extras se descuentan de la garantía; cobrar: se pagan aparte.
    modo: Literal["descontar", "cobrar"] = "descontar"
    # Monto de cada extra sin determinar (daños, combustible…); "0" = no corresponde.
    cargos: dict[UUID, Annotated[str, Field(pattern=r"^[0-9]{1,15}([.][0-9]{1,2})?$")]] = Field(default_factory=dict)


class ReservationNoticeInput(BaseModel):
    """Aviso manual al cliente desde mostrador."""

    model_config = ConfigDict(extra="forbid")

    tipo: Literal["reservation_confirmed", "pickup_reminder", "return_reminder", "reservation_update"]


class QrPaymentResult(BaseModel):
    ok: bool
    concept: Literal["adelanto", "garantia"]
    already: bool
    reservation_id: int
    reservation_state: str
    message: str
    amount: str | None = None
    currency: str | None = None
    receipt_number: str | None = None
    method: str | None = None


class RefundException(BaseModel):
    model_config = ConfigDict(extra="forbid", str_strip_whitespace=True)

    porcentaje: Decimal = Field(gt=0, le=100, max_digits=5, decimal_places=2)
    motivo: str = Field(min_length=3, max_length=500)


class ReservationCancellation(ReservationAction):
    excepcion_reembolso: RefundException | None = None


class ReservationExtra(BaseModel):
    id_extra: Identifier
    cantidad: int
    precio_cobrado: Decimal


class ReservationResponse(BaseModel):
    id_reserva: Identifier
    id_cliente: Identifier
    id_vehiculo: Identifier
    id_sucursal_salida: Identifier | None
    id_sucursal_recepcion: Identifier | None
    id_categoria_reservada: Identifier | None
    placa: str
    fecha_inicio: datetime
    fecha_fin: datetime
    fecha_reserva: datetime
    canal: str
    estado: ReservationStatus
    costo_total: Decimal
    anticipo_requerido: Decimal | None
    vence_anticipo: datetime | None
    reembolso_previsto: Decimal | None
    garantia_a_devolver: Decimal | None
    motivo_cancelacion: str | None
    revision: int
    extras: list[ReservationExtra]
    condiciones_reserva: dict | None
