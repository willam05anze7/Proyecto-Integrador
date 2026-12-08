import type { Vehiculo } from "./schema";

export type PublicVehicle = Pick<Vehiculo, "id_vehiculo" | "placa" | "anio" | "color" |
  "tarifa_dia" | "tarifa_semana" | "tarifa_mes" | "id_modelo" | "id_sucursal" | "id_categoria" |
  "imagen_url" | "tipo_combustible" | "transmision"> & {
  marca: string; modelo: string; categoria: string; sucursal: string;
  disponibilidad_verificada: false;
};

export type FleetVehicle = PublicVehicle & Pick<Vehiculo,
  "kilometraje_actual" | "monto_garantia" | "sector_estacionamiento" | "estado">;

export type VehicleInput = Omit<Vehiculo, "id_vehiculo" | "estado" | "imagen_url">;
