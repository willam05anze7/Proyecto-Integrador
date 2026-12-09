"use client";

import Link from "next/link";
import { useCallback, useState, type FormEvent } from "react";
import type { ReservationView } from "../../app/models/demo";
import { canAccess, type Role } from "../../lib/permissions";
import { getVehicleByPlate, getVehicles, USE_MOCKS, type CatalogVehicle } from "../../app/services/catalog.service";
import { changeReservation, getPayments, getReservationDates, getReservations } from "../../app/services/rental.service";
import { findSeasonForDate } from "../../app/services/configuration.service";
import { DEMO_RULES, HOUR_IN_MILLISECONDS } from "../../lib/constants";
import { formatDateTime, formatMoney, readLocalDateTime } from "../../lib/format";
import { quoteRental } from "../../lib/quotation";
import { validateDates } from "../../lib/validations";
import { Access } from "../layout/access";
import { usePreferences } from "../layout/preferences";
import { ResourceState } from "../ui/resource-state";
import { useResource } from "../ui/use-resource";
import { IncidentForm } from "./incident-form";
import { RemoteCustomerIncident } from "../panel/remote-workshop";

export function MyBookingsPage() {
  return <Access area="customer">{(session) => USE_MOCKS ? <MyBookings clientId={session.clientId} /> : <RemoteBookings />}</Access>;
}

function RemoteBookings() {
  const { t } = usePreferences();
  return <main className="container page narrow stack">
    <h1>{t("Mis reservas")}</h1>
    <p className="notice">{t("Pendientes de integración")}</p>
    <RemoteCustomerIncident />
  </main>;
}

function MyBookings({ clientId }: { clientId?: number }) {
  const { t } = usePreferences();
  const load = useCallback(async () => {
    const list = (await getReservations()).filter(({ id_cliente }) => id_cliente === clientId);
    return Promise.all(list.map(async (reservation) => ({ reservation, dates: await getReservationDates(reservation.id_reserva) })));
  }, [clientId]);
  const resource = useResource(load);
  return <main className="container page narrow">
    <h1>{t("Mis reservas")}</h1>
    {!resource.value || resource.failed ? <ResourceState {...resource} /> : resource.value.length ? (
      <div className="stack">{resource.value.map(({ reservation, dates }) => (
        <BookingRecord key={reservation.id_reserva} reservation={reservation} dates={dates} refresh={resource.retry} />
      ))}</div>
    ) : <div className="panel-card"><p>{t("Sin reservas registradas.")}</p><Link className="button" href="/catalogo">{t("Ver catálogo")}</Link></div>}
  </main>;
}

type DateRange = { pickup: string; dropoff: string };
const actions = { "Modificar": "edit", "Extender": "extend", "Cancelar": "cancel", "Reemplazar vehículo": "replace", "Reportar incidente": "report" } as const;
type Action = keyof typeof actions;

