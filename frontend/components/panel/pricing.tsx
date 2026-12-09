"use client";

import { useCallback, useEffect, useState, type FormEvent } from "react";
import {
  getPricingQuote,
  loadPricingData,
  pricingRequest,
  submitDiscountRequest,
  type DiscountRequest,
  type DiscountRule,
  type PricingCategory,
  type RentalQuote,
} from "../../app/services/pricing.service";
import type { Role } from "../../lib/permissions";
import { formatMoney } from "../../lib/format";
import { usePreferences } from "../layout/preferences";
import { ResourceState } from "../ui/resource-state";
import { useResource } from "../ui/use-resource";
import { Tabs } from "../ui/tabs";
import { QuoteBreakdown } from "../reservation/quote-breakdown";

type Field = { key: string; label: string; type?: "number" | "date" | "checkbox"; step?: string; optional?: boolean };
type ResourceKind = "seasons" | "extras" | "mileage-plans" | "discounts";

const resourceFields: Record<ResourceKind, readonly Field[]> = {
  seasons: [
    { key: "nombre", label: "Nombre" },
    { key: "fecha_inicio", label: "Vigencia desde", type: "date" },
    { key: "fecha_fin", label: "Vigencia hasta", type: "date" },
    { key: "porcentaje_incremento", label: "Incremento (%)", type: "number", step: "0.01" },
  ],
  extras: [
    { key: "nombre", label: "Nombre" },
    { key: "costo_unitario", label: "Costo unitario", type: "number", step: "0.01" },
  ],
  "mileage-plans": [
    { key: "nombre", label: "Nombre" },
    { key: "kilometros_diarios", label: "Km incluidos por día", type: "number", step: "1" },
    { key: "costo_diario", label: "Costo por día", type: "number", step: "0.01" },
    { key: "costo_kilometro_adicional", label: "Costo por km adicional", type: "number", step: "0.01" },
    { key: "activo", label: "Activo", type: "checkbox" },
  ],
  discounts: [
    { key: "nombre", label: "Nombre" },
    { key: "porcentaje", label: "Descuento (%)", type: "number", step: "0.01" },
    { key: "fecha_inicio", label: "Vigencia desde", type: "date", optional: true },
    { key: "fecha_fin", label: "Vigencia hasta", type: "date", optional: true },
    { key: "activo", label: "Activo", type: "checkbox" },
  ],
};

const resourceLabels: Record<ResourceKind, string> = {
  seasons: "Temporadas",
  extras: "Servicios adicionales",
  "mileage-plans": "Planes de kilometraje",
  discounts: "Reglas de descuento",
};

const resourceId: Record<ResourceKind, string> = {
  seasons: "id_temporada",
  extras: "id_extra",
  "mileage-plans": "id",
  discounts: "id",
};

export function PricingWorkspace({ role, canManage }: { role: Role; canManage: boolean }) {
  const { t } = usePreferences();
  const load = useCallback(() => loadPricingData(), []);
  const resource = useResource(load);
  if (!resource.value || resource.failed) return <ResourceState {...resource} />;
  const data = resource.value;
  const tabs = [
    { key: "rates", label: t("Tarifas por categoría"), content: <RateSection rows={data.categories} canManage={canManage} reload={resource.retry} /> },
    { key: "seasons", label: t("Temporadas"), content: <PricingRecords kind="seasons" rows={data.seasons} canManage={canManage} reload={resource.retry} /> },
    { key: "mileage", label: t("Kilometraje"), content: <PricingRecords kind="mileage-plans" rows={data.mileagePlans} canManage={canManage} reload={resource.retry} /> },
    { key: "extras", label: t("Extras"), content: <PricingRecords kind="extras" rows={data.extras} canManage={canManage} reload={resource.retry} /> },
    { key: "discounts", label: t("Descuentos"), content: <PricingRecords kind="discounts" rows={data.discounts} canManage={canManage} reload={resource.retry} /> },
    { key: "quote", label: t("Cotizar"), content: <DiscountAndQuote role={role} rules={data.discounts} /> },
  ] as const;
  return <section className="pricing-workspace">
    <p className="notice">{t("Las tarifas se administran por categoría. La cotización usa los datos vigentes del servidor y no modifica una reserva.")}</p>
    <Tabs label={t("Módulo de tarifas")} tabs={tabs} />
  </section>;
}

