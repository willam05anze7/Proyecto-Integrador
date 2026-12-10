import type { Vehiculo } from "./schema";

export type PublicVehicle = Pick<Vehiculo, "id_vehiculo" | "placa" | "anio" | "color" |
  "tarifa_dia" | "tarifa_semana" | "tarifa_mes" | "id_modelo" | "id_sucursal" | "id_categoria" |
  "imagen_url" | "tipo_combustible" | "transmision"> & {
  marca: string; modelo: string; categoria: string; sucursal: string;
  disponibilidad_verificada: false;
};

export type FleetVehicle = PublicVehicle & Pick<Vehiculo,
  "kilometraje_actual" | "monto_garantia" | "sector_estacionamiento" | "estado">;

/** Importes que define el dueño en el vehículo (RN002, RN016, RN017). Montos como texto decimal. */
export type VehicleSurcharges = {
  recargo_diario_joven: string; cargo_llenado: string; recargo_atraso_hora: string; horas_atraso_dia_completo: number;
};
export type VehicleSurchargesVersion = VehicleSurcharges & { version: number; vigente_desde: string };
export type VehicleInput = Omit<Vehiculo, "id_vehiculo" | "estado" | "imagen_url"> & { recargos?: VehicleSurcharges };
