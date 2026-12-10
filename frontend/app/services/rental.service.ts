import { saveDraft } from "./drafts.service";
import { advanceExpiresAt, advanceIsExpired, calculateAdvance, demoBookingAdvance } from "../../lib/advance";
import { clients, incidents, payments, reservations } from "../mocks/operations";
import type { Client, Incident, IncidentView, Payment, Reservation, ReservationView } from "../models/demo";
import { readStored, saveStored } from "./browser-storage";
import { getDemoFleet, USE_MOCKS } from "./catalog.service";
import { readLocalDateTime } from "../../lib/format";

const reservationKey = "auto-card.v2.reservations";
const deadlineKey = "auto-card.v2.advance-deadlines";
const extrasKey = "auto-card.v2.reservation-extras";
const paymentKey = "auto-card.v2.payments";
const clientKey = "auto-card.v2.clients";
const incidentKey = "auto-card.v2.incidents";

type Dates = { pickup: string; dropoff: string };
type Extras = { id_extra: number; cantidad: number }[];

function requireDemo() {
  if (!USE_MOCKS) throw new Error("servicePending");
}

function plateOf(idVehiculo: number) {
  return getDemoFleet().find(({ id_vehiculo }) => id_vehiculo === idVehiculo)?.placa ?? "";
}

function reservationView(reservation: Reservation): ReservationView {
  return { ...reservation, placa: plateOf(reservation.id_vehiculo) };
}

function incidentView(incident: Incident): IncidentView {
  return { ...incident, placa: plateOf(incident.id_vehiculo) };
}

export async function getClients() {
  requireDemo();
  return readStored<Client[]>(clientKey, clients);
}

export async function saveClient(input: Client) {
  const current = await getClients();
  const duplicate = current.some((client) => client.id_cliente !== input.id_cliente && input.numero_documento && client.numero_documento === input.numero_documento);
  if (duplicate) throw new Error("duplicateClient");
  const id = input.id_cliente || Math.max(0, ...current.map(({ id_cliente }) => id_cliente)) + 1;
  saveStored(clientKey, [...current.filter(({ id_cliente }) => id_cliente !== id), { ...input, id_cliente: id }]);
  return id;
}

export async function getReservations(): Promise<ReservationView[]> {
  requireDemo();
  const deadlines = readStored<Record<number, number>>(deadlineKey, {});
  const current = readStored<Reservation[]>(reservationKey, reservations);
  const updated = current.map((item) => item.estado === "pendiente de adelanto" && advanceIsExpired(deadlines[item.id_reserva])
    ? { ...item, estado: "cancelada" } : item);
  if (updated.some((item, index) => item !== current[index])) saveStored(reservationKey, updated);
  return updated.map(reservationView);
}

export async function getReservationDates(id: number) {
  requireDemo();
  const reservation = readStored<Reservation[]>(reservationKey, reservations).find(({ id_reserva }) => id_reserva === id);
  return reservation ? { pickup: reservation.fecha_inicio, dropoff: reservation.fecha_fin } : undefined;
}

export async function isVehicleAvailable(vehicleId: number, dates: Dates, excluding?: number) {
  const current = await getReservations();
  const pickup = readLocalDateTime(dates.pickup);
  const dropoff = readLocalDateTime(dates.dropoff);
  return !current.some(({ id_reserva, id_vehiculo, estado, fecha_inicio, fecha_fin }) => id_reserva !== excluding
    && id_vehiculo === vehicleId && estado === "confirmada"
    && pickup < readLocalDateTime(fecha_fin) && dropoff > readLocalDateTime(fecha_inicio));
}

