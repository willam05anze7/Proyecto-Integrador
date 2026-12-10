import { transfers } from "../mocks/operations";
import type { Traslado } from "../models/schema";
import { readStored, saveStored } from "./browser-storage";
import { getDemoFleet, updateDemoVehicle } from "./catalog.service";

const key = "auto-card.v2.transfers";

export function getTransfers() {
  return readStored<Traslado[]>(key, transfers);
}

export function createTransfer(input: Omit<Traslado, "id_traslado" | "fecha_llegada" | "estado">) {
  const vehicle = getDemoFleet().find(({ id_vehiculo }) => id_vehiculo === input.id_vehiculo);
  if (!vehicle || !input.fecha_salida || input.id_sucursal_origen === input.id_sucursal_destino) throw new Error("invalidTransfer");
  const current = getTransfers();
  if (current.some((item) => item.id_vehiculo === input.id_vehiculo && item.estado === "en_traslado")) throw new Error("invalidTransfer");
  const id = Math.max(0, ...current.map(({ id_traslado }) => id_traslado)) + 1;
  saveStored(key, [...current, { ...input, id_traslado: id, fecha_llegada: null, estado: "en_traslado" }]);
  updateDemoVehicle({ ...vehicle, estado: "en traslado" });
  return id;
}

export function completeTransfer(id: number, when = new Date().toISOString()) {
  const current = getTransfers();
  const transfer = current.find((item) => item.id_traslado === id);
  if (!transfer || transfer.estado !== "en_traslado") throw new Error("invalidTransfer");
  saveStored(key, current.map((item) => item.id_traslado === id ? { ...item, estado: "completado", fecha_llegada: when } : item));
  const vehicle = getDemoFleet().find(({ id_vehiculo }) => id_vehiculo === transfer.id_vehiculo);
  if (vehicle) updateDemoVehicle({ ...vehicle, id_sucursal: transfer.id_sucursal_destino, estado: "disponible" });
}
