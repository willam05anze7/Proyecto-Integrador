import { getConfiguration } from "./configuration.service";
import { readStored, saveStored } from "./browser-storage";
import { fleetRequest, getPublicVehicle, getPublicVehicles } from "./vehicle.service";
import { models, vehicles } from "../mocks/catalog";
import type { Branch, Category, VehicleModel, VehicleRecord } from "../models/demo";
import type { Seguro, SucursalHorario, Extra } from "../models/schema";
import type { PublicVehicle } from "../models/vehicle";
import { getAccessories, getInsurance } from "./vehicle-extras.service";
import { requestJson } from "./auth.service";

export const USE_MOCKS = process.env.NEXT_PUBLIC_USE_MOCKS !== "false";
export type CatalogVehicle = Omit<PublicVehicle, "marca" | "modelo" | "categoria" | "sucursal" | "disponibilidad_verificada"> & {
  model: VehicleModel; branch: Pick<Branch, "id_sucursal" | "nombre">;
  category: Pick<Category, "id_categoria" | "nombre">;
  estado?: string; monto_garantia?: number; accessories?: string[]; seguro?: Seguro[];
};

export async function getCatalogOptions() {
  if (!USE_MOCKS) {
    const [options, pricing] = await Promise.all([
      fleetRequest("/catalog/options"),
      requestJson("/api/pricing/options", { cache: "no-store" }),
    ]) as [unknown, unknown];
    if (typeof options !== "object" || options === null || typeof pricing !== "object" || pricing === null) {
      throw new Error("invalidCatalogOptions");
    }
    const catalog = options as {
      branches: (Branch & { horarios: SucursalHorario[] })[];
      categories: Pick<Category, "id_categoria" | "nombre">[];
    };
    const rates = pricing as { extras?: Extra[]; mileage_plans?: unknown[] };
    if (!Array.isArray(rates.extras) || !Array.isArray(rates.mileage_plans)) throw new Error("invalidPricingOptions");
    return {
      ...catalog,
      hours: catalog.branches.flatMap((branch) => branch.horarios),
      extras: rates.extras,
      mileagePlans: rates.mileage_plans,
    };
  }
  return {
    branches: getConfiguration("branches"), categories: getConfiguration("categories"),
    hours: getConfiguration("hours"), extras: getConfiguration("extras"), mileagePlans: [],
  };
}

export const fleetKey = "auto-card.v2.fleet";
export function getDemoFleet() {
  return readStored(fleetKey, vehicles);
}

export function updateDemoVehicle(vehicle: VehicleRecord) {
  saveStored(fleetKey, [...getDemoFleet().filter(({ placa }) => placa !== vehicle.placa), vehicle]);
}

export async function getVehicles(filters?: URLSearchParams): Promise<CatalogVehicle[]> {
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
  return (await getPublicVehicles(filters)).map(publicView);
}

function publicView(vehicle: PublicVehicle): CatalogVehicle {
  return {
    ...vehicle,
    model: { id_modelo: vehicle.id_modelo, marca: vehicle.marca, nombre_modelo: vehicle.modelo },
    branch: { id_sucursal: vehicle.id_sucursal, nombre: vehicle.sucursal },
    category: { id_categoria: vehicle.id_categoria, nombre: vehicle.categoria },
  };
}

export async function getVehicleByPlate(plate: string) {
  if (!USE_MOCKS) {
    const row = await getPublicVehicle(plate);
    return row && publicView(row);
  }
  return (await getVehicles()).find(({ placa }) => placa === plate);
}
