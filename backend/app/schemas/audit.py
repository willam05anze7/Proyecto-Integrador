from typing import Annotated, Literal
from datetime import date
from decimal import Decimal
from uuid import UUID

from pydantic import AwareDatetime, BaseModel, Field

from app.models.audit import AuditResult
from app.schemas.schedule import ClosingTime


class AuditedSchedule(BaseModel):
    dia_semana: int = Field(ge=1, le=7)
    hora_apertura: ClosingTime | None = None
    hora_cierre: ClosingTime | None = None
    cerrado: bool


class AuditedValues(BaseModel):
    id_rol: int | None = None
    id_sucursal: int | None = None
    estado: Literal["activo", "inactivo", "bloqueado"] | None = None
    estado_solicitud: Literal["pendiente", "aprobada", "rechazada"] | None = None
    fecha_inicio: date | None = None
    fecha_fin: date | None = None
    porcentaje_incremento: Decimal | None = None
    costo_unitario: Decimal | None = None
    porcentaje: Decimal | None = None
    kilometros_diarios: int | None = None
    costo_diario: Decimal | None = None
    costo_kilometro_adicional: Decimal | None = None
    nombre_sucursal: str | None = None
    direccion_sucursal: str | None = None
    nombre_categoria: str | None = None
    experiencia_minima_anos: int | None = None
    horarios: list[AuditedSchedule] | None = None
    estado_vehiculo: str | None = None
    kilometraje_actual: int | None = None
    fecha_vencimiento: date | None = None
    id_modelo: int | None = None
    id_categoria: int | None = None
    anio: int | None = None
    monto_garantia: float | None = None
    tarifa_dia: float | None = None
    tarifa_semana: float | None = None
    tarifa_mes: float | None = None
    deducible: float | None = None
    marca: str | None = None
    nombre_modelo: str | None = None
    nombre_accesorio: str | None = None
    activo: bool | None = None
    tipo_documento_vehicular: Literal["impuesto", "revision_tecnica"] | None = None
    finance_amount: Decimal | None = None
    finance_currency: str | None = Field(default=None, pattern=r"^[A-Z]{3}$")
    finance_accreditation: Literal["registrado", "acreditado", "no_verificable"] | None = None
    finance_kind: str | None = Field(default=None, pattern=r"^[a-z_]{1,40}$")
    finance_authorizer_id: int | None = None
    incident_state: Literal["abierto", "cerrado"] | None = None
    operational_revision: int | None = None


class AuditEventResponse(BaseModel):
    id: UUID
    occurred_at: AwareDatetime
    module: str
    action: str
    result: AuditResult
    actor_kind: Literal["empleado", "cliente"] | None
    actor_id: int | None
    entity_kind: Literal["empleado", "cliente", "sucursal", "telefono_sucursal", "categoria",
                         "vehiculo", "modelo", "accesorio", "seguro", "documento", "rastreador", "traslado",
                         "alquiler", "contrato", "acta", "devolucion", "cargo", "tarea_limpieza",
                         "pago", "movimiento_garantia", "comprobante_financiero", "reembolso",
                         "deduccion", "devolucion_garantia", "reversion", "liquidacion", "factura",
                         "credito", "cuenta_por_cobrar", "cierre_caja", "autorizacion_financiera",
                         "taller", "mantenimiento", "incidente", "repuesto", "tarifa_categoria", "temporada",
                         "extra", "plan_kilometraje", "regla_descuento", "solicitud_descuento"] | None
    entity_id: int | UUID | Annotated[str, Field(pattern=r"^(P-[1-9][0-9]{0,9}|G-[a-f0-9-]{36})$")] | None
    before: AuditedValues | None
    after: AuditedValues | None
    changed_fields: list[str] = Field(default_factory=list)


class AuditFilters(BaseModel):
    limit: int = Field(default=25, ge=1, le=100)
    offset: int = Field(default=0, ge=0, le=2147483647)
    since: AwareDatetime | None = None
    until: AwareDatetime | None = None
    actor_id: int | None = Field(default=None, gt=0, le=2147483647)
    actor_kind: Literal["empleado", "cliente"] | None = None
    branch_id: int | None = Field(default=None, gt=0, le=2147483647)
    entity_kind: str | None = Field(default=None, pattern=r"^[a-z_]{1,64}$")
    entity_id: str | None = Field(default=None, pattern=r"^[A-Za-z0-9-]{1,40}$")
    action: str | None = Field(default=None, max_length=64, pattern=r"^[a-z_]+$")
    module: str | None = Field(default=None, max_length=32, pattern=r"^[a-z_]+$")
    result: AuditResult | None = None
