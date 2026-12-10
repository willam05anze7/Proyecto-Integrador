import type {
  Alquiler,
  Categoria,
  Cliente,
  Devolucion,
  Extra as ExtraTable,
  Factura,
  Incidente,
  Mantenimiento,
  Modelo,
  Pago,
  Reserva,
  Seguro,
  Sucursal,
  SucursalHorario,
  Vehiculo,
} from "./schema";

/** Vistas de demostración: parten del tipo de tabla y agregan solo datos de unión para la interfaz. */
export type Branch = Sucursal;
export type BranchHours = SucursalHorario;
export type Category = Categoria;
export type VehicleModel = Modelo;
export type VehicleRecord = Vehiculo;
export type Extra = ExtraTable;
export type Client = Cliente;
export type Reservation = Reserva & { anticipo_requerido?: number };
export type Payment = Pago;
export type Incident = Incidente;
export type Rental = Alquiler;
export type ReturnRecord = Devolucion;
export type Maintenance = Mantenimiento;
export type Invoice = Factura;
export type Insurance = Seguro;

export type ReservationView = Reservation & { placa: string };
export type IncidentView = Incidente & { placa: string };
export type MaintenanceView = Mantenimiento & { placa: string };

export const fuelLabels: Record<Vehiculo["tipo_combustible"], string> = {
  gasolina: "Gasolina",
  diesel: "Diésel",
  hibrido: "Híbrido",
  electrico: "Eléctrico",
};
export type FuelType = Vehiculo["tipo_combustible"];

export const transmissionLabels: Record<Vehiculo["transmision"], string> = {
  manual: "Manual",
  automatica: "Automática",
};
export type Transmission = Vehiculo["transmision"];
