import { getConfiguration } from "./configuration.service";
import { readStored, saveStored } from "./browser-storage";
import { getVehicles as getApiVehicles } from "./vehicle.service";
import { accessories, models, vehicleAccessories, vehicles } from "../mocks/catalog";
import type { Branch, Category, Rate, VehicleModel, VehicleRecord } from "../models/demo";

export const USE_MOCKS = process.env.NEXT_PUBLIC_USE_MOCKS !== "false";
export type CatalogVehicle = VehicleRecord & {
  model: VehicleModel; branch: Branch; category: Category; rate?: Rate; accessories: string[];
};

export async function getCatalogOptions() {
  if (!USE_MOCKS) throw new Error("servicePending");
  return { branches: getConfiguration("branches"), categories: getConfiguration("categories"), hours: getConfiguration("hours"), extras: getConfiguration("extras") };
}

export const fleetKey = "auto-card.fleet";
export function getDemoFleet() {
  return readStored(fleetKey, vehicles).map((vehicle) => {
    if (vehicle.combustible !== undefined) return vehicle;
    const original = vehicles.find(({ placa, id_modelo }) => placa === vehicle.placa && id_modelo === vehicle.id_modelo);
    return { ...vehicle, combustible: original?.combustible };
  });
}

export function updateDemoVehicle(vehicle: VehicleRecord) {
  saveStored(fleetKey, [...getDemoFleet().filter(({ placa }) => placa !== vehicle.placa), vehicle]);
}

export async function getVehicles(): Promise<CatalogVehicle[]> {
  if (USE_MOCKS) return getDemoFleet().flatMap((vehicle) => {
    const model = models.find((item) => item.id_modelo === vehicle.id_modelo);
    const branch = getConfiguration("branches").find((item) => item.id_sucursal === vehicle.id_sucursal);
    const category = getConfiguration("categories").find((item) => item.id_categoria === vehicle.id_categoria);
    if (!model || !branch || !category) return [];
    const linked = vehicleAccessories.filter((item) => item.placa === vehicle.placa);
    const names = accessories.filter((item) => linked.some((link) => link.id_accesorio === item.id_accesorio));
    return [{ ...vehicle, model, branch, category, rate: getConfiguration("rates").find((item) => item.placa === vehicle.placa), accessories: names.map(({ nombre }) => nombre) }];
  });
  return (await getApiVehicles()).map((vehicle) => ({
    ...vehicle,
    anio: vehicle.anio ?? undefined,
    color: vehicle.color ?? undefined,
    kilometraje_actual: vehicle.kilometraje_actual ?? undefined,
    monto_garantia: vehicle.monto_garantia ?? undefined,
    sector_estacionamiento: vehicle.sector_estacionamiento ?? undefined,
    estado: vehicle.estado ?? undefined,
    id_seguro: vehicle.id_seguro ?? undefined,
    imagen_url: vehicle.imagen_url ?? undefined,
    model: { id_modelo: vehicle.id_modelo, nombre: vehicle.modelo, marca: vehicle.marca },
    branch: { id_sucursal: vehicle.id_sucursal, nombre: vehicle.sucursal },
    category: { id_categoria: vehicle.id_categoria, nombre: vehicle.categoria },
    accessories: [],
  }));
}

export async function getVehicleByPlate(plate: string) {
  return (await getVehicles()).find(({ placa }) => placa === plate);
}
