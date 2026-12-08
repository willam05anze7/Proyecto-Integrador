"use client";

import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { useCallback, useState, type FormEvent } from "react";
import { getCatalogOptions, getVehicleByPlate } from "../../app/services/catalog.service";
import { createReservation, getClients, isVehicleAvailable, saveClient } from "../../app/services/rental.service";
import { findSeasonForDate } from "../../app/services/configuration.service";

import { DEMO_RULES } from "../../lib/constants";
import { formatMoney } from "../../lib/format";
import { quoteRental } from "../../lib/quotation";
import { isOfAge, validateDates } from "../../lib/validations";
import { Access } from "../layout/access";
import { usePreferences } from "../layout/preferences";
import { ResourceState } from "../ui/resource-state";
import { useResource } from "../ui/use-resource";
import { QuoteBreakdown } from "./quote-breakdown";

const bookingLayout = (channel: "web" | "mostrador") => channel === "web" ? "container page narrow" : "stack";
const steps = ["Vehículo y fechas", "Extras", "Resumen"] as const;

export function BookingPage() {
  const params = useSearchParams();
  const plate = params.get("placa") ?? "";
  return <Access area="customer">{(session) => <Booking clientId={session.clientId} plate={plate} channel="web" />}</Access>;
}

export function Booking({ clientId, plate, channel, onSaved }: { clientId?: number; plate: string; channel: "web" | "mostrador"; onSaved?: () => void }) {
  const { t, error } = usePreferences();
  const load = useCallback(async () => {
    const [vehicle, options, clients] = await Promise.all([getVehicleByPlate(plate), getCatalogOptions(), getClients()]);
    return { vehicle, extras: options.extras, client: clients.find(({ id_cliente }) => id_cliente === clientId) };
  }, [plate, clientId]);
  const resource = useResource(load);
  const [step, setStep] = useState(0);
  const [dates, setDates] = useState({ pickup: "", dropoff: "" });
  const [selected, setSelected] = useState<Record<number, number>>({});
  const [enteredBirth, setEnteredBirth] = useState("");
  const [accepted, setAccepted] = useState(false);
  const [reservation, setReservation] = useState<number>();
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");

  if (!plate) return <main className="container page"><Link className="button" href="/catalogo">{t("Elige un vehículo")}</Link></main>;
  if (!resource.value || resource.failed) return <main className="container page"><ResourceState {...resource} /></main>;
  const { vehicle, extras, client } = resource.value;
  if (!vehicle || vehicle.tarifa_dia <= 0 || vehicle.estado !== "disponible" || vehicle.monto_garantia === undefined) return <main className="container page"><h1>{t("No disponible")}</h1><Link href="/catalogo">{t("Volver")}</Link></main>;

  const birth = enteredBirth || client?.fecha_nacimiento || "";
  const extraTotal = extras.reduce((total, item) => total + item.costo_unitario * (selected[item.id_extra] ?? 0), 0);
  const season = dates.pickup ? findSeasonForDate(dates.pickup) : undefined;
  const quote = step === 2 && !validateDates(dates.pickup, dates.dropoff) ? quoteRental({
    ...dates, day: vehicle.tarifa_dia, week: vehicle.tarifa_semana, month: vehicle.tarifa_mes,
    extras: extraTotal, guarantee: vehicle.monto_garantia, seasonPercent: season?.porcentaje_incremento,
  }) : undefined;

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setMessage("");
    setBusy(true);
    try {
      if (!vehicle) throw new Error("unavailable");
      if (step === 0 || step === 2) {
        const invalid = validateDates(dates.pickup, dates.dropoff);
        if (invalid) throw new Error(invalid);
        if (!(await isVehicleAvailable(vehicle.id_vehiculo, dates))) throw new Error("unavailable");
      }
      if (step < 2) { setStep(step + 1); return; }
      if (!quote || !accepted || !client) throw new Error("servicePending");
      if (client.estado === "bloqueado") throw new Error("blocked");
      if (!isOfAge(birth)) throw new Error("age");
      if (!client.fecha_nacimiento) await saveClient({ ...client, fecha_nacimiento: birth });
      const items = extras.flatMap(({ id_extra }) => selected[id_extra] ? [{ id_extra, cantidad: selected[id_extra] }] : []);
      setReservation(await createReservation({
        canal: channel, estado: "pendiente de adelanto", id_temporada: season?.id_temporada ?? null, descuento: 0,
        costo_total: quote.total, precio_aplicado: quote.base, id_cliente: client.id_cliente,
        id_vehiculo: vehicle.id_vehiculo,
      }, dates, items));
      onSaved?.();
    } catch (reason) { setMessage(error(reason)); }
    finally { setBusy(false); }
  }

  if (reservation) return <div className={bookingLayout(channel)}><section className="panel-card narrow stack">
    <h1>{t("Reserva registrada")} #{reservation}</h1><p className="status">{t("pendiente de adelanto")}</p>
    <p>{t("Plazo de adelanto de demostración: {hours} horas.").replace("{hours}", String(DEMO_RULES.advanceDeadlineHours))}</p>
    {channel === "web" && <Link className="button" href="/mis-reservas">{t("Mis reservas")}</Link>}
  </section></div>;

  return <div className={bookingLayout(channel)}>
    <h1>{t("Prepara tu reserva")}</h1>
    <ol className="progress">{steps.map((label, index) => <li key={label} aria-current={index === step ? "step" : undefined}>{t(label)}</li>)}</ol>
    <form className="panel-card stack" onSubmit={(event) => void submit(event)}>
      <h2>{t(steps[step])}</h2>
      {step === 0 && <>
        <strong>{vehicle.model.marca} {vehicle.model.nombre_modelo}</strong>
        <label>{t("Recogida")}<input type="datetime-local" required value={dates.pickup} onChange={(event) => setDates({ ...dates, pickup: event.target.value })} /></label>
        <label>{t("Devolución")}<input type="datetime-local" required value={dates.dropoff} onChange={(event) => setDates({ ...dates, dropoff: event.target.value })} /></label>
      </>}
      {step === 1 && extras.map((item) => <label className="extra-row" key={item.id_extra}>
        <span>{t(item.nombre)} · {formatMoney(item.costo_unitario)}</span>
        <input type="number" min="0" step="1" value={selected[item.id_extra] ?? 0} onChange={(event) => setSelected({ ...selected, [item.id_extra]: Number(event.target.value) })} />
      </label>)}
      {step === 2 && <>
        {season && <p className="notice">{t("Temporada aplicada")}: {t(season.nombre)} · {season.porcentaje_incremento}%</p>}
        {quote && <QuoteBreakdown quote={quote} />}
        <label>{t("Fecha de nacimiento")} ({DEMO_RULES.minimumAge}+)<input type="date" value={birth} onChange={(event) => setEnteredBirth(event.target.value)} required /></label>
        <details><summary>{t("Demostración")}</summary><p>{t("La reserva de demostración no genera cobros reales.")}</p></details>
        <label className="check"><input type="checkbox" checked={accepted} onChange={(event) => setAccepted(event.target.checked)} required />{t("Acepto los términos de demostración.")}</label>
      </>}
      {message && <p className="error" role="alert">{message}</p>}
      <div className="button-row">
        {step > 0 && <button className="button secondary" type="button" onClick={() => { setStep(step - 1); setMessage(""); }}>{t("Volver")}</button>}
        <button className="button" disabled={busy}>{t(step === 2 ? "Crear reserva" : "Siguiente")}</button>
      </div>
    </form>
  </div>;
}
