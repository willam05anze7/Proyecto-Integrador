"use client";

import { useCallback, useState, type FormEvent } from "react";
import { AuthApiError } from "../../app/services/auth.service";
import { getVehicles, type CatalogVehicle } from "../../app/services/catalog.service";
import type { RentalQuote } from "../../app/services/pricing.service";
import {
  availableVehicles, listReservations, quoteReservation, reservationDetail, sendReservationNotice, transitionReservation,
  updateReservation, type NoticeKind, type Reservation, type ReservationPeriod, type ReservationStatus,
} from "../../app/services/reservations.service";
import { formatDateTime, formatMoney, readLocalDateTime } from "../../lib/format";
import { canAccess, type Role } from "../../lib/permissions";
import { usePreferences } from "../layout/preferences";
import { ResourceState } from "../ui/resource-state";
import { useResource } from "../ui/use-resource";
import { QuoteBreakdown } from "./quote-breakdown";
import { QrPayment } from "../ui/qr-payment";

const statuses: ReservationStatus[] = ["pendiente", "confirmada", "en curso", "finalizada", "cancelada", "no presentada"];
const pageSize = 25;

export function LiveReservations({ staffRole }: { staffRole?: Role }) {
  const { t } = usePreferences();
  const [input, setInput] = useState("");
  const [query, setQuery] = useState("");
  const [range, setRange] = useState({ from: "", to: "" });
  const [status, setStatus] = useState<ReservationStatus | "">("");
  const [offset, setOffset] = useState(0);
  const load = useCallback(() => listReservations(query, status, offset, pageSize, range.from, range.to),
    [query, status, offset, range]);
  const resource = useResource(load);
  return <div className="stack">
    <form className="panel-card stack" onSubmit={(event) => {
      event.preventDefault();
      const data = new FormData(event.currentTarget);
      setRange({ from: String(data.get("from")), to: String(data.get("to")) });
      setQuery(input.trim()); setOffset(0);
    }}>
      <div className="field-grid">
        <label>{t(staffRole ? "Buscar por cliente, número de reserva o placa" : "Buscar por número de reserva o placa")}
          <input value={input} maxLength={30} onChange={(event) => setInput(event.target.value)} />
        </label>
        <label>{t("Estado")}<select value={status} onChange={(event) => {
          setOffset(0); setStatus(event.target.value as ReservationStatus | "");
        }}>
          <option value="">{t("Todos")}</option>
          {statuses.map((value) => <option key={value} value={value}>{t(value)}</option>)}
        </select></label>
        <label>{t("Desde")}<input name="from" type="date" /></label>
        <label>{t("Hasta")}<input name="to" type="date" /></label>
      </div>
      <button className="button secondary">{t("Buscar")}</button>
    </form>
    {!resource.value || resource.failed ? <ResourceState {...resource} /> : <>
      {!resource.value.length && <p>{t("Sin reservas registradas.")}</p>}
      {resource.value.map((record) => <LiveReservation key={`${record.id_reserva}-${record.revision}`}
        record={record} staffRole={staffRole} refresh={resource.retry} />)}
      <div className="button-row">
        {offset > 0 && <button type="button" className="button secondary" onClick={() => setOffset(offset - pageSize)}>{t("Anterior")}</button>}
        {resource.value.length === pageSize && <button type="button" className="button secondary" onClick={() => setOffset(offset + pageSize)}>{t("Siguiente")}</button>}
      </div>
    </>}
  </div>;
}

const noticeOptions: { kind: NoticeKind; label: string; states: ReservationStatus[] }[] = [
  { kind: "reservation_confirmed", label: "Confirmación de la reserva", states: ["confirmada", "en curso"] },
  { kind: "pickup_reminder", label: "Recordatorio de entrega", states: ["confirmada"] },
  { kind: "return_reminder", label: "Recordatorio de devolución", states: ["en curso"] },
  { kind: "reservation_update", label: "Cambio en su reserva", states: ["pendiente", "confirmada", "en curso"] },
];