export function BookingRecord({ reservation, dates, refresh, staffRole }: {
  reservation: ReservationView; dates?: DateRange; refresh: () => void; staffRole?: Role;
}) {
  const { t, error } = usePreferences();
  const [action, setAction] = useState<Action>();
  const [message, setMessage] = useState("");
  const [busy, setBusy] = useState(false);
  const [refund, setRefund] = useState<number>();
  const [replacements, setReplacements] = useState<CatalogVehicle[]>([]);
  const time = Date.now();
  const upcoming = Boolean(dates && readLocalDateTime(dates.pickup).getTime() > time);
  const ongoing = Boolean(dates && readLocalDateTime(dates.dropoff).getTime() > time);
  const allowedActions = (Object.keys(actions) as Action[]).filter((item) => {
    if (item === "Reportar incidente") return !staffRole;
    if (item === "Extender" ? !ongoing : !upcoming) return false;
    return staffRole ? canAccess(staffRole, "reservations", actions[item]) : item !== "Reemplazar vehículo";
  });
  const cancelled = reservation.estado === "cancelada";

  async function selectAction(value: Action) {
    setAction(action === value ? undefined : value);
    setMessage("");
    if (value === "Reemplazar vehículo") {
      try {
        const current = reservation.placa ? await getVehicleByPlate(reservation.placa) : undefined;
        setReplacements((await getVehicles()).filter((vehicle) => vehicle.placa !== reservation.placa
          && vehicle.id_categoria === current?.id_categoria && vehicle.estado === "disponible" && vehicle.tarifa_dia > 0));
      } catch (reason) { setMessage(error(reason)); }
    }
    if (value !== "Cancelar") return;
    try {
      const paid = (await getPayments()).filter((payment) => payment.id_reserva === reservation.id_reserva && payment.tipo_pago === "adelanto");
      const refundable = dates && readLocalDateTime(dates.pickup).getTime() - Date.now() >= DEMO_RULES.refundableBeforeHours * HOUR_IN_MILLISECONDS;
      setRefund(refundable ? paid.reduce((total, payment) => total + payment.monto, 0) : 0);
    } catch (reason) { setMessage(error(reason)); }
  }

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const data = new FormData(event.currentTarget);
    setBusy(true);
    setMessage("");
    try {
      if (action === "Cancelar") await changeReservation({ ...reservation, estado: "cancelada" });
      else {
        const changes = { pickup: String(data.get("pickup") ?? dates?.pickup ?? ""), dropoff: String(data.get("dropoff") ?? "") };
        const earliest = action === "Extender" && dates && !upcoming ? readLocalDateTime(dates.pickup).getTime() : Date.now();
        const invalid = validateDates(changes.pickup, changes.dropoff, earliest);
        if (invalid) throw new Error(invalid);
        if (action === "Extender" && dates && changes.dropoff <= dates.dropoff) throw new Error("dateOrder");
        const plate = action === "Reemplazar vehículo" ? String(data.get("replacement") ?? "") : reservation.placa;
        const vehicle = plate ? await getVehicleByPlate(plate) : undefined;
        const current = reservation.placa ? await getVehicleByPlate(reservation.placa) : undefined;
        if (!vehicle || vehicle.tarifa_dia <= 0 || vehicle.id_categoria !== current?.id_categoria || vehicle.monto_garantia === undefined) throw new Error("unavailable");
        const season = findSeasonForDate(changes.pickup);
        const quote = quoteRental({ ...changes, day: vehicle.tarifa_dia, week: vehicle.tarifa_semana, month: vehicle.tarifa_mes,
          extras: Math.max(0, reservation.costo_total - reservation.precio_aplicado), guarantee: vehicle.monto_garantia,
          seasonPercent: season?.porcentaje_incremento });
        await changeReservation({ ...reservation, id_vehiculo: vehicle.id_vehiculo, id_temporada: season?.id_temporada ?? null,
          costo_total: quote.total, precio_aplicado: quote.base }, changes);
      }
      setAction(undefined);
      refresh();
    } catch (reason) { setMessage(error(reason)); }
    finally { setBusy(false); }
  }

  return <article className="panel-card stack">
    <div className="section-heading"><h2>#{reservation.id_reserva} · {reservation.placa}</h2><span className="status">{t(reservation.estado)}</span></div>
    {dates && <p>{formatDateTime(readLocalDateTime(dates.pickup))} – {formatDateTime(readLocalDateTime(dates.dropoff))}</p>}
    <strong>{formatMoney(reservation.costo_total)}</strong>
    {!cancelled && <div className="button-row">{allowedActions.map((item) => (
      <button className="button secondary" type="button" aria-expanded={item === action} key={item} onClick={() => void selectAction(item)}>{t(item)}</button>
    ))}</div>}
    {action === "Reportar incidente" && <IncidentForm vehicleId={reservation.id_vehiculo} />}
    {action && action !== "Reportar incidente" && <form className="stack" key={action} onSubmit={(event) => void submit(event)}>
      {action === "Cancelar" ? <p>{t("Reembolso de demostración")}: {refund === undefined ? "…" : formatMoney(refund)}. {t("Se devuelve el adelanto si se cancela al menos {hours} horas antes de la recogida.").replace("{hours}", String(DEMO_RULES.refundableBeforeHours))}</p>
        : action === "Reemplazar vehículo" ? <label>{t("Vehículo")}<select name="replacement" required>
          <option value="">{t("Elige un vehículo")}</option>{replacements.map((item) => <option key={item.placa} value={item.placa}>{item.model.marca} {item.model.nombre_modelo} · {item.placa}</option>)}
        </select></label> : <>
          {action === "Modificar" && <label>{t("Recogida")}<input name="pickup" type="datetime-local" defaultValue={dates?.pickup} required /></label>}
          <label>{t("Devolución")}<input name="dropoff" type="datetime-local" defaultValue={dates?.dropoff} required /></label>
        </>}
      <button className="button" disabled={busy}>{t(action === "Cancelar" ? "Confirma la cancelación" : "Guardar")}</button>
    </form>}
    {message && <p className="error" role="alert">{message}</p>}
  </article>;
}
