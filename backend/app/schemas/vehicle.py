from datetime import date, datetime
from decimal import Decimal
from typing import Annotated, Literal
from uuid import UUID

from pydantic import AwareDatetime, BaseModel, ConfigDict, Field, PlainSerializer, field_validator, model_validator

from app.schemas.branch import ConfigurationInput, ConfigurationPatch

Identifier = Annotated[int, Field(gt=0, le=2147483647, strict=True)]
Money = Annotated[float, Field(ge=0, allow_inf_nan=False)]
ShortText = Annotated[str, Field(min_length=1, max_length=150)]
Odometer = Annotated[int, Field(ge=0, le=2147483647, strict=True)]
SurchargeAmount = Annotated[
    Decimal, Field(ge=0, lt=10**8, max_digits=10, decimal_places=2, allow_inf_nan=False),
    PlainSerializer(lambda value: format(value, "f"), return_type=str, when_used="json"),
]


class VehicleSurcharges(BaseModel):
    """Importes que el dueño define para el vehículo (RN002, RN016 y RN017)."""

    model_config = ConfigDict(extra="forbid", hide_input_in_errors=True)
    recargo_diario_joven: SurchargeAmount
    cargo_llenado: SurchargeAmount
    recargo_atraso_hora: SurchargeAmount
    horas_atraso_dia_completo: int = Field(strict=True, ge=2, le=24)


class VehicleSurchargesResponse(VehicleSurcharges):
    model_config = ConfigDict(extra="ignore")
    version: int
    vigente_desde: AwareDatetime


class VehiclePatch(ConfigurationPatch):
    anio: int | None = Field(default=None, strict=True, ge=1886)
    color: ShortText | None = None
    kilometraje_actual: Odometer | None = None
    monto_garantia: Money | None = None
    tarifa_dia: Money | None = None
    tarifa_semana: Money | None = None
    tarifa_mes: Money | None = None
    sector_estacionamiento: ShortText | None = None
    id_modelo: Identifier | None = None
    id_categoria: Identifier | None = None
    tipo_combustible: ShortText | None = None
    transmision: ShortText | None = None
    recargos: VehicleSurcharges | None = None

    @model_validator(mode="after")
    def require_changes(self):
        fields = self.model_dump(exclude_unset=True)
        if not fields or any(v is None for k, v in fields.items() if k not in {"color", "sector_estacionamiento"}):
            raise ValueError("Indica al menos un cambio válido.")
        return self

    @field_validator("anio")
    @classmethod
    def valid_year(cls, value: int | None):
        if value is not None and value > date.today().year + 1:
            raise ValueError("El año del vehículo excede el año de modelo siguiente.")
        return value


class VehicleInput(VehiclePatch):
    placa: str = Field(pattern=r"^[A-Z0-9-]{1,20}$")
    anio: int = Field(strict=True, ge=1886)
    id_modelo: Identifier
    id_categoria: Identifier
    id_sucursal: Identifier

    @field_validator("placa", mode="before")
    @classmethod
    def normalize_plate(cls, value):
        return value.strip().upper() if isinstance(value, str) else value


class LegacyVehicleInput(VehicleInput):
    estado: str | None = None
    imagen_url: str | None = None


class CatalogVehicleResponse(BaseModel):
    model_config = ConfigDict(from_attributes=True)
    id_vehiculo: int
    placa: str
    anio: int
    color: str | None
    tarifa_dia: float
    tarifa_semana: float
    tarifa_mes: float
    id_modelo: int
    id_sucursal: int
    id_categoria: int
    imagen_url: str | None
    tipo_combustible: str
    transmision: str
    marca: str
    modelo: str
    categoria: str
    sucursal: str
    disponibilidad_verificada: Literal[False] = False


class VehicleResponse(CatalogVehicleResponse):
    kilometraje_actual: int
    monto_garantia: float
    sector_estacionamiento: str | None
    estado: str


class VehicleImageResponse(BaseModel):
    imagen_url: str


class ModelInput(ConfigurationInput):
    marca: ShortText
    nombre_modelo: ShortText


class ModelResponse(ModelInput):
    id_modelo: int


class AccessoryInput(ConfigurationInput):
    nombre_accesorio: ShortText


class AccessoryResponse(AccessoryInput):
    id_accesorio: int
    id_vehiculo: int


class InsuranceInput(ConfigurationInput):
    tipo_seguro: ShortText
    aseguradora: ShortText
    deducible: Money | None = None
    fecha_vencimiento: date
    # Un seguro obligatorio (SOAT) vigente es requisito para reservar el vehículo.
    es_obligatorio: bool = False
    vigente_desde: date | None = None

    @model_validator(mode="after")
    def coherent_validity(self):
        if self.es_obligatorio and self.vigente_desde is None:
            raise ValueError("El seguro obligatorio requiere la fecha de inicio de vigencia.")
        if self.vigente_desde is not None and self.vigente_desde > self.fecha_vencimiento:
            raise ValueError("La vigencia debe iniciar antes del vencimiento.")
        return self


class InsuranceResponse(InsuranceInput):
    es_obligatorio: bool | None = None
    id_seguro: int
    id_vehiculo: int
    vencido: bool


class TransferInput(ConfigurationInput):
    id_vehiculo: Identifier
    id_sucursal_origen: Identifier
    id_sucursal_destino: Identifier
    fecha_salida: AwareDatetime

    @model_validator(mode="after")
    def distinct_branches(self):
        if self.id_sucursal_origen == self.id_sucursal_destino:
            raise ValueError("Selecciona sucursales distintas.")
        return self


class TransferCompletion(ConfigurationInput):
    fecha_llegada: AwareDatetime | None = None


class TransferResponse(BaseModel):
    id_traslado: int
    id_vehiculo: int
    id_sucursal_origen: int
    id_sucursal_destino: int
    id_usuario: int
    fecha_salida: datetime
    fecha_llegada: datetime | None
    estado: str


class VehicleDocumentInput(ConfigurationInput):
    tipo: Literal["impuesto", "revision_tecnica"]
    fecha_vencimiento: date


class TrackerInput(ConfigurationInput):
    codigo: ShortText
    activo: bool = Field(strict=True)


class VehicleHistory(BaseModel):
    vehiculo: VehicleResponse
    mantenimientos: list[dict]
    incidentes: list[dict]
    alquileres: list[dict]
    traslados: list[TransferResponse]
    seguros: list[InsuranceResponse]
    documentos: list["VehicleDocumentResponse"]
    documentacion_habilitada: bool
    documentacion_verificada: Literal[False] = False
    limite_por_categoria: int


class VehicleDocumentResponse(VehicleDocumentInput):
    id_documento: UUID
    id_vehiculo: int


class TrackerResponse(TrackerInput):
    id_vehiculo: int


class ExpiryResponse(BaseModel):
    seguros: list[InsuranceResponse]
    documentos: list[VehicleDocumentResponse]
    documentacion_habilitada: bool
