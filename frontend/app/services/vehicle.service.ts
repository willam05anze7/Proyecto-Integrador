import { AuthApiError, requestJson } from "./auth.service";
import type { FleetVehicle, PublicVehicle, VehicleInput, VehicleSurchargesVersion } from "../models/vehicle";
import type { Modelo, Sucursal, Categoria } from "../models/schema";

export function fleetRequest(path: string, method = "GET", body?: object | FormData) {
  return requestJson(`/api/fleet${path}`, {
    method, cache: "no-store", body: body instanceof FormData ? body : body === undefined ? undefined : JSON.stringify(body),
  });
}

function isVehicle(value: unknown): value is PublicVehicle {
  if (typeof value !== "object" || value === null) return false;
  const row = value as Record<string, unknown>;
  return ["id_vehiculo", "id_modelo", "id_sucursal", "id_categoria", "anio", "tarifa_dia", "tarifa_semana", "tarifa_mes"]
    .every((key) => typeof row[key] === "number") &&
    ["placa", "marca", "modelo", "categoria", "sucursal", "tipo_combustible", "transmision"]
      .every((key) => typeof row[key] === "string") &&
    (row.imagen_url === null || typeof row.imagen_url === "string") && row.disponibilidad_verificada === false;
}

export async function fleetPages<T>(path: string, filters = new URLSearchParams()): Promise<T[]> {
  const result: T[] = [];
  for (let offset = 0; ; offset += 100) {
    const query = new URLSearchParams(filters);
    query.set("offset", String(offset));
    query.set("limit", "100");
    const page = await fleetRequest(`${path}?${query}`);
    if (!Array.isArray(page)) throw new AuthApiError("El servicio devolvió datos de flota inválidos.", 502);
    result.push(...page);
    if (page.length < 100) return result;
  }
}

export async function getVehicles(filters?: URLSearchParams): Promise<(FleetVehicle | PublicVehicle)[]> {
  const rows = await fleetPages<unknown>("/vehicles", filters);
  if (!rows.every(isVehicle)) throw new AuthApiError("El servicio devolvió datos de flota inválidos.", 502);
  return rows;
}

export async function getPublicVehicles(filters?: URLSearchParams): Promise<PublicVehicle[]> {
  const rows = await fleetPages<unknown>("/catalog/vehicles", filters);
  if (!rows.every(isVehicle)) throw new AuthApiError("El servicio devolvió datos de flota inválidos.", 502);
  return rows;
}

export async function getPublicVehicle(plate: string): Promise<PublicVehicle | undefined> {
  try {
    const row = await fleetRequest(`/catalog/vehicles/by-plate/${encodeURIComponent(plate)}`);
    if (!isVehicle(row)) throw new AuthApiError("El servicio devolvió datos de flota inválidos.", 502);
    return row;
  } catch (error) {
    if (error instanceof AuthApiError && error.status === 404) return undefined;
    throw error;
  }
}

export type FleetOptions = {
  branches: Pick<Sucursal, "id_sucursal" | "nombre">[];
  categories: Pick<Categoria, "id_categoria" | "nombre">[];
  models: Modelo[];
};

export async function getRemoteFleetOptions(): Promise<FleetOptions> {
  return await fleetRequest("/vehicles/options") as FleetOptions;
}

export async function createVehicle(vehicle: VehicleInput): Promise<FleetVehicle> {
  const payload = await fleetRequest("/vehicles", "POST", vehicle);
  if (!isVehicle(payload)) throw new AuthApiError("El servicio devolvió datos de flota inválidos.", 502);
  return payload as FleetVehicle;
}

export async function updateVehicle(id: number, vehicle: VehicleInput): Promise<FleetVehicle> {
  const { placa, id_sucursal, ...values } = vehicle;
  void placa;
  void id_sucursal;
  const payload = await fleetRequest(`/vehicles/${id}`, "PATCH", values);
  if (!isVehicle(payload)) throw new AuthApiError("El servicio devolvió datos de flota inválidos.", 502);
  return payload as FleetVehicle;
}

const amount = /^(?:0|[1-9]\d{0,7})(?:\.\d{1,2})?$/;

export async function getVehicleSurcharges(id: number): Promise<VehicleSurchargesVersion | null> {
  const value = await fleetRequest(`/vehicles/${id}/surcharges`);
  if (value === null) return null;
  const row = value as Partial<VehicleSurchargesVersion>;
  if (!row || typeof row.version !== "number" || !Number.isInteger(row.horas_atraso_dia_completo) ||
      ![row.recargo_diario_joven, row.cargo_llenado, row.recargo_atraso_hora].every((item) => typeof item === "string" && amount.test(item))) {
    throw new AuthApiError("El servicio devolvió recargos inválidos.", 502);
  }
  return row as VehicleSurchargesVersion;
}

export async function uploadVehicleImage(id: number, image: File): Promise<void> {
  const body = new FormData();
  body.append("file", image);
  await fleetRequest(`/vehicles/id/${id}/image`, "POST", body);
}
