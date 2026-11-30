import { saveDraft } from "./drafts.service";
import { advanceExpiresAt, advanceIsExpired, calculateAdvance } from "../../lib/advance";
import { clients, incidents, payments, reservationDates, reservations } from "../mocks/operations";
import type { Client, Payment, Reservation } from "../models/demo";
import { readStored, saveStored } from "./browser-storage";
import { USE_MOCKS } from "./catalog.service";
import { readLocalDateTime } from "../../lib/format";

const reservationKey = "auto-card.reservations";
const scheduleKey = "auto-card.reservation-dates";
const deadlineKey = "auto-card.advance-deadlines";
const extrasKey = "auto-card.reservation-extras";
const paymentKey = "auto-card.payments";
const clientKey = "auto-card.clients";
const incidentKey = "auto-card.incidents";

type Dates = { pickup: string; dropoff: string };
type Extras = { id_extra: number; cantidad: number }[];

function requireDemo() {
  if (!USE_MOCKS) throw new Error("servicePending");
}

export async function getClients() {
  requireDemo();
  return readStored(clientKey, clients);
}

export async function saveClient(input: Client) {
  const current = await getClients();
  const duplicate = current.some((client) => client.id_cliente !== input.id_cliente && input.numero_documento && client.numero_documento === input.numero_documento);
  if (duplicate) throw new Error("duplicateClient");
  const id = input.id_cliente || Math.max(0, ...current.map(({ id_cliente }) => id_cliente)) + 1;
  saveStored(clientKey, [...current.filter(({ id_cliente }) => id_cliente !== id), { ...input, id_cliente: id }]);
  return id;
}

export async function getReservations() {
  requireDemo();
  const deadlines = readStored<Record<number, number>>(deadlineKey, {});
  const current = readStored(reservationKey, reservations);
  const updated = current.map((item) => item.estado === "pendiente de adelanto" && advanceIsExpired(deadlines[item.id_reserva])
    ? { ...item, estado: "cancelada" } : item);
  if (updated.some((item, index) => item !== current[index])) saveStored(reservationKey, updated);
  return updated;
}

export async function getReservationDates(id: number) {
  requireDemo();
  return readStored<Record<number, Dates>>(scheduleKey, reservationDates)[id];
}

export async function isVehicleAvailable(plate: string, dates: Dates, excluding?: number) {
  const current = await getReservations();
  const schedules = readStored<Record<number, Dates>>(scheduleKey, reservationDates);
  const pickup = readLocalDateTime(dates.pickup);
  const dropoff = readLocalDateTime(dates.dropoff);
  return !current.some(({ id_reserva, placa, estado }) => {
    const period = schedules[id_reserva];
    return id_reserva !== excluding && placa === plate && estado === "confirmada" && period
      && pickup < readLocalDateTime(period.dropoff) && dropoff > readLocalDateTime(period.pickup);
  });
}

export async function createReservation(input: Omit<Reservation, "id_reserva" | "fecha_reserva" | "fecha_fin">, dates: Dates, extras: Extras) {
  const current = await getReservations();
  if (input.placa && !(await isVehicleAvailable(input.placa, dates))) throw new Error("unavailable");
  const id = Math.max(0, ...current.map(({ id_reserva }) => id_reserva)) + 1;
  saveStored(scheduleKey, { ...readStored(scheduleKey, reservationDates), [id]: dates });
  saveStored(extrasKey, { ...readStored(extrasKey, {}), [id]: extras.map((extra) => ({ ...extra, id_reserva: id })) });
  saveStored(deadlineKey, { ...readStored(deadlineKey, {}), [id]: advanceExpiresAt() });
  saveStored(reservationKey, [...current, { ...input, id_reserva: id, fecha_reserva: dates.pickup.slice(0, 10), fecha_fin: dates.dropoff.slice(0, 10) }]);
  return id;
}

export async function changeReservation(updated: Reservation, dates?: Dates) {
  const current = await getReservations();
  if (dates && updated.placa && !(await isVehicleAvailable(updated.placa, dates, updated.id_reserva))) throw new Error("unavailable");
  if (dates) saveStored(scheduleKey, { ...readStored(scheduleKey, reservationDates), [updated.id_reserva]: dates });
  const changed = dates ? { ...updated, fecha_reserva: dates.pickup.slice(0, 10), fecha_fin: dates.dropoff.slice(0, 10) } : updated;
  saveStored(reservationKey, current.map((item) => item.id_reserva === updated.id_reserva ? changed : item));
}

export async function getPayments() {
  requireDemo();
  return readStored(paymentKey, payments);
}

export async function recordPayment(input: Omit<Payment, "id_pago" | "fecha_pago">) {
  const reservations = await getReservations();
  const reservation = reservations.find(({ id_reserva }) => id_reserva === input.id_reserva);
  if (!reservation || reservation.estado === "cancelada" || !Number.isFinite(input.monto) || input.monto <= 0) throw new Error("invalidPayment");
  if (input.tipo_pago === "adelanto") {
    if (reservation.estado !== "pendiente de adelanto") throw new Error("invalidPayment");
    if (input.monto < calculateAdvance(reservation.costo_total)) throw new Error("advanceTooLow");
    const dates = await getReservationDates(reservation.id_reserva);
    if (!dates) throw new Error("missingDates");
    await changeReservation({ ...reservation, estado: "confirmada" }, dates);
  }
  const current = await getPayments();
  const id = Math.max(0, ...current.map(({ id_pago }) => id_pago)) + 1;
  saveStored(paymentKey, [...current, { ...input, id_pago: id, fecha_pago: new Date().toISOString() }]);
}

export async function getIncidents() {
  requireDemo();
  return readStored(incidentKey, incidents);
}

export async function reportIncident(input: Omit<(typeof incidents)[number], "id_incidente" | "fecha">, photos: File[] = []) {
  requireDemo();
  const current = await getIncidents();
  const id = Math.max(0, ...current.map(({ id_incidente }) => id_incidente)) + 1;
  if (photos.length) await saveDraft(`incident-${id}`, photos.map((file) => ["photo", file]));
  saveStored(incidentKey, [...current, { ...input, id_incidente: id, fecha: new Date().toISOString() }]);
  return id;
}
