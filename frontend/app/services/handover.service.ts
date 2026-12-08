import { rentals, returns } from "../mocks/operations";
import { formatDateTime, readLocalDateTime, TIME_ZONE } from "../../lib/format";
import { calculateAdvance } from "../../lib/advance";
import { readStored, saveStored } from "./browser-storage";
import { calculateReturnCharges, readFuel, type ReturnCharges } from "../../lib/return-charges";
import { getChargeRates } from "./configuration.service";
import { getDemoFleet, getVehicleByPlate, updateDemoVehicle } from "./catalog.service";
import { saveDraft } from "./drafts.service";
import { getPayments, getReservationDates, getReservations } from "./rental.service";
import type { Contrato } from "../models/schema";
import type { Rental, ReturnRecord } from "../models/demo";

type HandoverStore = { rentals: Rental[]; returns: ReturnRecord[]; contracts: Contrato[] };
const key = "auto-card.v2.handover";

export function getHandoverHistory() {
  return readStored<HandoverStore>(key, { rentals, returns, contracts: [] });
}

export async function getHandoverOptions(kind: "handover" | "returns") {
  const list = await getReservations();
  const history = getHandoverHistory();
  if (kind === "handover") return list.filter(({ id_reserva, estado }) => estado === "confirmada"
    && !history.rentals.some((item) => item.id_reserva === id_reserva))
    .map(({ id_reserva, placa }) => ({ id: id_reserva, plate: placa }));
  return history.rentals.filter(({ id_alquiler }) => !history.returns.some((item) => item.id_alquiler === id_alquiler))
    .map(({ id_alquiler, id_reserva, kilometraje_entrega, combustible_entrega }) => ({
      id: id_alquiler, plate: list.find((item) => item.id_reserva === id_reserva)?.placa, kilometraje_entrega, combustible_entrega,
    }));
}

export async function getLateReturns() {
  const options = await getHandoverOptions("returns");
  const history = getHandoverHistory();
  const reservations = await getReservations();
  const schedule = await Promise.all(reservations.map(async (item) => ({ item, dates: await getReservationDates(item.id_reserva) })));
  return options.flatMap(({ id, plate }) => {
    const reference = history.rentals.find(({ id_alquiler }) => id_alquiler === id)?.id_reserva;
    const entry = schedule.find(({ item }) => item.id_reserva === reference);
    const dropoff = entry?.dates?.dropoff;
    if (!dropoff || readLocalDateTime(dropoff).getTime() >= Date.now()) return [];
    const next = schedule.filter(({ item, dates }) => dates && item.estado === "confirmada" && item.placa === plate
      && item.id_reserva !== reference && dates.pickup >= dropoff).sort((first, second) =>
      (first.dates?.pickup ?? "").localeCompare(second.dates?.pickup ?? ""))[0];
    return [{ id, plate, overdueSince: dropoff, next: next?.dates?.pickup }];
  });
}

type Evidence = { entries: [string, FormDataEntryValue][]; userId: number; reference: number; mileage: number; fuel: string };

export async function completeHandover(evidence: Evidence, kind: "handover" | "returns") {
  readFuel(evidence.fuel);
  if (!evidence.entries.some(([key, value]) => key === "photos" && value instanceof Blob)
    || !evidence.entries.some(([key, value]) => ["drawing", "signature-file"].includes(key) && value instanceof Blob)) throw new Error("missingEvidence");
  const history = getHandoverHistory();
  if (kind === "handover") await recordHandover(history, evidence);
  else return recordReturn(history, evidence);
}

function nowWithoutZone() {
  const now = new Date();
  const parts = new Intl.DateTimeFormat("sv-SE", { timeZone: TIME_ZONE, year: "numeric", month: "2-digit",
    day: "2-digit", hour: "2-digit", minute: "2-digit", second: "2-digit" }).format(now);
  return parts.replace(" ", "T");
}

