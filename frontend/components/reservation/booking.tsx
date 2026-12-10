"use client";

import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { useCallback, useEffect, useMemo, useRef, useState, type FormEvent } from "react";
import { getCatalogOptions, getVehicleByPlate, USE_MOCKS } from "../../app/services/catalog.service";
import { createReservation, getClients, isVehicleAvailable, saveClient } from "../../app/services/rental.service";
import { findSeasonForDate, getConfiguration } from "../../app/services/configuration.service";
import { getPricingOptions, type RentalQuote } from "../../app/services/pricing.service";
import { AuthApiError } from "../../app/services/auth.service";
import { availableVehicles, quoteReservation, registerReservation, reservationTerms, type Reservation } from "../../app/services/reservations.service";

import { DEMO_RULES } from "../../lib/constants";
import { formatDateTime, formatMoney } from "../../lib/format";
import { quoteRental } from "../../lib/quotation";
import { isOfAge, validateDates } from "../../lib/validations";
import { Access } from "../layout/access";
import { usePreferences } from "../layout/preferences";
import { ResourceState } from "../ui/resource-state";
import { useResource } from "../ui/use-resource";
import { QuoteBreakdown } from "./quote-breakdown";
import { QrPayment } from "../ui/qr-payment";

const bookingLayout = (channel: "web" | "mostrador") => channel === "web" ? "container page narrow" : "stack";
const steps = ["Vehículo y fechas", "Extras", "Resumen"] as const;
const weekdays = ["Lunes", "Martes", "Miércoles", "Jueves", "Viernes", "Sábado", "Domingo"];

export function BookingPage() {
  const params = useSearchParams();
  const plate = params.get("placa") ?? "";
  return <Access area="customer" availableInRealMode>{(session) => <Booking clientId={session.clientId} plate={plate}
    channel="web" initialDates={{ pickup: params.get("pickup") ?? "", dropoff: params.get("dropoff") ?? "" }} />}</Access>;
}

