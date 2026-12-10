/**
 * Un tipo por tabla de `docs/esquema_supabase.sql` (24 tablas).
 * No se agregan columnas que no existan en el esquema.
 * Las fechas y horas se representan como texto ISO tal como llegan de Supabase.
 */

export type TipoCombustible = "gasolina" | "diesel" | "hibrido" | "electrico";
export type Transmision = "manual" | "automatica";

export interface Sucursal {
  id_sucursal: number;
  nombre: string;
  direccion: string;
  horario_atencion: string | null;
}

export interface SucursalTelefono {
  id_telefono: number;
  id_sucursal: number;
  telefono: string;
}

export interface Usuario {
  id_usuario: number;
  id_sucursal: number;
  nombre: string;
  usuario: string;
  password: string;
  email: string | null;
  auth_user_id: string | null;
  estado: string;
  intentos_fallidos: number;
  bloqueado_hasta: string | null;
  id_rol: number;
}

export interface Cliente {
  id_cliente: number;
  tipo_documento: string;
  numero_documento: string;
  nombre: string;
  apellido: string;
  telefono: string;
  email: string;
  password: string;
  fecha_nacimiento: string;
  tipo_cliente: string;
  numero_licencia: string;
  vencimiento_licencia: string;
  estado: string;
  limite_credito: number | null;
  plazo_credito: number | null;
  auth_user_id: string | null;
}

export interface Categoria {
  id_categoria: number;
  nombre: string;
  experiencia_minima_anos: number;
}

export interface Vehiculo {
  id_vehiculo: number;
  id_sucursal: number;
  id_categoria: number;
  placa: string;
  anio: number;
  color: string | null;
  kilometraje_actual: number;
  monto_garantia: number;
  tarifa_dia: number;
  sector_estacionamiento: string | null;
  estado: string;
  id_modelo: number;
  imagen_url: string | null;
  tarifa_semana: number;
  tarifa_mes: number;
  tipo_combustible: TipoCombustible;
  transmision: Transmision;
}

export interface VehiculoAccesorio {
  id_accesorio: number;
  id_vehiculo: number;
  nombre_accesorio: string;
}

export interface Seguro {
  id_seguro: number;
  id_vehiculo: number;
  tipo_seguro: string;
  aseguradora: string;
  deducible: number | null;
  fecha_vencimiento: string;
  es_obligatorio?: boolean | null;
  vigente_desde?: string | null;
}

export interface Taller {
  id_taller: number;
  nombre: string;
  direccion: string;
  telefono: string;
}

export interface Temporada {
  id_temporada: number;
  nombre: string;
  fecha_inicio: string;
  fecha_fin: string;
  porcentaje_incremento: number;
}

export interface Reserva {
  id_reserva: number;
  id_cliente: number;
  id_vehiculo: number;
  id_temporada: number | null;
  fecha_reserva: string;
  fecha_inicio: string;
  fecha_fin: string;
  canal: string;
  estado: string;
  precio_aplicado: number;
  descuento: number | null;
  costo_total: number;
}

export interface Extra {
  id_extra: number;
  nombre: string;
  costo_unitario: number;
}

export interface ReservaExtra {
  id_reserva: number;
  id_extra: number;
  cantidad: number;
  precio_cobrado: number;
}

export interface Alquiler {
  id_alquiler: number;
  id_reserva: number;
  id_usuario: number;
  id_sucursal: number;
  fecha_alquiler: string;
  kilometraje_entrega: number;
  combustible_entrega: string;
}

export interface Mantenimiento {
  id_mantenimiento: number;
  id_vehiculo: number;
  id_taller: number;
  tipo_mantenimiento: string;
  fecha_programada: string;
  kilometraje_ingreso: number;
  costo_estimado: number | null;
  costo_total: number | null;
}

export interface Contrato {
  id_contrato: number;
  id_alquiler: number;
  fecha_firma: string;
  terminos_aceptados: boolean;
}

export interface Incidente {
  id_incidente: number;
  id_vehiculo: number;
  tipo: string;
  fecha_hora: string;
  ubicacion: string | null;
  descripcion: string | null;
  monto: number | null;
  id_alquiler: number | null;
}

export interface Devolucion {
  id_devolucion: number;
  id_alquiler: number;
  fecha_devolucion: string;
  kilometraje_devolucion: number;
  combustible_devolucion: string;
  cargos_adicionales: number | null;
  garantia_devuelta: boolean;
}

export interface Factura {
  id_factura: number;
  numero_factura: string;
  nit: string;
  fecha_emision: string;
  total: number;
}

export interface Pago {
  id_pago: number;
  id_reserva: number;
  id_factura: number | null;
  concepto: string;
  monto: number;
  metodo_pago: string;
  fecha_pago: string;
  tipo_pago: string;
}

export interface Rol {
  id_rol: number;
  nombre: string;
}

export interface Modelo {
  id_modelo: number;
  marca: string;
  nombre_modelo: string;
}

export interface SucursalHorario {
  id_horario: number;
  id_sucursal: number;
  dia_semana: number;
  hora_apertura: string | null;
  hora_cierre: string | null;
  cerrado: boolean;
}

export interface Traslado {
  id_traslado: number;
  id_vehiculo: number;
  id_sucursal_origen: number;
  id_sucursal_destino: number;
  id_usuario: number;
  fecha_salida: string;
  fecha_llegada: string | null;
  estado: string;
}
