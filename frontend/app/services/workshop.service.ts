import { workshops } from "../mocks/operations";
import { readStored, saveStored } from "./browser-storage";
import { getDemoFleet } from "./catalog.service";
import type { Maintenance, MaintenanceView } from "../models/demo";

const maintenanceKey = "auto-card.v2.maintenance";

export async function getWorkshopData() {
  const vehicles = getDemoFleet();
  const maintenance: MaintenanceView[] = readStored<Maintenance[]>(maintenanceKey, []).map((item) => ({
    ...item, placa: vehicles.find(({ id_vehiculo }) => id_vehiculo === item.id_vehiculo)?.placa ?? "",
  }));
  return { vehicles, workshops, maintenance };
}

export async function recordMaintenance(record: Omit<Maintenance, "id_mantenimiento">) {
  const { maintenance } = await getWorkshopData();
  const id = Math.max(0, ...maintenance.map(({ id_mantenimiento }) => id_mantenimiento)) + 1;
  saveStored(maintenanceKey, [...readStored<Maintenance[]>(maintenanceKey, []), { ...record, id_mantenimiento: id }]);
}