export function Booking({ clientId, plate, channel, initialDates, onSaved }: {
  clientId?: number; plate: string; channel: "web" | "mostrador";
  initialDates?: { pickup: string; dropoff: string }; onSaved?: () => void;
}) {
  const { t, error } = usePreferences();
  const load = useCallback(async () => {
    const [vehicle, options, clients, catalog] = await Promise.all([
      getVehicleByPlate(plate),
      USE_MOCKS ? Promise.resolve({ extras: getConfiguration("extras"), mileage_plans: [] }) : getPricingOptions(),
      USE_MOCKS ? getClients() : Promise.resolve([]),
      USE_MOCKS ? Promise.resolve(undefined) : getCatalogOptions().catch(() => undefined),
    ]);
    return {
      vehicle, extras: options.extras,
      mileagePlans: options.mileage_plans,
      client: clients.find(({ id_cliente }) => id_cliente === clientId),
      hours: catalog?.hours.filter((hour) => hour.id_sucursal === vehicle?.branch.id_sucursal && !hour.cerrado),
    };
  }, [plate, clientId]);
  const resource = useResource(load);
  const [step, setStep] = useState(0);
  const [summaryVisit, setSummaryVisit] = useState(0);
  const loadTerms = useCallback(async () => step === 2 && !USE_MOCKS
    ? { visit: summaryVisit, terms: await reservationTerms() }
    : undefined, [step, summaryVisit]);
  const termsResource = useResource(loadTerms);
  const terms = termsResource.value?.visit === summaryVisit && !termsResource.failed
    ? termsResource.value.terms : undefined;
  const [dates, setDates] = useState(initialDates ?? { pickup: "", dropoff: "" });
  const [selected, setSelected] = useState<Record<number, number>>({});
  const [selectedPlan, setSelectedPlan] = useState("");
  const [estimatedKm, setEstimatedKm] = useState(0);
  const [remoteQuote, setRemoteQuote] = useState<RentalQuote>();
  const [quoteLoading, setQuoteLoading] = useState(false);
  const [quoteMessage, setQuoteMessage] = useState("");
  const [enteredBirth, setEnteredBirth] = useState("");
  const [accepted, setAccepted] = useState(false);
  const [acceptedVersion, setAcceptedVersion] = useState<string>();
  const [counterChannel, setCounterChannel] = useState<"mostrador" | "telefono" | "whatsapp" | "redes">("mostrador");
  const [reservation, setReservation] = useState<number>();
  const [saved, setSaved] = useState<Reservation>();
  const retry = useRef<{ intent: string; key: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");

  const vehicle = resource.value?.vehicle;
  const extras = useMemo(() => resource.value?.extras ?? [], [resource.value?.extras]);
  const mileagePlans = useMemo(() => resource.value?.mileagePlans ?? [], [resource.value?.mileagePlans]);
  const client = resource.value?.client;

  const birth = enteredBirth || client?.fecha_nacimiento || "";
  const extraTotal = extras.reduce((total, item) => total + item.costo_unitario * (selected[item.id_extra] ?? 0), 0);
  const season = USE_MOCKS && dates.pickup ? findSeasonForDate(dates.pickup) : undefined;
  const validQuotePeriod = !validateDates(dates.pickup, dates.dropoff);
  const quote = step !== 2 || !validQuotePeriod || !vehicle ? undefined : USE_MOCKS ? quoteRental({
    ...dates, day: vehicle.tarifa_dia, week: vehicle.tarifa_semana, month: vehicle.tarifa_mes,
    extras: extraTotal, guarantee: vehicle.monto_garantia ?? 0, seasonPercent: season?.porcentaje_incremento,
  }) : remoteQuote;

  useEffect(() => {
    if (USE_MOCKS || step !== 2 || !validQuotePeriod || !vehicle) {
      setRemoteQuote(undefined);
      setQuoteMessage("");
      setQuoteLoading(false);
      return;
    }
    let active = true;
    setQuoteLoading(true);
    setQuoteMessage("");
    setRemoteQuote(undefined);
    void quoteReservation({
      id_vehiculo: vehicle.id_vehiculo,
      id_cliente: channel === "mostrador" ? clientId : undefined,
      fecha_inicio: dates.pickup,
      fecha_fin: dates.dropoff,
      extras: extras.flatMap(({ id_extra }) => selected[id_extra]
        ? [{ id_extra, cantidad: selected[id_extra] }]
        : []),
      ...(selectedPlan ? { id_plan_kilometraje: selectedPlan } : {}),
      kilometros_estimados: estimatedKm,
    }).then((result) => {
      if (active) setRemoteQuote(result);
    }).catch((reason: unknown) => {
      if (active) setQuoteMessage(reason instanceof AuthApiError ? reason.message : error(reason));
    }).finally(() => {
      if (active) setQuoteLoading(false);
    });
    return () => { active = false; };
  }, [step, validQuotePeriod, vehicle, dates.pickup, dates.dropoff, extras, selected,
    selectedPlan, estimatedKm, channel, clientId, error]);

  if (!plate) return <main className="container page"><Link className="button" href="/catalogo">{t("Elige un vehículo")}</Link></main>;
  if (!resource.value || resource.failed) return <main className="container page"><ResourceState {...resource} /></main>;
  if (!vehicle || (USE_MOCKS && (vehicle.tarifa_dia <= 0 || vehicle.estado !== "disponible" || vehicle.monto_garantia === undefined))) return <main className="container page"><h1>{t("No disponible")}</h1><Link href="/catalogo">{t("Volver")}</Link></main>;

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setMessage("");
    setBusy(true);
    try {
      if (!vehicle) throw new Error("unavailable");
      if (step === 0 || step === 2) {
        const invalid = validateDates(dates.pickup, dates.dropoff);
        if (invalid) throw new Error(invalid);
        if (USE_MOCKS && !(await isVehicleAvailable(vehicle.id_vehiculo, dates))) throw new Error("unavailable");
        if (!USE_MOCKS && step === 0 && !(await availableVehicles({
          fecha_inicio: dates.pickup, fecha_fin: dates.dropoff,
        }, vehicle.id_vehiculo)).has(vehicle.id_vehiculo)) {
          setMessage(resource.value?.hours?.length === 0
            ? `${vehicle.branch.nombre} · ${t("La sucursal no tiene horarios habilitados para recoger y devolver el vehículo.")}`
            : t("El vehículo no está disponible para esas fechas y horarios."));
          return;
        }
      }
      if (step < 2) {
        if (step === 1) setSummaryVisit((visit) => visit + 1);
        setStep(step + 1);
        return;
      }
      const items = extras.flatMap(({ id_extra }) => selected[id_extra] ? [{ id_extra, cantidad: selected[id_extra] }] : []);
      if (!USE_MOCKS) {
        if (!remoteQuote?.reservation_fingerprint || quoteLoading || !terms || acceptedVersion !== terms.version) return;
        const data = {
          id_cliente: channel === "mostrador" ? clientId : undefined,
          id_vehiculo: vehicle.id_vehiculo,
          fecha_inicio: dates.pickup,
          fecha_fin: dates.dropoff,
          extras: items,
          id_plan_kilometraje: selectedPlan || undefined,
          kilometros_estimados: estimatedKm,
          huella_cotizacion: remoteQuote.reservation_fingerprint,
          terminos_aceptados: true as const,
          version_terminos: terms.version,
          canal_mostrador: channel === "mostrador" ? counterChannel : undefined,
        };
        const intent = JSON.stringify(data);
        if (retry.current?.intent !== intent) retry.current = { intent, key: crypto.randomUUID() };
        setSaved(await registerReservation({ ...data, clave: retry.current.key }));
        onSaved?.();
        return;
      }
      if (!quote || !accepted || !client) throw new Error("servicePending");
      if (client.estado === "bloqueado") throw new Error("blocked");
      if (!isOfAge(birth)) throw new Error("age");
      if (!client.fecha_nacimiento) await saveClient({ ...client, fecha_nacimiento: birth });
      setReservation(await createReservation({
        canal: channel, estado: "pendiente de adelanto", id_temporada: season?.id_temporada ?? null, descuento: 0,
        costo_total: quote.total, precio_aplicado: quote.base, id_cliente: client.id_cliente,
        id_vehiculo: vehicle.id_vehiculo,
      }, dates, items));
      onSaved?.();
    } catch (reason) { setMessage(reason instanceof AuthApiError ? reason.message : error(reason)); }
    finally { setBusy(false); }
  }

  if (saved) return <div className={bookingLayout(channel)}><section className="panel-card narrow stack">
    <h1>{t("Reserva registrada")} #{saved.id_reserva}</h1><p className="status">{t(saved.estado)}</p>
    {saved.anticipo_requerido && <p>{t("Anticipo requerido")} · {formatMoney(saved.anticipo_requerido)}</p>}
    {saved.estado === "pendiente" && saved.vence_anticipo && <p>{t("Plazo de anticipo")} · {formatDateTime(new Date(saved.vence_anticipo))}</p>}
    {channel === "web" && saved.estado === "pendiente" && saved.anticipo_requerido && <>
      <p>{t("Escanea el QR para pagar el adelanto y luego pulsa Verificar.")}</p>
      <QrPayment reservation={saved.id_reserva} concept="adelanto" amount={saved.anticipo_requerido}
        title={t("Pagar adelanto con QR")}
        onVerified={(result) => setSaved({ ...saved, estado: result.reservation_state })} />
    </>}
    {saved.estado === "confirmada" && <p>{t("La garantía se paga en la sucursal al recoger el vehículo.")}</p>}
    {channel === "web" && <Link className="button" href="/mis-reservas">{t("Mis reservas")}</Link>}
  </section></div>;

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
        {!USE_MOCKS && <p>{vehicle.branch.nombre} · {t("Indica la fecha y la hora de recogida y devolución (hora de Bolivia).")}</p>}
        {!!resource.value.hours?.length && <details>
          <summary>{t("Horario de la sucursal")}</summary>
          <ul>
            {resource.value.hours.map((hour) => hour.hora_apertura && hour.hora_cierre && <li key={hour.id_horario}>
              {t(weekdays[hour.dia_semana - 1])} · {hour.hora_apertura.slice(0, 5)}–{hour.hora_cierre.slice(0, 5)}
            </li>)}
          </ul>
        </details>}
        {!USE_MOCKS && channel === "mostrador" && <label>{t("Canal")}
          <select value={counterChannel} onChange={(event) => setCounterChannel(event.target.value as typeof counterChannel)}>
            <option value="mostrador">{t("Mostrador")}</option><option value="telefono">{t("Teléfono")}</option>
            <option value="whatsapp">WhatsApp</option><option value="redes">{t("Redes sociales")}</option>
          </select>
        </label>}
        <label>{t("Recogida")}<input type="datetime-local" required value={dates.pickup} onChange={(event) => setDates({ ...dates, pickup: event.target.value })} /></label>
        <label>{t("Devolución")}<input type="datetime-local" required value={dates.dropoff} onChange={(event) => setDates({ ...dates, dropoff: event.target.value })} /></label>
      </>}
      {step === 1 && <>
        {extras.map((item) => <label className="extra-row" key={item.id_extra}>
          <span>{t(item.nombre)} · {formatMoney(item.costo_unitario)}</span>
          <input type="number" min="0" max="100" step="1" value={selected[item.id_extra] ?? 0} onChange={(event) => setSelected({ ...selected, [item.id_extra]: Number(event.target.value) })} />
        </label>)}
        {mileagePlans.length > 0 && <label>{t("Plan de kilometraje")}
          <select value={selectedPlan} onChange={(event) => setSelectedPlan(event.target.value)}>
            <option value="">{t("Sin plan adicional")}</option>
            {mileagePlans.filter((plan) => plan.activo).map((plan) => <option value={plan.id} key={plan.id}>
              {t(plan.nombre)} · {formatMoney(plan.costo_diario)} {t("por día")} · {plan.kilometros_diarios} km/día
            </option>)}
          </select>
        </label>}
        {selectedPlan && <label>{t("Kilómetros estimados")}<input type="number" min="0" max="1000000" step="1"
          value={estimatedKm} onChange={(event) => setEstimatedKm(Number(event.target.value))} /></label>}
      </>}
      {step === 2 && <>
        {USE_MOCKS && season && <p className="notice">{t("Temporada aplicada")}: {t(season.nombre)} · {season.porcentaje_incremento}%</p>}
        {!USE_MOCKS && quoteLoading && <p className="notice" role="status">{t("Calculando cotización…")}</p>}
        {quoteMessage && <p className="error" role="alert">{quoteMessage}</p>}
        {!USE_MOCKS && remoteQuote?.season_name && <p className="notice">{t("Temporada aplicada")}: {t(remoteQuote.season_name)}</p>}
        {quote && <QuoteBreakdown quote={quote} />}
        {USE_MOCKS ? <>
          <label>{t("Fecha de nacimiento")} ({DEMO_RULES.minimumAge}+)<input type="date" value={birth} onChange={(event) => setEnteredBirth(event.target.value)} required /></label>
          <details><summary>{t("Demostración")}</summary><p>{t("La reserva de demostración no genera cobros reales.")}</p></details>
          <label className="check"><input type="checkbox" checked={accepted} onChange={(event) => setAccepted(event.target.checked)} required />{t("Acepto los términos de demostración.")}</label>
        </> : <>
          {terms ? <>
            <details><summary>{t("Términos y condiciones")} · {terms.version}</summary>
              <p style={{ whiteSpace: "pre-wrap" }}>{terms.text}</p>
            </details>
            <label className="check"><input type="checkbox" checked={acceptedVersion === terms.version}
              onChange={(event) => setAcceptedVersion(event.target.checked ? terms.version : undefined)} required />
              {t("Acepto los términos y condiciones del alquiler.")}
            </label>
          </> : <ResourceState {...termsResource} />}
          <p className="notice">{t("La confirmación requiere que se acredite el anticipo.")}</p>
        </>}
      </>}
      {message && <p className="error" role="alert">{message}</p>}
      <div className="button-row">
        {step > 0 && <button className="button secondary" type="button" onClick={() => {
          setAcceptedVersion(undefined); setStep(step - 1); setMessage("");
        }}>{t("Volver")}</button>}
        <button className="button" disabled={busy || (!USE_MOCKS && step === 2 &&
          (!remoteQuote?.reservation_fingerprint || quoteLoading || !terms || acceptedVersion !== terms.version))}>
          {t(step === 2 ? "Crear reserva" : "Siguiente")}
        </button>
      </div>
    </form>
  </div>;
}