function RateSection({ rows, canManage, reload }: {
  rows: PricingCategory[]; canManage: boolean; reload: () => void;
}) {
  const { t, error } = usePreferences();
  const [editing, setEditing] = useState<number>();
  const [message, setMessage] = useState("");
  const [saving, setSaving] = useState(false);

  async function save(category: PricingCategory, event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const data = new FormData(event.currentTarget);
    setSaving(true);
    setMessage("");
    try {
      await pricingRequest(`/rates/categories/${category.id_categoria}`, "PUT", {
        tarifa_dia: Number(data.get("tarifa_dia")),
        tarifa_semana: Number(data.get("tarifa_semana")),
        tarifa_mes: Number(data.get("tarifa_mes")),
      });
      setEditing(undefined);
      reload();
    } catch (reason) {
      setMessage(error(reason));
    } finally {
      setSaving(false);
    }
  }

  return <section className="panel-card stack">
    <div className="section-heading"><div><h2>{t("Tarifas por categoría")}</h2><p className="muted">{t("Define precios en bolivianos por día, semana y mes.")}</p></div></div>
    <div className="pricing-grid">
      {rows.map((category) => <article className="pricing-card" key={category.id_categoria}>
        <div className="section-heading">
          <div><h3>{t(category.nombre)}</h3><span className={category.tarifa ? "status" : "muted"}>
            {category.tarifa ? t("Configurada") : t("Pendiente de configurar")}
          </span></div>
          {canManage && <button className="button secondary" type="button"
            onClick={() => { setEditing(editing === category.id_categoria ? undefined : category.id_categoria); setMessage(""); }}>
            {t(editing === category.id_categoria ? "Cerrar" : category.tarifa ? "Editar" : "Configurar")}
          </button>}
        </div>
        {category.tarifa && <dl className="breakdown">
          <div><dt>{t("Por día")}</dt><dd>{formatMoney(category.tarifa.tarifa_dia)}</dd></div>
          <div><dt>{t("Por semana")}</dt><dd>{formatMoney(category.tarifa.tarifa_semana)}</dd></div>
          <div><dt>{t("Por mes")}</dt><dd>{formatMoney(category.tarifa.tarifa_mes)}</dd></div>
        </dl>}
        {!category.tarifa && <p className="muted">{t("Configura una tarifa para habilitar las cotizaciones de esta categoría.")}</p>}
        {editing === category.id_categoria && <form className="field-grid" onSubmit={(event) => void save(category, event)}>
          {([
            ["tarifa_dia", "Tarifa diaria", category.tarifa?.tarifa_dia ?? ""],
            ["tarifa_semana", "Tarifa semanal (7 días)", category.tarifa?.tarifa_semana ?? 0],
            ["tarifa_mes", "Tarifa mensual (30 días)", category.tarifa?.tarifa_mes ?? 0],
          ] as const).map(([name, label, value]) => <label key={name}>{t(label)}
            <input name={name} type="number" min={name === "tarifa_dia" ? "0.01" : "0"} step="0.01" defaultValue={value} required />
          </label>)}
          <div className="button-row"><button className="button" disabled={saving}>{t(saving ? "Guardando…" : "Guardar tarifa")}</button>
            <button type="button" className="button secondary" disabled={saving} onClick={() => setEditing(undefined)}>{t("Cancelar")}</button></div>
        </form>}
      </article>)}
    </div>
    {message && <p className="error" role="alert">{message}</p>}
  </section>;
}

