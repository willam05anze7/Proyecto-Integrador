import { demoChargeRates, type ReturnRates } from "../../lib/return-charges";
import { branches, branchPhones, categories, extras, hours, seasons } from "../mocks/catalog";
import { readStored, saveStored } from "./browser-storage";

const configuration = { branches, categories, hours, extras, seasons, phones: branchPhones };
export type Configuration = keyof typeof configuration;
type Row<Key extends Configuration> = (typeof configuration)[Key][number];

export const recordIds = {
  branches: "id_sucursal", categories: "id_categoria", hours: "id_horario",
  extras: "id_extra", seasons: "id_temporada", phones: "id_telefono",
} as const;

function configurationKey(key: Configuration) { return `auto-card.v2.configuration.${key}`; }

export function getConfiguration<Key extends Configuration>(key: Key) {
  return readStored(configurationKey(key), configuration[key]) as Row<Key>[];
}

export function updateConfiguration<Key extends Configuration>(key: Key, id: number, changes: Partial<Row<Key>>) {
  const expected = recordIds[key];
  const collection = getConfiguration(key);
  if (!collection.some((row) => Reflect.get(row, expected) === id)) throw new Error("servicePending");
  const updated = collection.map((row) => Reflect.get(row, expected) === id ? { ...row, ...changes } : row);
  validateConfiguration(key, updated);
  saveStored(configurationKey(key), updated);
}

export function createConfiguration<Key extends Configuration>(key: Key, input: Partial<Row<Key>>) {
  const expected = recordIds[key];
  const collection = getConfiguration(key);
  const id = Math.max(0, ...collection.map((row) => Number(Reflect.get(row, expected)))) + 1;
  const created = [...collection, { ...input, [expected]: id }] as Row<Key>[];
  validateConfiguration(key, created);
  saveStored(configurationKey(key), created);
  return id;
}

export function deleteConfiguration(key: Configuration, id: number) {
  const expected = recordIds[key];
  const collection = getConfiguration(key);
  if (!collection.some((row) => Reflect.get(row, expected) === id)) throw new Error("servicePending");
  saveStored(configurationKey(key), collection.filter((row) => Reflect.get(row, expected) !== id));
}

function validateConfiguration(key: Configuration, rows: readonly object[]) {
  for (const row of rows) {
    if (key === "seasons") {
      const start = String(Reflect.get(row, "fecha_inicio"));
      const end = String(Reflect.get(row, "fecha_fin"));
      const percentage = Number(Reflect.get(row, "porcentaje_incremento"));
      if (!start || !end || start > end || !Number.isFinite(percentage) || percentage < 0) throw new Error("invalidSeason");
    }
    if (key === "phones" && !String(Reflect.get(row, "telefono") ?? "").trim()) throw new Error("invalidConfiguration");
    if (key === "hours") {
      const day = Number(Reflect.get(row, "dia_semana"));
      if (!Number.isInteger(day) || day < 1 || day > 7) throw new Error("invalidConfiguration");
    }
  }
}

/** Temporada que cubre la fecha de recogida (formato YYYY-MM-DD). */
export function findSeasonForDate(value: string) {
  const day = value.slice(0, 10);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(day)) return undefined;
  return getConfiguration("seasons").find((season) => season.fecha_inicio <= day && day <= season.fecha_fin);
}

const chargeRatesKey = "auto-card.return-charge-rates";
export const getChargeRates = () => readStored(chargeRatesKey, demoChargeRates);

export function saveChargeRates(rates: ReturnRates) {
  if (Object.values(rates).some((value) => !Number.isFinite(value) || value < 0)) throw new Error("invalidRate");
  saveStored(chargeRatesKey, rates);
}
