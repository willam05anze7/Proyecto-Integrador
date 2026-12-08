import { getConfiguration } from "./configuration.service";
import { readStored, saveStored } from "./browser-storage";
import { getVehicles as getApiVehicles } from "./vehicle.service";
import { models, vehicles } from "../mocks/catalog";
import type { Branch, Category, VehicleModel, VehicleRecord } from "../models/demo";
import type { Seguro } from "../models/schema";
import { getAccessories, getInsurance } from "./vehicle-extras.service";

export const USE_MOCKS = process.env.NEXT_PUBLIC_USE_MOCKS !== "false";
export type CatalogVehicle = VehicleRecord & {
  model: VehicleModel; branch: Branch; category: Category; accessories: string[]; seguro: Seguro[];
};

export async function getCatalogOptions() {
  if (!USE_MOCKS) throw new Error("servicePending");
  return { branches: getConfiguration("branches"), categories: getConfiguration("categories"), hours: getConfiguration("hours"), extras: getConfiguration("extras") };
}

export const fleetKey = "auto-card.v2.fleet";
export function getDemoFleet() {
  return readStored(fleetKey, vehicles);
}

export function updateDemoVehicle(vehicle: VehicleRecord) {
  saveStored(fleetKey, [...getDemoFleet().filter(({ placa }) => placa !== vehicle.placa), vehicle]);
}

export async function getVehicles(): Promise<CatalogVehicle[]> {
  if (USE_MOCKS) {
    const insurance = getInsurance();
    const storedAccessories = getAccessories();
    return getDemoFleet().flatMap((vehicle) => {
      const model = models.find((item) => item.id_modelo === vehicle.id_modelo);
      const branch = getConfiguration("branches").find((item) => item.id_sucursal === vehicle.id_sucursal);
      const category = getConfiguration("categories").find((item) => item.id_categoria === vehicle.id_categoria);
      if (!model || !branch || !category) return [];
      const accessories = storedAccessories.filter((item) => item.id_vehiculo === vehicle.id_vehiculo).map(({ nombre_accesorio }) => nombre_accesorio);
      return [{
        ...vehicle, model, branch, category, accessories,
        seguro: insurance.filter((item) => item.id_vehiculo === vehicle.id_vehiculo),
      }];
    });
  }
  return (await getApiVehicles()).map((vehicle) => ({
    ...vehicle,
    id_vehiculo: vehicle.id_vehiculo ?? 0,
    anio: vehicle.anio ?? 0,
    color: vehicle.color ?? null,
    kilometraje_actual: vehicle.kilometraje_actual ?? 0,
    monto_garantia: vehicle.monto_garantia ?? 0,
    sector_estacionamiento: vehicle.sector_estacionamiento ?? null,
    estado: vehicle.estado ?? "disponible",
    tarifa_dia: vehicle.tarifa_dia ?? 0,
    tarifa_semana: vehicle.tarifa_semana ?? 0,
    tarifa_mes: vehicle.tarifa_mes ?? 0,
    tipo_combustible: vehicle.tipo_combustible ?? "gasolina",
    transmision: vehicle.transmision ?? "manual",
    imagen_url: vehicle.imagen_url ?? null,
    model: { id_modelo: vehicle.id_modelo, marca: vehicle.marca, nombre_modelo: vehicle.modelo },
    branch: { id_sucursal: vehicle.id_sucursal, nombre: vehicle.sucursal, direccion: "", horario_atencion: null },
    category: { id_categoria: vehicle.id_categoria, nombre: vehicle.categoria, experiencia_minima_anos: 0 },
    accessories: [],
    seguro: vehicle.seguro ?? [],
  } satisfies CatalogVehicle));
}

export async function getVehicleByPlate(plate: string) {
  return (await getVehicles()).find(({ placa }) => placa === plate);
}
