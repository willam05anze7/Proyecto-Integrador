import { getConfiguration } from "./configuration.service";
import { canAccess, demoRoleIds, roles, type Module, type Role } from "../../lib/permissions";
import type { VehicleRecord } from "../models/demo";
import { models } from "../mocks/catalog";
import { rentals, workshops } from "../mocks/operations";
import { readStored, saveStored } from "./browser-storage";
import { getDemoFleet, updateDemoVehicle, USE_MOCKS } from "./catalog.service";
import { getClients, getIncidents, getPayments, getReservationDates, getReservations } from "./rental.service";
import { getReceivables } from "./finance.service";
import { listManagedUsers } from "./auth.service";
import { createVehicle, updateVehicle, getVehicles } from "./vehicle.service";
import type { VehicleSurcharges } from "../models/vehicle";

const employeesKey = "auto-card.employees";
const staffRoles = (Object.keys(roles) as Role[]).filter((role) => role !== "customer");
const demoEmployees: { id_usuario: number; nombre: string; usuario: string; id_rol: number; id_sucursal: number }[] = staffRoles.map((role) => ({
  id_usuario: demoRoleIds[role], nombre: roles[role], usuario: `demo-${demoRoleIds[role]}`, id_rol: demoRoleIds[role], id_sucursal: 1,
}));

export async function storeVehicle(
  input: Omit<VehicleRecord, "id_vehiculo"> & { id_vehiculo?: number; recargos?: VehicleSurcharges },
  operation: "create" | "edit",
) {
  if (!USE_MOCKS) {
    const { id_vehiculo, estado, imagen_url, ...values } = input;
    void estado;
    void imagen_url;
    if (operation === "create") return createVehicle(values);
    if (!id_vehiculo) throw new Error("unavailable");
    return updateVehicle(id_vehiculo, values);
  }
  const fleet = getDemoFleet();
  const exists = fleet.some(({ placa }) => placa === input.placa);
  if (operation === "create" && exists) throw new Error("duplicatePlate");
  if (operation === "edit" && !exists) throw new Error("unavailable");
  const id_vehiculo = operation === "edit" && input.id_vehiculo
    ? input.id_vehiculo
    : Math.max(0, ...fleet.map(({ id_vehiculo }) => id_vehiculo)) + 1;
  const { recargos, ...demo } = input;
  void recargos;
  updateDemoVehicle({ ...demo, id_vehiculo });
}

export function getFleetOptions() {
  return { branches: getConfiguration("branches"), categories: getConfiguration("categories"), models };
}

export async function getEmployees() {
  if (!USE_MOCKS) return listManagedUsers();
  return readStored(employeesKey, demoEmployees);
}

export async function storeEmployee(employee: Omit<(typeof demoEmployees)[number], "id_usuario">) {
  if (!USE_MOCKS) throw new Error("servicePending");
  const current = await getEmployees();
  if (current.some(({ usuario }) => usuario === employee.usuario)) throw new Error("duplicateAccount");
  const id_usuario = Math.max(0, ...current.map((item) => item.id_usuario)) + 1;
  saveStored(employeesKey, [...current, { ...employee, id_usuario }]);
}

export async function getPanelData(role: Role, module: Module) {
  if (!canAccess(role, module)) throw new Error("denied");
  if (!USE_MOCKS) {
    if (module === "employees") return listManagedUsers();
    if (module === "fleet") return getVehicles();
    throw new Error("servicePending");
  }
  const readings: Partial<Record<Module, () => Promise<object[]>>> = {
    employees: getEmployees,
    fleet: async () => getDemoFleet(),
    clients: getClients, incidents: getIncidents, reservations: getReservations, billing: getPayments,
    availability: async () => getDemoFleet().filter((item) => item.estado === "disponible"),
    handover: async () => (await getReservations()).filter((item) => item.estado === "confirmada"),
    returns: async () => rentals, cleaning: getCleaningQueue,
    workshop: async () => workshops, receivables: getReceivables,
  };
  return (await readings[module]?.()) ?? [];
}

async function getCleaningQueue() {
  const reservations = await getReservations();
  const queue = getDemoFleet().filter(({ estado }) => estado === "en limpieza");
  const projected = await Promise.all(queue.map(async (vehicle) => {
    const future = reservations.filter(({ placa, estado }) => placa === vehicle.placa && estado === "confirmada");
    const dates = await Promise.all(future.map(({ id_reserva }) => getReservationDates(id_reserva)));
    const next = dates.flatMap((item) => item?.pickup && new Date(`${item.pickup}-04:00`).getTime() >= Date.now() ? [item.pickup] : []).sort()[0];
    return { ...vehicle, nextPickup: next };
  }));
  return projected.sort((first, second) => (first.nextPickup ?? "~").localeCompare(second.nextPickup ?? "~"));
}
