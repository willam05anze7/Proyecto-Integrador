import type { Categoria, Sucursal, SucursalHorario, SucursalTelefono } from "../models/schema";
import { AuthApiError, requestJson } from "./auth.service";
import type { Configuration } from "./configuration.service";

type Branch = Sucursal & { telefonos: SucursalTelefono[]; horarios: SucursalHorario[] };
export type RealConfiguration = "branches" | "phones" | "hours" | "categories";
export type ConfigurationValues = Record<string, string | number | boolean | null | undefined>;
export type ConfigurationCollection = { rows: object[]; branches: Branch[] };
const pageSize = 100;

export function isRealConfiguration(group: Configuration): group is RealConfiguration {
  return group === "branches" || group === "phones" || group === "hours" || group === "categories";
}

async function pages<T>(name: string, valid: (row: unknown) => row is T, search = "") {
  const entries: T[] = [];
  for (let offset = 0; ; offset += pageSize) {
    const query = new URLSearchParams({ limit: String(pageSize), offset: String(offset) });
    if (search) query.set("q", search);
    const payload = await requestJson(`/api/configuration/${name}?${query}`, { cache: "no-store" });
    if (!Array.isArray(payload) || !payload.every(valid)) {
      throw new AuthApiError("El servicio devolvió una configuración inválida.", 502);
    }
    entries.push(...payload);
    if (payload.length < pageSize) return entries;
  }
}

function record(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null;
}

function isBranch(value: unknown): value is Branch {
  return record(value) && Number.isInteger(value.id_sucursal) &&
    typeof value.nombre === "string" && typeof value.direccion === "string" &&
    (value.horario_atencion === null || typeof value.horario_atencion === "string") &&
    Array.isArray(value.telefonos) && value.telefonos.every((phone: unknown) =>
      record(phone) && Number.isInteger(phone.id_telefono) &&
      phone.id_sucursal === value.id_sucursal && typeof phone.telefono === "string") &&
    Array.isArray(value.horarios) && value.horarios.every((hour: unknown) =>
      record(hour) && Number.isInteger(hour.id_horario) && hour.id_sucursal === value.id_sucursal &&
      Number.isInteger(hour.dia_semana) && typeof hour.cerrado === "boolean" &&
      (hour.hora_apertura === null || typeof hour.hora_apertura === "string") &&
      (hour.hora_cierre === null || typeof hour.hora_cierre === "string"));
}

function isCategory(value: unknown): value is Categoria {
  return record(value) && Number.isInteger(value.id_categoria) &&
    typeof value.nombre === "string" && Number.isInteger(value.experiencia_minima_anos);
}

export async function loadConfiguration(group: RealConfiguration, search = ""): Promise<ConfigurationCollection> {
  if (group === "categories") return { rows: await pages("categories", isCategory), branches: [] };
  const branches = await pages("branches", isBranch, group === "branches" ? search : "");
  if (group === "branches") return { rows: branches, branches };
  if (group === "phones") return { rows: branches.flatMap((branch) => branch.telefonos), branches };
  return { rows: branches.flatMap((branch) => branch.horarios), branches };
}

export async function saveRemoteConfiguration(
  group: RealConfiguration, source: ConfigurationCollection,
  values: ConfigurationValues, id?: number,
) {
  if (group === "hours") return updateSchedule(source, Number(values.id_sucursal), id, values);
  if (group === "phones") {
    const parent = Number(values.id_sucursal);
    const base = `branches/${parent}/phones`;
    return write(id === undefined ? base : `${base}/${id}`, id === undefined ? "POST" : "PATCH",
      { telefono: values.telefono });
  }
  const body = group === "branches" ? { nombre: values.nombre, direccion: values.direccion }
    : { nombre: values.nombre, experiencia_minima_anos: values.experiencia_minima_anos };
  return write(id === undefined ? group : `${group}/${id}`, id === undefined ? "POST" : "PATCH", body);
}

export async function removeRemoteConfiguration(
  group: RealConfiguration, source: ConfigurationCollection, row: object, id: number,
) {
  const parent = Number(Reflect.get(row, "id_sucursal"));
  if (group === "hours") return updateSchedule(source, parent, id);
  if (group === "phones") return write(`branches/${parent}/phones/${id}`, "DELETE");
  throw new AuthApiError("La operación de configuración no está disponible.", 405);
}

async function updateSchedule(
  source: ConfigurationCollection, parent: number, id?: number, values?: ConfigurationValues,
) {
  const branch = source.branches.find((candidate) => candidate.id_sucursal === parent);
  if (!branch || (id !== undefined && !branch.horarios.some((row) => row.id_horario === id))) {
    throw new AuthApiError("Vuelve a consultar la sucursal.", 409);
  }
  const revision = branch.horarios.map((row) => row.id_horario).sort((a, b) => a - b);
  const horarios: Omit<SucursalHorario, "id_horario" | "id_sucursal">[] = branch.horarios
    .filter((row) => row.id_horario !== id)
    .map(({ dia_semana, hora_apertura, hora_cierre, cerrado }) => ({ dia_semana, hora_apertura, hora_cierre, cerrado }));
  if (values) {
    const cerrado = values.cerrado === true;
    horarios.push({
      dia_semana: Number(values.dia_semana), cerrado,
      hora_apertura: cerrado ? null : String(values.hora_apertura ?? ""),
      hora_cierre: cerrado ? null : String(values.hora_cierre ?? ""),
    });
  }
  if (new Set(horarios.map((row) => row.dia_semana)).size !== horarios.length) {
    throw new Error("Solo se admite un horario por día.");
  }
  return write(`branches/${parent}/schedules`, "PUT", { revision, horarios });
}

async function write(path: string, method: "POST" | "PATCH" | "PUT" | "DELETE", values?: object) {
  await requestJson(`/api/configuration/${path}`, {
    method, body: values ? JSON.stringify(values) : undefined,
  });
}