function PricingRecords({ kind, rows, canManage, reload }: {
  kind: ResourceKind; rows: object[]; canManage: boolean; reload: () => void;
}) {
  const { t, error } = usePreferences();
  const [editing, setEditing] = useState<string>();
  const [adding, setAdding] = useState(false);
  const [message, setMessage] = useState("");
  const [busy, setBusy] = useState(false);
  const base = `/${kind}`;
  const fields = resourceFields[kind];
  const idKey = resourceId[kind];

  async function save(event: FormEvent<HTMLFormElement>, id?: string) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    const values = Object.fromEntries(fields.map((field) => {
      if (field.type === "checkbox") return [field.key, form.has(field.key)];
      const value = String(form.get(field.key) ?? "").trim();
      return [field.key, value === "" && field.optional ? null : field.type === "number" ? Number(value) : value];
    }));
    setBusy(true);
    setMessage("");
    try {
      await pricingRequest(id ? `${base}/${encodeURIComponent(id)}` : base, id ? "PATCH" : "POST", values);
      setAdding(false);
      setEditing(undefined);
      reload();
    } catch (reason) {
      setMessage(error(reason));
    } finally {
      setBusy(false);
    }
  }

  async function remove(id: string) {
    if (!window.confirm(t("¿Eliminar este registro?"))) return;
    setBusy(true);
    setMessage("");
    try {
      await pricingRequest(`${base}/${encodeURIComponent(id)}`, "DELETE");
      reload();
    } catch (reason) {
      setMessage(error(reason));
    } finally {
      setBusy(false);
    }
  }

  const editor = (row?: object, id?: string) => <form className="field-grid pricing-editor" onSubmit={(event) => void save(event, id)}>
    {fields.map((field) => {
      const value = row ? Reflect.get(row, field.key) : field.type === "checkbox" ? true : "";
      if (field.type === "checkbox") return <label className="check" key={field.key}>
        <input name={field.key} type="checkbox" defaultChecked={Boolean(value)} disabled={busy} />{t(field.label)}
      </label>;
      return <label key={field.key}>{t(field.label)}
        <input name={field.key} type={field.type ?? "text"} min={field.type === "number" ? "0" : undefined}
          step={field.step} defaultValue={value ?? ""} required={!field.optional} disabled={busy} />
      </label>;
    })}
    <div className="button-row"><button className="button" disabled={busy}>{t(busy ? "Guardando…" : "Guardar")}</button>
      <button className="button secondary" type="button" disabled={busy} onClick={() => { setAdding(false); setEditing(undefined); }}>{t("Cancelar")}</button></div>
  </form>;

  return <section className="panel-card stack">
    <div className="section-heading"><div><h2>{t(resourceLabels[kind])}</h2></div>
      {canManage && <button className="button" type="button" onClick={() => { setAdding(!adding); setEditing(undefined); }}>
        {t(adding ? "Cancelar" : "Agregar")}
      </button>}
    </div>
    {adding && editor()}
    {rows.length ? <div className="pricing-list">{rows.map((row) => {
      const id = String(Reflect.get(row, idKey));
      return <article className="pricing-row" key={id}>
        <dl className="breakdown">{fields.map((field) => {
          const value = Reflect.get(row, field.key);
          const display = field.type === "checkbox" ? t(value ? "Sí" : "No")
            : field.key.includes("costo") ? formatMoney(Number(value))
              : field.key === "porcentaje" || field.key === "porcentaje_incremento" ? `${value}%`
                : value ?? "—";
          return <div key={field.key}><dt>{t(field.label)}</dt><dd>{display}</dd></div>;
        })}</dl>
        {canManage && <div className="button-row">
          <button className="button secondary" type="button" onClick={() => { setEditing(editing === id ? undefined : id); setAdding(false); }}>{t(editing === id ? "Cerrar" : "Editar")}</button>
          <button className="text-button danger" type="button" disabled={busy} onClick={() => void remove(id)}>{t("Eliminar")}</button>
        </div>}
        {editing === id && editor(row, id)}
      </article>;
    })}</div> : <p className="empty-state">{t("No hay registros.")}</p>}
    {message && <p className="error" role="alert">{message}</p>}
  </section>;
}