/** Mostrador: envía al cliente un aviso de su reserva; le llega a su campana de notificaciones. */
function NoticeSender({ reservation, state }: { reservation: number; state: ReservationStatus }) {
  const { t, error } = usePreferences();
  const options = noticeOptions.filter((option) => option.states.includes(state));
  const [kind, setKind] = useState<NoticeKind | undefined>(options[0]?.kind);
  const [busy, setBusy] = useState(false);
  const [status, setStatus] = useState<{ ok: boolean; text: string }>();
  if (!options.length) return null;
  const selected = options.some((option) => option.kind === kind) ? kind : options[0].kind;

  async function send() {
    if (!selected) return;
    setBusy(true);
    setStatus(undefined);
    try {
      await sendReservationNotice(reservation, selected);
      setStatus({ ok: true, text: t("Aviso enviado al cliente.") });
    } catch (reason) {
      setStatus({ ok: false, text: reason instanceof AuthApiError ? reason.message : error(reason) });
    } finally { setBusy(false); }
  }

  return <div className="field-grid">
    <label>{t("Aviso al cliente")}<select value={selected} disabled={busy}
      onChange={(event) => setKind(event.target.value as NoticeKind)}>
      {options.map((option) => <option key={option.kind} value={option.kind}>{t(option.label)}</option>)}
    </select></label>
    <button className="button secondary" type="button" disabled={busy} onClick={() => void send()}>
      {t(busy ? "Enviando…" : "Enviar aviso")}</button>
    {status && <p className={status.ok ? "ok-badge" : "error"} role={status.ok ? "status" : "alert"}>{status.text}</p>}
  </div>;
}