export async function createReservation(
  input: Omit<Reservation, "id_reserva" | "fecha_reserva" | "fecha_inicio" | "fecha_fin">,
  dates: Dates,
  extras: Extras,
) {
  const current = await getReservations();
  if (!(await isVehicleAvailable(input.id_vehiculo, dates))) throw new Error("unavailable");
  const id = Math.max(0, ...current.map(({ id_reserva }) => id_reserva)) + 1;
  saveStored(extrasKey, { ...readStored(extrasKey, {}), [id]: extras.map((extra) => ({ ...extra, id_reserva: id })) });
  saveStored(deadlineKey, { ...readStored(deadlineKey, {}), [id]: advanceExpiresAt() });
  saveStored(reservationKey, [...readStored<Reservation[]>(reservationKey, reservations), {
    ...input, id_reserva: id, fecha_reserva: new Date().toISOString(), anticipo_requerido: calculateAdvance(input.costo_total),
    fecha_inicio: dates.pickup, fecha_fin: dates.dropoff,
  }]);
  return id;
}

export async function changeReservation(updated: ReservationView | Reservation, dates?: Dates) {
  if (dates && !(await isVehicleAvailable(updated.id_vehiculo, dates, updated.id_reserva))) throw new Error("unavailable");
  const record = Object.fromEntries(Object.entries(updated).filter(([key]) => key !== "placa")) as unknown as Reservation;
  const changed = dates ? { ...record, fecha_inicio: dates.pickup, fecha_fin: dates.dropoff } : record;
  saveStored(reservationKey, readStored<Reservation[]>(reservationKey, reservations)
    .map((item) => item.id_reserva === updated.id_reserva ? changed : item));
}

export async function getPayments() {
  requireDemo();
  return readStored<Payment[]>(paymentKey, payments);
}

export async function recordPayment(input: Omit<Payment, "id_pago" | "fecha_pago" | "id_factura">) {
  const reservations = await getReservations();
  const reservation = reservations.find(({ id_reserva }) => id_reserva === input.id_reserva);
  if (!reservation || reservation.estado === "cancelada" || !Number.isFinite(input.monto) || input.monto <= 0) throw new Error("invalidPayment");
  if (input.tipo_pago === "adelanto") {
    if (reservation.estado !== "pendiente de adelanto") throw new Error("invalidPayment");
    if (input.monto < demoBookingAdvance(reservation)) throw new Error("advanceTooLow");
    const dates = await getReservationDates(reservation.id_reserva);
    if (!dates) throw new Error("missingDates");
    await changeReservation({ ...reservation, estado: "confirmada" }, dates);
  }
  const current = await getPayments();
  const id = Math.max(0, ...current.map(({ id_pago }) => id_pago)) + 1;
  saveStored(paymentKey, [...current, { ...input, id_pago: id, id_factura: null, fecha_pago: new Date().toISOString() }]);
}

export async function setPaymentInvoice(idPago: number, idFactura: number) {
  const current = await getPayments();
  saveStored(paymentKey, current.map((payment) => payment.id_pago === idPago ? { ...payment, id_factura: idFactura } : payment));
}

export async function getIncidents(): Promise<IncidentView[]> {
  requireDemo();
  return readStored<Incident[]>(incidentKey, incidents).map(incidentView);
}

export async function reportIncident(
  input: Pick<Incident, "id_vehiculo" | "tipo"> & Partial<Pick<Incident, "ubicacion" | "descripcion" | "monto" | "id_alquiler">>,
  photos: File[] = [],
) {
  requireDemo();
  const current = await getIncidents();
  const id = Math.max(0, ...current.map(({ id_incidente }) => id_incidente)) + 1;
  if (photos.length) await saveDraft(`incident-${id}`, photos.map((file) => ["photo", file]));
  saveStored(incidentKey, [...readStored<Incident[]>(incidentKey, incidents), {
    id_incidente: id, id_vehiculo: input.id_vehiculo, tipo: input.tipo, fecha_hora: new Date().toISOString(),
    ubicacion: input.ubicacion ?? null, descripcion: input.descripcion ?? null, monto: input.monto ?? null,
    id_alquiler: input.id_alquiler ?? null,
  }]);
  return id;
}