async function recordHandover(history: HandoverStore, evidence: Evidence) {
  const reservations = await getReservations();
  const reservation = reservations.find(({ id_reserva }) => id_reserva === evidence.reference);
  const vehicle = reservation?.placa ? await getVehicleByPlate(reservation.placa) : undefined;
  if (!vehicle || vehicle.monto_garantia === undefined || !reservation || reservation.estado !== "confirmada" || history.rentals.some(({ id_reserva }) => id_reserva === evidence.reference)) {
    throw new Error("invalidHandover");
  }
  const payments = (await getPayments()).filter(({ id_reserva }) => id_reserva === evidence.reference);
  const paid = (type: string) => payments.filter(({ tipo_pago }) => tipo_pago === type).reduce((total, item) => total + item.monto, 0);
  if (paid("adelanto") < calculateAdvance(reservation.costo_total) || paid("garantía") < vehicle.monto_garantia) throw new Error("invalidHandover");
  const id = Math.max(0, ...history.rentals.map(({ id_alquiler }) => id_alquiler)) + 1;
  const fecha_alquiler = nowWithoutZone();
  const rental: Rental = { id_alquiler: id, id_reserva: evidence.reference, id_usuario: evidence.userId, id_sucursal: vehicle.id_sucursal,
    fecha_alquiler, kilometraje_entrega: evidence.mileage, combustible_entrega: evidence.fuel };
  const contract: Contrato = { id_contrato: id, id_alquiler: id, fecha_firma: fecha_alquiler.slice(0, 10), terminos_aceptados: true };
  await saveDraft(`handover-evidence-${id}`, [...evidence.entries, ["fecha", formatDateTime(new Date())]]);
  saveStored(key, { ...history, rentals: [...history.rentals, rental], contracts: [...history.contracts, contract] });
  const fleetRecord = getDemoFleet().find(({ placa }) => placa === reservation.placa);
  if (fleetRecord) updateDemoVehicle({ ...fleetRecord, estado: "alquilado", kilometraje_actual: evidence.mileage });
}

async function recordReturn(history: HandoverStore, evidence: Evidence) {
  const rental = history.rentals.find(({ id_alquiler }) => id_alquiler === evidence.reference);
  if (!rental || evidence.mileage < rental.kilometraje_entrega
    || history.returns.some(({ id_alquiler }) => id_alquiler === evidence.reference)) throw new Error("invalidReturn");
  const schedule = await getReservationDates(rental.id_reserva);
  if (!schedule) throw new Error("missingDates");
  const fields = new Map(evidence.entries);
  const charges: ReturnCharges = calculateReturnCharges({
    deliveryTime: readLocalDateTime(rental.fecha_alquiler).getTime(),
    scheduledReturn: readLocalDateTime(schedule.dropoff).getTime(),
    actualReturn: Date.now(), deliveryMileage: rental.kilometraje_entrega, returnMileage: evidence.mileage,
    deliveryFuel: readFuel(rental.combustible_entrega), returnFuel: readFuel(evidence.fuel),
    cleanliness: fields.get("cleanliness") === "needsCleaning" ? "needsCleaning" : "clean",
    damage: Number(fields.get("damage") ?? 0),
  }, getChargeRates());
  const id = Math.max(0, ...history.returns.map(({ id_devolucion }) => id_devolucion)) + 1;
  const returned: ReturnRecord = {
    id_devolucion: id, id_alquiler: evidence.reference, fecha_devolucion: nowWithoutZone(),
    kilometraje_devolucion: evidence.mileage, combustible_devolucion: evidence.fuel,
    cargos_adicionales: Object.values(charges).reduce((total, amount) => total + amount, 0),
    garantia_devuelta: false,
  };
  await saveDraft(`return-evidence-${id}`, [...evidence.entries, ["fecha", formatDateTime(new Date())]]);
  saveStored(key, { ...history, returns: [...history.returns, returned] });
  const reservation = (await getReservations()).find(({ id_reserva }) => id_reserva === rental.id_reserva);
  const fleetRecord = getDemoFleet().find(({ placa }) => placa === reservation?.placa);
  if (fleetRecord) updateDemoVehicle({ ...fleetRecord, estado: "en limpieza", kilometraje_actual: evidence.mileage });
  return charges;
}