function LiveReservation({ record, staffRole, refresh }: { record: Reservation; staffRole?: Role; refresh: () => void }) {
  const { t, error } = usePreferences();
  const [detail, setDetail] = useState<Reservation>();
  const [action, setAction] = useState<"edit" | "replace" | "cancel" | "confirm" | "no-show">();
  const [preview, setPreview] = useState<{ period: ReservationPeriod; quote: RentalQuote; replacement?: number }>();
  const [replacements, setReplacements] = useState<CatalogVehicle[]>([]);
  const [busy, setBusy] = useState(false);
  const [exception, setException] = useState(false);
  const [message, setMessage] = useState("");
  const current = detail ?? record;
  const upcoming = readLocalDateTime(current.fecha_inicio).getTime() > Date.now();
  const pending = current.estado === "pendiente";
  const inProgress = current.estado === "en curso";
  const canChange = !!current.condiciones_reserva && (inProgress ||
    (upcoming && (current.estado === "confirmada" || (pending &&
      !!current.vence_anticipo && new Date(current.vence_anticipo).getTime() > Date.now()))));
  const canCancel = upcoming && (pending || current.estado === "confirmada");

  async function run(operation: () => Promise<void>) {
    setBusy(true);
    setMessage("");
    try { await operation(); }
    catch (reason) { setMessage(reason instanceof AuthApiError ? reason.message : error(reason)); }
    finally { setBusy(false); }
  }

  function show(value: typeof action) {
    setAction(action === value ? undefined : value);
    setPreview(undefined);
    setException(false);
    setMessage("");
  }

  function selectReplacement() {
    if (action === "replace") { show(undefined); return; }
    show("replace");
    setReplacements([]);
    void run(async () => {
      const branch = String(current.id_sucursal_salida ?? "");
      const category = String(current.id_categoria_reservada ?? "");
      const [vehicles, ids] = await Promise.all([
        getVehicles(new URLSearchParams({ id_sucursal: branch, id_categoria: category })),
        availableVehicles({ fecha_inicio: current.fecha_inicio, fecha_fin: current.fecha_fin }, undefined, branch, category),
      ]);
      setReplacements(vehicles.filter(({ id_vehiculo }) => id_vehiculo !== current.id_vehiculo && ids.has(id_vehiculo)));
    });
  }

  async function quoteChange(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const data = new FormData(event.currentTarget);
    const replacement = action === "replace" ? Number(data.get("vehicle")) : undefined;
    const period = replacement ? { fecha_inicio: current.fecha_inicio, fecha_fin: current.fecha_fin }
      : { fecha_inicio: inProgress ? current.fecha_inicio : String(data.get("start")), fecha_fin: String(data.get("end")) };
    await run(async () => {
      const plan = current.condiciones_reserva?.id_plan_kilometraje;
      const quote = await quoteReservation({
        ...period, id_vehiculo: replacement ?? current.id_vehiculo,
        id_cliente: staffRole ? current.id_cliente : undefined,
        extras: current.extras.map(({ id_extra, cantidad }) => ({ id_extra, cantidad })),
        id_plan_kilometraje: typeof plan === "string" ? plan : undefined,
        kilometros_estimados: Number(current.condiciones_reserva?.kilometros_estimados ?? 0),
      });
      setPreview({ period, quote, replacement });
    });
  }

  async function mutate(refund?: { porcentaje: string; motivo: string }) {
    await run(async () => {
      if ((action === "edit" || action === "replace") && preview?.quote.reservation_fingerprint) {
        await updateReservation(current, preview.period, preview.quote.reservation_fingerprint, preview.replacement);
      }
      else if (action === "cancel" || action === "confirm" || action === "no-show") await transitionReservation(current, action, refund);
      else return;
      show(undefined);
      refresh();
    });
  }

  return <article className="panel-card stack">
    <div className="section-heading"><h2>#{current.id_reserva} · {current.placa}</h2><span className="status">{t(current.estado)}</span></div>
    <p>{formatDateTime(readLocalDateTime(current.fecha_inicio))} – {formatDateTime(readLocalDateTime(current.fecha_fin))}</p>
    <strong>{formatMoney(Number(current.costo_total))}</strong>
    {current.reembolso_previsto !== null && <p>{t("Reembolso calculado")} · {formatMoney(Number(current.reembolso_previsto))}</p>}
    {current.garantia_a_devolver !== null && <p>{t("Garantía a devolver")} · {formatMoney(Number(current.garantia_a_devolver))}</p>}
    {current.motivo_cancelacion === "anticipo_vencido" && <p>{t("Plazo de anticipo vencido")}</p>}
    {pending && current.anticipo_requerido && <p>{t("Anticipo requerido")} · {formatMoney(current.anticipo_requerido)}
      {current.vence_anticipo && <> · {formatDateTime(new Date(current.vence_anticipo))}</>}</p>}
    {!staffRole && pending && current.anticipo_requerido && current.vence_anticipo
      && new Date(current.vence_anticipo).getTime() > Date.now() &&
      <QrPayment reservation={current.id_reserva} concept="adelanto" amount={current.anticipo_requerido}
        title={t("Pagar adelanto con QR")} onVerified={() => window.setTimeout(refresh, 3000)} />}
    {detail && <dl>
      <dt>{t("Canal")}</dt><dd>{t(detail.canal)}</dd>
      {staffRole && <><dt>{t("Cliente")}</dt><dd>#{detail.id_cliente}</dd></>}
      <dt>{t("Extras")}</dt>
      <dd>{detail.extras.length ? detail.extras.map(({ id_extra, cantidad }) => <div key={id_extra}>#{id_extra} × {cantidad}</div>) : "—"}</dd>
    </dl>}
    <div className="button-row">
      <button className="button secondary" type="button" disabled={busy} aria-expanded={!!detail} onClick={() => void run(async () => {
        setDetail(detail ? undefined : await reservationDetail(record.id_reserva));
      })}>{t(detail ? "Ocultar detalle" : "Ver detalle")}</button>
      {canChange && (!staffRole || canAccess(staffRole, "reservations", "edit")) &&
        <button className="button secondary" type="button" disabled={busy} onClick={() => show("edit")}>{t(inProgress ? "Extender" : "Modificar")}</button>}
      {canCancel && (!staffRole || canAccess(staffRole, "reservations", "cancel")) &&
        <button className="button secondary" type="button" disabled={busy} onClick={() => show("cancel")}>{t("Cancelar")}</button>}
      {upcoming && pending && staffRole && canAccess(staffRole, "reservations", "edit") &&
        <button className="button secondary" type="button" disabled={busy} onClick={() => show("confirm")}>{t("Confirmar reserva")}</button>}
      {!upcoming && current.estado === "confirmada" && staffRole && canAccess(staffRole, "reservations", "edit") &&
        <button className="button secondary" type="button" disabled={busy} onClick={() => show("no-show")}>{t("Registrar inasistencia")}</button>}
      {upcoming && current.estado === "confirmada" && current.id_categoria_reservada && current.id_sucursal_salida &&
        staffRole && canAccess(staffRole, "reservations", "replace") &&
        <button className="button secondary" type="button" disabled={busy} onClick={selectReplacement}>{t("Reemplazar vehículo")}</button>}
    </div>
    {staffRole && (staffRole === "counter" || staffRole === "owner") &&
      <NoticeSender reservation={current.id_reserva} state={current.estado} />}
    {(action === "edit" || action === "replace") && <form className="stack" key={action}
      onSubmit={(event) => void quoteChange(event)} onChange={() => setPreview(undefined)}>
      {action === "replace" ? <label>{t("Vehículo")}<select name="vehicle" required defaultValue="">
        <option value="">{t("Elige un vehículo")}</option>{replacements.map((item) =>
          <option key={item.id_vehiculo} value={item.id_vehiculo}>{item.placa} · {item.model.nombre_modelo}</option>)}
      </select></label> : <>
        {!inProgress && <label>{t("Recogida")}<input name="start" type="datetime-local" required defaultValue={current.fecha_inicio.slice(0, 16)} /></label>}
        <label>{t("Devolución")}<input name="end" type="datetime-local" required defaultValue={current.fecha_fin.slice(0, 16)} /></label>
      </>}
      <button className="button secondary" disabled={busy}>{t("Cotizar cambios")}</button>
      {preview && <><QuoteBreakdown quote={preview.quote} />
        <p>{t("Diferencia respecto al total anterior")} · {formatMoney(preview.quote.total - Number(current.costo_total))}</p>
        <button className="button" type="button" disabled={busy || !preview.quote.reservation_fingerprint}
          onClick={() => void mutate()}>{t("Guardar")}</button></>}
    </form>}
    {(action === "cancel" || action === "no-show") && <form className="stack" onSubmit={(event) => {
      event.preventDefault();
      const data = new FormData(event.currentTarget);
      void mutate(exception ? { porcentaje: String(data.get("percent")), motivo: String(data.get("reason")) } : undefined);
    }}>
      <p>{t(action === "cancel"
        ? "Reembolso del anticipo: 100 % con al menos 48 horas, 50 % antes del día de recogida con menos de 48 horas y 0 % el mismo día. La garantía se devuelve completa."
        : "Confirma que el cliente no se presentó a la recogida.")}</p>
      {staffRole === "owner" && (action === "no-show" || current.fecha_inicio.slice(0, 10) ===
        new Intl.DateTimeFormat("sv-SE", { timeZone: "America/La_Paz" }).format(new Date())) &&
        <label className="check"><input type="checkbox" checked={exception} onChange={(event) => setException(event.target.checked)} />
          {t("Autorizar una excepción de reembolso")}</label>}
      {exception && <>
        <label>{t("Porcentaje de reembolso")}<input name="percent" type="number" min="0.01" max="100" step="0.01" required /></label>
        <label>{t("Motivo")}<input name="reason" minLength={3} maxLength={500} required /></label>
      </>}
      <button className="button" disabled={busy}>{t(action === "cancel" ? "Confirma la cancelación" : "Confirmar inasistencia")}</button>
    </form>}
    {action === "confirm" && <div className="stack">
      <p>{t("La confirmación requiere que se acredite el anticipo.")}</p>
      <button className="button" type="button" disabled={busy} onClick={() => void mutate()}>{t("Verificar anticipo y confirmar")}</button>
    </div>}
    {message && <p className="error" role="alert">{message}</p>}
  </article>;
}