function DiscountAndQuote({ role, rules }: { role: Role; rules: DiscountRule[] }) {
  const { t, error } = usePreferences();
  const [vehicleId, setVehicleId] = useState("");
  const [pickup, setPickup] = useState("");
  const [dropoff, setDropoff] = useState("");
  const [percentage, setPercentage] = useState(0);
  const [ruleId, setRuleId] = useState("");
  const [reason, setReason] = useState("");
  const [requestId, setRequestId] = useState("");
  const [quote, setQuote] = useState<RentalQuote>();
  const [requests, setRequests] = useState<DiscountRequest[]>([]);
  const [message, setMessage] = useState("");
  const [busy, setBusy] = useState(false);
  const quoteInput = () => ({
    id_vehiculo: Number(vehicleId), fecha_inicio: pickup, fecha_fin: dropoff,
    extras: [], kilometros_estimados: 0,
  });

  const refreshRequests = useCallback(async () => {
    const result = await pricingRequest("/discount-requests?pending_only=false");
    if (!Array.isArray(result)) throw new Error("invalidDiscountRequests");
    setRequests(result as DiscountRequest[]);
  }, []);

  useEffect(() => {
    void refreshRequests().catch((reason: unknown) => setMessage(error(reason)));
  }, [refreshRequests, error]);

  async function calculate(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setBusy(true);
    setMessage("");
    try {
      const direct = requestId ? undefined : percentage;
      const result = await getPricingQuote(quoteInput(), true, {
        ...(direct === undefined || ruleId ? {} : { descuento_porcentaje: direct }),
        ...(ruleId && !requestId ? { id_regla_descuento: ruleId } : {}),
        ...(requestId ? { id_solicitud_descuento: requestId } : {}),
      });
      setQuote(result);
    } catch (reasonValue) {
      setQuote(undefined);
      setMessage(error(reasonValue));
    } finally {
      setBusy(false);
    }
  }

  async function requestApproval() {
    setBusy(true);
    setMessage("");
    try {
      await submitDiscountRequest({ ...quoteInput(), porcentaje: percentage, motivo: reason });
      setMessage(t("Solicitud enviada al administrador."));
      setReason("");
      await refreshRequests();
    } catch (reasonValue) {
      setMessage(error(reasonValue));
    } finally {
      setBusy(false);
    }
  }

  async function decide(id: string, approved: boolean) {
    setBusy(true);
    setMessage("");
    try {
      await pricingRequest(`/discount-requests/${encodeURIComponent(id)}`, "PATCH", { aprobada: approved });
      await refreshRequests();
    } catch (reasonValue) {
      setMessage(error(reasonValue));
    } finally {
      setBusy(false);
    }
  }

  return <div className="pricing-grid">
    <section className="panel-card stack">
      <h2>{t("Cotización del alquiler")}</h2>
      <p className="muted">{t("Ingresa el identificador de un vehículo para obtener un cálculo actualizado desde el backend.")}</p>
      <form className="field-grid" onSubmit={(event) => void calculate(event)}>
        <label>{t("ID del vehículo")}<input type="number" min="1" step="1" required value={vehicleId} onChange={(event) => setVehicleId(event.target.value)} /></label>
        <label>{t("Recogida")}<input type="datetime-local" required value={pickup} onChange={(event) => setPickup(event.target.value)} /></label>
        <label>{t("Devolución")}<input type="datetime-local" required value={dropoff} onChange={(event) => setDropoff(event.target.value)} /></label>
        <label>{t("Descuento solicitado (%)")}<input type="number" min="0" max="100" step="0.01" value={percentage} onChange={(event) => { setPercentage(Number(event.target.value)); setRequestId(""); setRuleId(""); }} /></label>
        {rules.length > 0 && <label>{t("Regla de descuento")}
          <select value={ruleId} onChange={(event) => { setRuleId(event.target.value); setRequestId(""); setPercentage(0); }}>
            <option value="">{t("Sin regla")}</option>
            {rules.filter((rule) => rule.activo).map((rule) => <option value={rule.id} key={rule.id}>{t(rule.nombre)} · {rule.porcentaje}%</option>)}
          </select>
        </label>}
        {requests.some((request) => request.estado === "aprobada") && <label>{t("Autorización aprobada")}
          <select value={requestId} onChange={(event) => { setRequestId(event.target.value); setPercentage(0); setRuleId(""); }}>
            <option value="">{t("Sin autorización")}</option>
            {requests.filter((request) => request.estado === "aprobada").map((request) => <option key={request.id} value={request.id}>
              {request.porcentaje}% · {request.id.slice(0, 8)}
            </option>)}
          </select>
        </label>}
        <button className="button" disabled={busy}>{t(busy ? "Calculando…" : "Calcular cotización")}</button>
      </form>
      {role !== "owner" && <div className="row-editor stack">
        <h3>{t("Solicitar autorización")}</h3>
        <p className="muted">{t(role === "billing" ? "El cajero puede aplicar hasta 10% directamente; los descuentos mayores requieren autorización." : "El vendedor necesita autorización del administrador para aplicar descuentos.")}</p>
        <label>{t("Motivo")}<textarea minLength={3} maxLength={500} value={reason} onChange={(event) => setReason(event.target.value)} /></label>
        <button className="button secondary" type="button" disabled={busy || !percentage || (role === "billing" && percentage <= 10) || !vehicleId || !pickup || !dropoff || reason.trim().length < 3}
          onClick={() => void requestApproval()}>{t("Enviar solicitud")}</button>
      </div>}
      {message && <p className="notice" role="status">{message}</p>}
      {quote && <QuoteBreakdown quote={quote} />}
    </section>
    <DiscountRequests rows={requests} role={role} busy={busy} decide={decide} refresh={refreshRequests} />
  </div>;
}

