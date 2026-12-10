import type { SucursalHorario } from "./schema";

type AuditedValues = {
  id_rol?: number | null;
  id_sucursal?: number | null;
  estado?: string | null;
  nombre_sucursal?: string | null;
  direccion_sucursal?: string | null;
  nombre_categoria?: string | null;
  experiencia_minima_anos?: number | null;
  horarios?: Omit<SucursalHorario, "id_horario" | "id_sucursal">[] | null;
  estado_vehiculo?: string | null;
  kilometraje_actual?: number | null;
  fecha_vencimiento?: string | null;
  id_modelo?: number | null;
  id_categoria?: number | null;
  anio?: number | null;
  monto_garantia?: number | null;
  tarifa_dia?: number | null;
  tarifa_semana?: number | null;
  tarifa_mes?: number | null;
  deducible?: number | null;
  marca?: string | null;
  nombre_modelo?: string | null;
  nombre_accesorio?: string | null;
  activo?: boolean | null;
  tipo_documento_vehicular?: "impuesto" | "revision_tecnica" | null;
};

export type AuditEvent = {
  id: string;
  occurred_at: string;
  module: string;
  action: string;
  result: "success" | "denied" | "failed" | "submitted";
  actor_kind: "empleado" | "cliente" | null;
  actor_id: number | null;
  entity_kind: "empleado" | "cliente" | "sucursal" | "telefono_sucursal" | "categoria" |
    "vehiculo" | "modelo" | "accesorio" | "seguro" | "documento" | "rastreador" | "traslado" |
    "alquiler" | "contrato" | "acta" | "devolucion" | "cargo" | "tarea_limpieza" |
    "pago" | "movimiento_garantia" | "comprobante_financiero" | "reembolso" | "deduccion" |
    "devolucion_garantia" | "reversion" | "liquidacion" | "factura" | "credito" | "cuenta_por_cobrar" |
    "cierre_caja" | "autorizacion_financiera" | "taller" | "mantenimiento" | "incidente" | "repuesto" |
    "tarifa_categoria" | "temporada" | "extra" | "plan_kilometraje" | "regla_descuento" | "solicitud_descuento" | null;
  entity_id: number | string | null;
  before: AuditedValues | null;
  after: AuditedValues | null;
  changed_fields?: string[];
};
