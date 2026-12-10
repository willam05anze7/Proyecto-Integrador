from datetime import date, datetime
from decimal import Decimal
from typing import Annotated, Literal
from uuid import UUID

from pydantic import ConfigDict, Field, field_validator, model_validator

from app.schemas.branch import ConfigurationInput

Identifier = Annotated[int, Field(strict=True, gt=0, le=2147483647)]
Money = Annotated[Decimal, Field(ge=0, max_digits=12, decimal_places=2)]
PositiveMoney = Annotated[Decimal, Field(gt=0, max_digits=12, decimal_places=2)]
Percentage = Annotated[Decimal, Field(gt=0, le=100, max_digits=5, decimal_places=2)]
ShortName = Annotated[str, Field(min_length=1, max_length=100)]


class CategoryRateInput(ConfigurationInput):
    tarifa_dia: PositiveMoney
    tarifa_semana: Money = Decimal("0")
    tarifa_mes: Money = Decimal("0")


class PricingResponse(ConfigurationInput):
    model_config = ConfigDict(extra="ignore")


class CategoryRateResponse(PricingResponse):
    tarifa_dia: PositiveMoney
    tarifa_semana: Money
    tarifa_mes: Money
    id_categoria: int
    categoria: str
    actualizado_en: datetime


class SeasonInput(ConfigurationInput):
    nombre: ShortName
    fecha_inicio: date
    fecha_fin: date
    porcentaje_incremento: Annotated[Decimal, Field(ge=0, max_digits=5, decimal_places=2)]

    @model_validator(mode="after")
    def valid_range(self):
        if self.fecha_fin < self.fecha_inicio:
            raise ValueError("La fecha final debe ser igual o posterior a la inicial.")
        return self


class SeasonResponse(PricingResponse):
    nombre: ShortName
    fecha_inicio: date
    fecha_fin: date
    porcentaje_incremento: Annotated[Decimal, Field(ge=0, max_digits=5, decimal_places=2)]
    id_temporada: int


class ExtraInput(ConfigurationInput):
    nombre: ShortName
    costo_unitario: Money


class ExtraResponse(PricingResponse):
    nombre: ShortName
    costo_unitario: Money
    id_extra: int


class MileagePlanInput(ConfigurationInput):
    nombre: ShortName
    kilometros_diarios: Annotated[int, Field(strict=True, ge=0, le=100000)]
    costo_diario: Money
    costo_kilometro_adicional: Money
    activo: bool = True


class MileagePlanResponse(PricingResponse):
    nombre: ShortName
    kilometros_diarios: Annotated[int, Field(strict=True, ge=0, le=100000)]
    costo_diario: Money
    costo_kilometro_adicional: Money
    activo: bool
    id: UUID


class DiscountRuleInput(ConfigurationInput):
    nombre: ShortName
    porcentaje: Percentage
    fecha_inicio: date | None = None
    fecha_fin: date | None = None
    activo: bool = True

    @model_validator(mode="after")
    def valid_range(self):
        if self.fecha_inicio and self.fecha_fin and self.fecha_fin < self.fecha_inicio:
            raise ValueError("La fecha final debe ser igual o posterior a la inicial.")
        return self


class DiscountRuleResponse(PricingResponse):
    nombre: ShortName
    porcentaje: Percentage
    fecha_inicio: date | None
    fecha_fin: date | None
    activo: bool
    id: UUID


class QuoteExtra(ConfigurationInput):
    id_extra: Identifier
    cantidad: Annotated[int, Field(strict=True, ge=1, le=100)]


class QuoteInput(ConfigurationInput):
    id_vehiculo: Identifier
    fecha_inicio: datetime
    fecha_fin: datetime
    extras: list[QuoteExtra] = Field(default_factory=list, max_length=30)
    id_plan_kilometraje: UUID | None = None
    kilometros_estimados: Annotated[int, Field(strict=True, ge=0, le=1000000)] = 0

    @model_validator(mode="after")
    def validate_period(self):
        if self.fecha_inicio.tzinfo is not None and self.fecha_fin.tzinfo is None:
            raise ValueError("Las fechas deben usar el mismo formato.")
        if self.fecha_inicio.tzinfo is None and self.fecha_fin.tzinfo is not None:
            raise ValueError("Las fechas deben usar el mismo formato.")
        if self.fecha_fin <= self.fecha_inicio:
            raise ValueError("La devolución debe ser posterior a la recogida.")
        if len({item.id_extra for item in self.extras}) != len(self.extras):
            raise ValueError("No repitas un servicio adicional.")
        return self


class StaffQuoteInput(QuoteInput):
    descuento_porcentaje: Annotated[Decimal, Field(ge=0, le=100, max_digits=5, decimal_places=2)] = Decimal("0")
    id_regla_descuento: UUID | None = None
    id_solicitud_descuento: UUID | None = None


class DiscountRequestInput(QuoteInput):
    porcentaje: Percentage
    motivo: Annotated[str, Field(min_length=3, max_length=500)]

    @field_validator("motivo")
    @classmethod
    def trim_reason(cls, value: str) -> str:
        value = value.strip()
        if len(value) < 3:
            raise ValueError("El motivo debe contener al menos tres caracteres.")
        return value


class DiscountDecision(ConfigurationInput):
    aprobada: bool


class QuoteLineResponse(PricingResponse):
    name: str
    quantity: int
    unit_price: Money
    total: Money


class QuoteResponse(PricingResponse):
    days: int
    base: Money
    season: Money
    extras: Money
    mileage_plan: Money
    excess_kilometers: Money
    discount: Money
    subtotal: Money
    total: Money
    guarantee: Money
    advance: Money
    charges: Money = Decimal("0")
    season_name: str | None
    mileage_plan_name: str | None
    lines: list[QuoteLineResponse]
    fingerprint: Annotated[str, Field(pattern="^[0-9a-f]{64}$")]
    reservation_fingerprint: Annotated[str, Field(pattern="^[0-9a-f]{64}$")] | None = None
    discount_request_id: UUID | None


class DiscountRequestResponse(PricingResponse):
    id: UUID
    porcentaje: Percentage
    estado: Literal["pendiente", "aprobada", "rechazada"]
    motivo: str
    solicitada_en: datetime
    solicitante: int | None = None
