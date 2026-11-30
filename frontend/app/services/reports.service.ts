import { formatMoney, TIME_ZONE } from "../../lib/format";
import { getVehicles } from "./catalog.service";
import { getReceivables } from "./finance.service";
import { getHandoverHistory, getLateReturns } from "./handover.service";
import { getClients, getPayments, getReservations } from "./rental.service";
import { getWorkshopData } from "./workshop.service";

type Row = { label: string; value: string | number; detail?: string };
export type ReportGroup = { name: string; rows: Row[] };
const counts = (labels: string[]) => Array.from(new Set(labels), (label) => ({ label, value: labels.filter((value) => value === label).length }));
const sum = (values: { monto: number }[]) => values.reduce((total, item) => total + item.monto, 0);

function monthKey(date: Date) {
  return date.toLocaleDateString("sv-SE", { timeZone: TIME_ZONE, year: "numeric", month: "2-digit" }).slice(0, 7);
}

export async function getDecisionReports() {
  const [vehicles, reservations, payments, clients, receivables, late, workshop] = await Promise.all([
    getVehicles(), getReservations(), getPayments(), getClients(), getReceivables(), getLateReturns(), getWorkshopData(),
  ]);
  const history = getHandoverHistory();
  const income = payments.filter(({ tipo_pago }) => tipo_pago !== "garantía");
  const guarantees = payments.filter(({ tipo_pago }) => tipo_pago === "garantía");
  const current = monthKey(new Date());
  const [year, month] = current.split("-").map(Number);
  const previous = monthKey(new Date(Date.UTC(year, month - 2, 15)));
  const gross = (key: string) => sum(income.filter(({ fecha_pago }) => monthKey(new Date(fecha_pago)) === key));
  const open = history.rentals.filter(({ id_alquiler }) => !history.returns.some((item) => item.id_alquiler === id_alquiler));
  const rentalReservations = new Set(history.rentals.map(({ id_reserva }) => id_reserva));
  const expenses = (plate: string) => workshop.maintenance.filter(({ placa }) => placa === plate)
    .reduce((total, item) => total + (item.costo_total ?? 0), 0);
  const vehicleRevenue = (ids: number[]) => sum(income.filter(({ id_reserva }) => ids.includes(id_reserva)));
  const bookedIds = (plate: string) => reservations.filter(({ placa }) => placa === plate).map(({ id_reserva }) => id_reserva);
  const ranking = vehicles.map((vehicle) => {
    const ids = bookedIds(vehicle.placa);
    const rentals = ids.filter((id) => rentalReservations.has(id)).length;
    return { label: `${vehicle.model.marca} ${vehicle.model.nombre} · ${vehicle.placa}`, value: rentals,
      detail: `${formatMoney(vehicleRevenue(ids))} / ${formatMoney(expenses(vehicle.placa))}` };
  }).sort((first, second) => second.value - first.value);
  const months = Array.from(new Set([current, previous, ...payments.map(({ fecha_pago }) => monthKey(new Date(fecha_pago)))]))
    .sort().reverse().map((key) => ({ label: key, value: gross(key),
      detail: formatMoney(sum(guarantees.filter(({ fecha_pago }) => monthKey(new Date(fecha_pago)) === key))) }));
  const openReservations = new Set(open.map(({ id_reserva }) => id_reserva));
  const openPlates = new Set(reservations.filter(({ id_reserva }) => openReservations.has(id_reserva)).map(({ placa }) => placa));
  const occupation = Array.from(new Set(vehicles.map(({ branch, category }) => `${branch.nombre} · ${category.nombre}`)), (label) => {
    const group = vehicles.filter(({ branch, category }) => `${branch.nombre} · ${category.nombre}` === label);
    return { label, value: `${group.filter(({ placa }) => openPlates.has(placa)).length} / ${group.length}` };
  });
  const frequent = clients.map((item) => {
    const own = reservations.filter(({ id_cliente }) => id_cliente === item.id_cliente).map(({ id_reserva }) => id_reserva);
    return { label: `${item.nombres} ${item.apellido_paterno}`, value: own.filter((id) => rentalReservations.has(id)).length, detail: formatMoney(vehicleRevenue(own)) };
  }).sort((first, second) => second.value - first.value);
  const aging = receivables.reduce((total, item) => total + item.balance, 0);

  const groups: ReportGroup[] = [
    { name: "Vehículos por estado", rows: counts(vehicles.map(({ estado }) => estado ?? "No disponible")) },
    { name: "Alquileres por vehículo · ingresos / mantenimiento", rows: ranking },
    { name: "Resumen mensual · ingresos / garantías", rows: months.map(({ label, value, detail }) => ({ label, value: formatMoney(value), detail })) },
    { name: "Ocupación por sucursal y categoría", rows: occupation },
    { name: "Clientes frecuentes y empresas", rows: frequent },
    { name: "Gasto de mantenimiento · estimado / cobrado", rows: workshop.maintenance.map((item) => ({
      label: `${item.placa} · ${item.fecha_programada ?? ""}`,
      value: formatMoney(item.costo_estimado ?? 0), detail: formatMoney(item.costo_total ?? 0),
    })) },
    { name: "Alertas", rows: [{ label: "Devoluciones atrasadas", value: late.length }, { label: "Cuentas por cobrar", value: formatMoney(aging) }] },
  ];
  return {
    groups,
    months,
    metrics: [
      { label: "Ingresos del mes", value: formatMoney(gross(current)), detail: formatMoney(gross(previous)) },
      { label: "Alquileres en curso", value: open.length },
      { label: "Ocupación de la flota", value: `${vehicles.length ? Math.round(openPlates.size / vehicles.length * 100) : 0}%` },
      { label: "Devoluciones atrasadas", value: late.length },
      { label: "Cuentas por cobrar", value: formatMoney(aging) },
    ] as Row[],
  };
}