function DiscountRequests({ rows, role, busy, decide, refresh }: {
  rows: DiscountRequest[]; role: Role; busy: boolean;
  decide: (id: string, approved: boolean) => Promise<void>; refresh: () => Promise<void>;
}) {
  const { t, error } = usePreferences();
  const [message, setMessage] = useState("");
  async function load() {
    try {
      await refresh();
      setMessage("");
    } catch (reason) {
      setMessage(error(reason));
    }
  }
  return <section className="panel-card stack">
    <div className="section-heading"><h2>{t("Solicitudes de descuento")}</h2>
      <button className="button secondary" type="button" disabled={busy} onClick={() => void load()}>{t("Actualizar")}</button>
    </div>
    {rows.length ? <div className="pricing-list">{rows.map((request) => <article className="pricing-row" key={request.id}>
      <dl className="breakdown">
        <div><dt>{t("Descuento solicitado")}</dt><dd>{request.porcentaje}%</dd></div>
        <div><dt>{t("Estado")}</dt><dd>{t(request.estado)}</dd></div>
        <div><dt>{t("Motivo")}</dt><dd>{request.motivo}</dd></div>
        <div><dt>{t("Solicitud")}</dt><dd>{request.id.slice(0, 8)}</dd></div>
      </dl>
      {role === "owner" && request.estado === "pendiente" && <div className="button-row">
        <button className="button" type="button" disabled={busy} onClick={() => void decide(request.id, true)}>{t("Autorizar")}</button>
        <button className="button secondary" type="button" disabled={busy} onClick={() => void decide(request.id, false)}>{t("Rechazar")}</button>
      </div>}
    </article>)}</div> : <p className="empty-state">{t("No hay solicitudes.")}</p>}
    {message && <p className="error" role="alert">{message}</p>}
  </section>;
}
