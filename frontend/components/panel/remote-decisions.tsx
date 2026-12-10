"use client";

import { useCallback, useState, type FormEvent } from "react";
import { business } from "../../app/services/business.service";
import { downloadReport } from "../../app/services/export.service";
import { usePreferences } from "../layout/preferences";
import { ResourceState } from "../ui/resource-state";
import { useResource } from "../ui/use-resource";

const reports: Record<string, string> = {
  dashboard: "Indicadores", financial: "Movimientos financieros", revenue: "Cobros por período",
  costs: "Costos", "vehicle-profitability": "Resultado por vehículo", fleet: "Flota",
  reservations: "Reservas", rentals: "Alquileres", customers: "Clientes", receivables: "Cuentas por cobrar",
  maintenance: "Mantenimiento", incidents: "Incidentes", "cash-closings": "Cierre de caja", "monthly-summary": "Resumen mensual",
};

function defaultPeriod() {
  const [year, month] = new Intl.DateTimeFormat("sv-SE", {
    timeZone: "America/La_Paz", year: "numeric", month: "2-digit",
  }).format(new Date()).split("-");
  return {
    start: `${year}-${month}-01`,
    end: new Date(Date.UTC(Number(year), Number(month), 1)).toISOString().slice(0, 10),
  };
}

export function RemoteDecisions({ mode }: { mode: "overview" | "report" }) {
  const { t, error } = usePreferences();
  const [query, setQuery] = useState(() => ({
    kind: mode === "overview" ? "dashboard" : "monthly-summary", filters: new URLSearchParams(defaultPeriod()).toString(), offset: 0,
  }));
  const [exportError, setExportError] = useState("");
  const load = useCallback(async () => {
    const filters = new URLSearchParams(query.filters);
    filters.set("offset", String(query.offset));
    return { query, report: await business.report(query.kind, filters) };
  }, [query]);
  const resource = useResource(load);
  const data = !resource.failed && resource.value?.query === query ? resource.value.report : undefined;

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const values = new FormData(event.currentTarget);
    const filters = new URLSearchParams();
    for (const key of ["start", "end", "vehicle", "grouping"]) {
      const value = String(values.get(key) ?? "");
      if (value) filters.set(key, value);
    }
    setExportError("");
    setQuery({ kind: String(values.get("kind")), filters: filters.toString(), offset: 0 });
  }

  const groups = data?.groups.map((group) => ({
    name: group.name,
    rows: group.rows.map((row) => ({ label: row.label, value: row.value ?? t("Sin verificar"), detail: row.detail ?? undefined })),
  }));
  const period = defaultPeriod();

  return <section className="stack">
    <form className="panel-card field-grid print-hidden" onSubmit={submit}>
      <label>{t("Reporte")}<select name="kind" defaultValue={query.kind}>
        {Object.entries(reports).map(([key, label]) => <option key={key} value={key}>{t(label)}</option>)}
      </select></label>
      <label>{t("Desde")}<input type="date" name="start" required defaultValue={period.start} /></label>
      <label>{t("Antes de")}<input type="date" name="end" required defaultValue={period.end} /></label>
      <label>{t("Vehículo")}<input type="number" name="vehicle" min={1} max={2147483647} /></label>
      <label>{t("Agrupar cobros")}<select name="grouping">
        {[["day", "Día"], ["month", "Mes"], ["year", "Año"], ["vehicle", "Vehículo"],
          ["employee", "Empleado"], ["method", "Método de pago"]].map(([key, label]) =>
          <option value={key} key={key}>{t(label)}</option>)}
      </select></label>
      <button className="button">{t("Consultar")}</button>
    </form>
    {data && groups ? <>
      <div className="panel-card stack">
        <h2>{t(reports[query.kind])} · AutoRuta</h2>
        <span>{t("Sucursal")} #{data.branch} · {data.start} → {data.end} · {data.generated_at}</span>
        {data.partial && <p className="notice">{t("Información parcial")} · {data.unavailable.map(t).join(" · ")}</p>}
      </div>
      {groups.map((group) => <section key={group.name} className="panel-card stack">
        <h2>{t(group.name)}</h2>
        {(group.name === "Estado actual de flota" || group.name === "Cobros brutos acreditados") &&
          group.rows.length > 0 && <div className="report-bars" aria-hidden="true">{group.rows.map((row) => {
            // Se compara únicamente con observaciones de la misma moneda o unidad.
            const max = Math.max(1, ...group.rows.filter((point) => point.detail === row.detail)
              .map((point) => Number(point.value)).filter(Number.isFinite));
            const value = Number(row.value);
            return Number.isFinite(value) && value >= 0 ? <div key={`bar:${row.label}:${row.detail ?? ""}`} className="report-bar">
              <span>{t(row.label)}</span><meter min={0} max={max} value={value} /><strong>{row.value} {row.detail}</strong>
            </div> : null;
          })}</div>}
        {group.rows.length ? <ul className="records">{group.rows.map((row) => <li key={`${row.label}:${row.detail ?? ""}`}>
          <span>{t(row.label)}</span><strong>{row.value} {row.detail}</strong>
        </li>)}</ul> : <p>{t("No hay registros.")}</p>}
      </section>)}
      {groups.length > 0 && <div className="button-row print-hidden">
        <button className="button secondary" disabled={!query.offset} onClick={() => setQuery({ ...query, offset: query.offset - 25 })}>{t("Anterior")}</button>
        <button className="button secondary" disabled={!groups.some(({ rows }) => rows.length >= 25)} onClick={() => setQuery({ ...query, offset: query.offset + 25 })}>{t("Siguiente")}</button>
      </div>}
      {mode === "report" && groups.length > 0 && <div className="button-row print-hidden">
        <a className="button secondary" href={`/api/business/reports/${query.kind}/export?${query.filters}&offset=${query.offset}`}>
          {t("Exportar PDF")}
        </a>
        <button className="button secondary" onClick={() => {
          void downloadReport([{ name: "AutoRuta", rows: [
            { label: reports[query.kind], value: `${data.start} → ${data.end}`, detail: data.generated_at },
            { label: "Sucursal", value: String(data.branch) },
            ...data.unavailable.map((label) => ({ label: "Información parcial", value: label })),
          ] }, ...groups], t).catch((reason: unknown) => setExportError(error(reason)));
        }}>{t("Exportar Excel")}</button>
      </div>}
    </> : <ResourceState {...resource} />}
    {exportError && <p className="notice error" role="alert">{exportError}</p>}
  </section>;
}
