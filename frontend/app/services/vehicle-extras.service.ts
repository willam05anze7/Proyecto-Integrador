import { seguros, vehicleAccessories } from "../mocks/catalog";
import type { Seguro, VehiculoAccesorio } from "../models/schema";
import { readStored, saveStored } from "./browser-storage";

const insuranceKey = "auto-card.v2.insurance";
const accessoryKey = "auto-card.v2.accessories";

export const getInsurance = () => readStored<Seguro[]>(insuranceKey, seguros);
export const getAccessories = () => readStored<VehiculoAccesorio[]>(accessoryKey, vehicleAccessories);

export function getVehicleExtras(idVehiculo: number) {
  return {
    insurance: getInsurance().filter((item) => item.id_vehiculo === idVehiculo),
    accessories: getAccessories().filter((item) => item.id_vehiculo === idVehiculo),
  };
}

export function addInsurance(input: Omit<Seguro, "id_seguro">) {
  if (!input.tipo_seguro.trim() || !input.aseguradora.trim() || !input.fecha_vencimiento) throw new Error("invalidInsurance");
  const current = getInsurance();
  const id = Math.max(0, ...current.map(({ id_seguro }) => id_seguro)) + 1;
  saveStored(insuranceKey, [...current, { ...input, id_seguro: id }]);
}

export function removeInsurance(idSeguro: number) {
  saveStored(insuranceKey, getInsurance().filter(({ id_seguro }) => id_seguro !== idSeguro));
}

export function addAccessory(input: Omit<VehiculoAccesorio, "id_accesorio">) {
  if (!input.nombre_accesorio.trim()) throw new Error("invalidAccessory");
  const current = getAccessories();
  const id = Math.max(0, ...current.map(({ id_accesorio }) => id_accesorio)) + 1;
  saveStored(accessoryKey, [...current, { ...input, id_accesorio: id }]);
}

export function removeAccessory(idAccesorio: number) {
  saveStored(accessoryKey, getAccessories().filter(({ id_accesorio }) => id_accesorio !== idAccesorio));
}
