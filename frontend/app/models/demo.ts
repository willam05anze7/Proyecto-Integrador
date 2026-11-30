export type Branch = { id_sucursal: number; nombre: string; direccion?: string; telefono?: string };
export type BranchHours = { id_horario: number; id_sucursal: number; dia_inicio: string; dia_fin: string; hora_apertura: string; hora_cierre: string };
export type Category = { id_categoria: number; nombre: string; experiencia_requerida?: string };
export type VehicleModel = { id_modelo: number; nombre: string; marca: string };
export const fuelLabels = { gasolina: "Gasolina", diesel: "Diésel", hibrido: "Híbrido", electrico: "Eléctrico" } as const;
export type FuelType = keyof typeof fuelLabels;
export type VehicleRecord = {
  combustible?: FuelType | null;
  placa: string; anio?: number; color?: string; kilometraje_actual?: number; monto_garantia?: number;
  sector_estacionamiento?: string; estado?: string; id_modelo: number; id_sucursal: number;
  id_categoria: number; id_seguro?: number; imagen_url?: string;
};
export type Rate = { id_tarifa: number; placa: string; precio_dia: number; precio_semana?: number; precio_mes?: number; fecha_desde?: string; fecha_hasta?: string };
export type Extra = { id_extra: number; nombre: string; precio: number };
export type Client = {
  id_cliente: number; nombres: string; apellido_paterno: string; apellido_materno?: string;
  numero_documento?: string; telefono?: string; email?: string; tipo_cliente: "persona" | "empresa";
  fecha_nacimiento?: string; numero_licencia?: string; vencimiento_licencia?: string; estado?: string; id_empresa?: number;
};
export type Reservation = {
  id_reserva: number; fecha_reserva: string; fecha_fin?: string; canal: "web" | "telefono" | "mostrador";
  estado: string; terminos_aceptados: boolean; costo_total: number; precio_aplicado: number;
  id_cliente: number; id_categoria: number; placa?: string;
};
export type Payment = { id_pago: number; tipo_pago?: string; fecha_pago: string; metodo_pago?: string; concepto?: string; monto: number; id_reserva: number; id_usuario: number };
