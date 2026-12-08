import type { Seguro, TipoCombustible, Transmision } from "./schema";

export type FleetVehicle = {
  id_vehiculo: number;
  placa: string;
  anio: number | null;
  color: string | null;
  kilometraje_actual: number | null;
  monto_garantia: number | null;
  tarifa_dia: number;
  tarifa_semana: number;
  tarifa_mes: number;
  sector_estacionamiento: string | null;
  estado: string | null;
  id_modelo: number;
  id_sucursal: number;
  id_categoria: number;
  imagen_url: string | null;
  tipo_combustible: TipoCombustible;
  transmision: Transmision;
  seguro?: Seguro[];
  marca: string;
  modelo: string;
  categoria: string;
  sucursal: string;
};

export type VehicleInput = {
  placa: string;
  anio: number;
  color: string | null;
  kilometraje_actual: number;
  monto_garantia: number;
  tarifa_dia: number;
  tarifa_semana: number;
  tarifa_mes: number;
  sector_estacionamiento: string | null;
  estado: string;
  id_modelo: number;
  id_sucursal: number;
  id_categoria: number;
  imagen_url: string | null;
  tipo_combustible: TipoCombustible;
  transmision: Transmision;
};
