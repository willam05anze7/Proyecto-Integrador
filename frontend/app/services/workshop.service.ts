import { workshops } from "../mocks/operations";
import { readStored, saveStored } from "./browser-storage";
import { getDemoFleet } from "./catalog.service";

type Maintenance = {
  id_mantenimiento: number; placa: string; id_taller: number; fecha_programada?: string;
  tipo_mantenimiento?: string; kilometraje_ingreso?: number; costo_estimado?: number;
  costo_total?: number; observaciones?: string;
};
const maintenanceKey = "auto-card.maintenance";

export async function getWorkshopData() {
  const maintenance = readStored<Maintenance[]>(maintenanceKey, []);
  return { vehicles: getDemoFleet(), workshops, maintenance };
}

export async function recordMaintenance(record: Omit<Maintenance, "id_mantenimiento">) {
  const { maintenance } = await getWorkshopData();
  const id = Math.max(0, ...maintenance.map(({ id_mantenimiento }) => id_mantenimiento)) + 1;
  saveStored(maintenanceKey, [...maintenance, { ...record, id_mantenimiento: id }]);
}
