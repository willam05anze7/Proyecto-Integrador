"use client";

import { getDecisionReports, type ReportGroup } from "../../app/services/reports.service";
import { formatMoney } from "../../lib/format";
import { usePreferences } from "../layout/preferences";
import { ResourceState } from "../ui/resource-state";
import { useResource } from "../ui/use-resource";
import { downloadReport } from "../../app/services/export.service";
import { USE_MOCKS } from "../../app/services/catalog.service";
import { RemoteDecisions } from "./remote-decisions";

export function Decisions({ mode }: { mode: "overview" | "report" }) {
  return USE_MOCKS ? <DemoDecisions mode={mode} /> : <RemoteDecisions mode={mode} />;
}

function DemoDecisions({ mode }: { mode: "overview" | "report" }) {
  const { t, error } = usePreferences();
  const resource = useResource(getDecisionReports);
  if (!resource.value || resource.failed) return <ResourceState {...resource} />;
  const data = resource.value;
  const peak = Math.max(1, ...data.months.map(({ value }) => value));
  return <div className="stack">
    <div className="category-list">
      {data.metrics.map(({ label, value, detail }) => <article className="panel-card metric" key={label}>
        <span>{t(label)}</span><strong>{value}</strong>
        {detail && <small>{t("Mes anterior")} · {detail}</small>}
      </article>)}
    </div>
    <section className="panel-card stack">
      <h2>{t("Ingresos por mes")}</h2>
      <div className="report-bars">{data.months.map(({ label, value }) => <div className="report-bar" key={label}>
        <span>{label}</span><meter min={0} max={peak} value={value} aria-label={`${t("Ingresos por mes")} ${label}`} /><strong>{formatMoney(value)}</strong>
      </div>)}</div>
    </section>
    <div className="category-list">{data.groups.map((group) => <ReportTable group={group} key={group.name} />)}</div>
    {mode === "overview" ? <details className="panel-card"><summary>{t("Indicadores pendientes de integración")}</summary>
      <ul>{["Ventas por temporada", "Pérdidas de ingresos", "Desempeño por sucursal y empleado"].map((title) => <li key={title}>{t(title)}</li>)}</ul>
    </details> : <div className="button-row print-hidden">
      <button className="button secondary" onClick={() => window.print()}>{t("Imprimir o guardar PDF")}</button>
      <button className="button secondary" onClick={() => void downloadReport(data.groups, t).catch((reason: unknown) => window.alert(error(reason)))}>{t("Exportar Excel")}</button>
    </div>}
  </div>;
}

function ReportTable({ group }: { group: ReportGroup }) {
  const { t } = usePreferences();
  return <section className="panel-card stack">
    <h2>{t(group.name)}</h2>
    {group.rows.length ? <ul className="records">{group.rows.map((row, index) => <li key={`${row.label}-${index}`}>
      <span>{t(row.label)}</span><div><strong>{row.value}</strong>{row.detail && <small className="metric-detail">{row.detail}</small>}</div>
    </li>)}</ul> : <p>{t("No hay registros.")}</p>}
  </section>;
}
