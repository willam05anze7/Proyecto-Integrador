import { demoChargeRates, type ReturnRates } from "../../lib/return-charges";
import { branches, categories, extras, hours, rates } from "../mocks/catalog";
import { readStored, saveStored } from "./browser-storage";

const configuration = { branches, categories, hours, rates, extras };
export type Configuration = keyof typeof configuration;
type Row<Key extends Configuration> = (typeof configuration)[Key][number];

export const recordIds = {
  branches: "id_sucursal", categories: "id_categoria", hours: "id_horario",
  rates: "id_tarifa", extras: "id_extra",
} as const;

function configurationKey(key: Configuration) { return `auto-card.configuration.${key}`; }

export function getConfiguration<Key extends Configuration>(key: Key) {
  return readStored(configurationKey(key), configuration[key]) as Row<Key>[];
}

export function updateConfiguration<Key extends Configuration>(key: Key, id: number, changes: Partial<Row<Key>>) {
  const expected = recordIds[key];
  const collection = getConfiguration(key);
  if (!collection.some((row) => Reflect.get(row, expected) === id)) throw new Error("servicePending");
  const updated = collection.map((row) => Reflect.get(row, expected) === id ? { ...row, ...changes } : row);
  saveStored(configurationKey(key), updated);
}

const chargeRatesKey = "auto-card.return-charge-rates";
export const getChargeRates = () => readStored(chargeRatesKey, demoChargeRates);

export function saveChargeRates(rates: ReturnRates) {
  if (Object.values(rates).some((value) => !Number.isFinite(value) || value < 0)) throw new Error("invalidRate");
  saveStored(chargeRatesKey, rates);
}
