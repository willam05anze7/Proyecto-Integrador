"use client";

import { useCallback, useRef, useState, type FormEvent, type ReactNode } from "react";
import {
  uploadIncidentImage, workshopOperation, WorkshopOperationError, type ChargeRow, type Fitness, type IncidentRow,
  type MaintenanceRow, type WorkshopRow,
} from "../../app/services/remote-workshop.service";
import type { Role } from "../../lib/permissions";
import { usePreferences } from "../layout/preferences";
import { useResource } from "../ui/use-resource";

type Field = { key: string; label: string; type?: string; optional?: boolean; options?: string[] };
type Intent = { path: string; method: string; body: Record<string, unknown> };

function Failure({ error, retry }: { error: unknown; retry: () => void }) {
  const { t } = usePreferences();
  const status = error instanceof WorkshopOperationError ? error.status : 503;
  return <p className="notice error" role="alert">{t(status === 503 ? "Fuente operativa no disponible." :
    status === 409 ? "La operación tiene un conflicto." : "No se pudo completar la operación.")}{" "}
    <button type="button" className="button secondary" onClick={retry}>{t("Reintentar")}</button></p>;
}

function Query<Value>({ path, children }: { path: string; children: (value: Value) => ReactNode }) {
  const { t } = usePreferences();
  const load = useCallback(() => workshopOperation<Value>(path), [path]);
  const resource = useResource(load);
  if (resource.failed) return <Failure error={resource.error} retry={resource.retry} />;
  if (resource.value === undefined) return <p role="status">{t("Cargando…")}</p>;
  return children(resource.value);
}

function Page<Value>({ path, children }: { path: string; children: (rows: Value[]) => ReactNode }) {
  const { t } = usePreferences();
  const [offset, setOffset] = useState(0);
  const url = `${path}${path.includes("?") ? "&" : "?"}limit=25&offset=${offset}`;
  return <Query<Value[]> key={url} path={url}>{(rows) => <>
    {rows.length ? children(rows) : <p>{t("No hay registros.")}</p>}
    <div className="field-grid">
      <button className="button secondary" disabled={offset === 0} onClick={() => setOffset(offset - 25)}>{t("Anterior")}</button>
      <button className="button secondary" disabled={rows.length < 25} onClick={() => setOffset(offset + 25)}>{t("Siguiente")}</button>
    </div>
  </>}</Query>;
}

function Form({ title, path, fields, method = "POST", values, revision, refresh, onSaved }: {
  title: string; path: string; fields: Field[]; method?: string; values?: Record<string, string | number | boolean | null>;
  revision?: number; refresh?: () => void; onSaved?: (result: Record<string, unknown>) => void;
}) {
  const { t } = usePreferences();
  const busy = useRef(false);
  const [sending, setSending] = useState(false);
  const [pending, setPending] = useState<Intent>();
  const [failure, setFailure] = useState<unknown>();
  const [saved, setSaved] = useState(false);

  async function send(intent: Intent) {
    if (busy.current) return;
    busy.current = true;
    setSending(true);
    setPending(intent);
    setFailure(undefined);
    setSaved(false);
    try {
      const result = await workshopOperation<Record<string, unknown>>(intent.path, intent.method, intent.body);
      setSaved(true);
      setPending(undefined);
      refresh?.();
      onSaved?.(result);
    } catch (error) {
      setFailure(error);
      if (error instanceof WorkshopOperationError && [401, 403, 404, 422].includes(error.status)) setPending(undefined);
    } finally { busy.current = false; setSending(false); }
  }

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (pending || saved) return;
    const data = new FormData(event.currentTarget);
    const body: Record<string, unknown> = { key: crypto.randomUUID() };
    if (revision !== undefined) body.revision = revision;
    for (const field of fields) {
      const value = String(data.get(field.key) ?? "").trim();
      if (field.type === "checkbox") body[field.key] = data.has(field.key);
      else if (value && field.type === "number") body[field.key] = Number(value);
      else if (value && field.type === "datetime-local") body[field.key] = `${value}:00-04:00`;
      else if (value) body[field.key] = value;
    }
    void send({ path, method, body });
  }

  return <form className="panel-card stack" onSubmit={submit}>
    <h2>{t(title)}</h2>
    <fieldset className="field-grid" disabled={sending || !!pending || saved}>
      {fields.map((field) => <label key={field.key}>{t(field.label)}
        {field.options ? <select name={field.key} defaultValue={String(values?.[field.key] ?? field.options[0])}>
          {field.options.map((option) => <option key={option} value={option}>{t(option)}</option>)}
        </select> : <input name={field.key} type={field.type === "decimal" ? "text" : field.type ?? "text"}
          inputMode={field.type === "decimal" ? "decimal" : undefined}
          min={field.type === "number" ? 0 : undefined} max={field.type === "number" ? 2147483647 : undefined}
          pattern={field.type === "decimal" ? "[0-9]{1,18}([.][0-9]{1,10})?" : undefined}
          required={!field.optional && field.type !== "checkbox"}
          defaultChecked={field.type === "checkbox" ? values?.[field.key] === true : undefined}
          defaultValue={field.type !== "checkbox" ? String(values?.[field.key] ?? "") : undefined} />}
      </label>)}
    </fieldset>
    {!saved && !pending && <button className="button" disabled={sending}>{t("Guardar")}</button>}
    {failure !== undefined && <Failure error={failure} retry={() => { if (pending) void send(pending); else setFailure(undefined); }} />}
    {pending && <p role="status">{t("Conserva esta pantalla para reintentar con la misma clave.")}</p>}
    {saved && <p role="status">{t("Registrado.")}{" "}{revision === undefined &&
      <button type="button" className="button secondary" onClick={() => setSaved(false)}>{t("Nuevo movimiento")}</button>}</p>}
  </form>;
}

function SearchRecord({ label, children }: { label: string; children: (record: number) => ReactNode }) {
  const { t } = usePreferences();
  const [record, setRecord] = useState<number>();
  return <section className="panel-card stack"><form className="field-grid" onSubmit={(event) => {
    event.preventDefault();
    setRecord(Number(new FormData(event.currentTarget).get("record")));
  }}>
    <label>{t(label)}<input name="record" type="number" min="1" max="2147483647" required /></label>
    <button className="button secondary">{t("Consultar")}</button>
  </form>{record && children(record)}</section>;
}

const workshopFields: Field[] = [
  { key: "name", label: "Nombre" }, { key: "address", label: "Dirección" }, { key: "phone", label: "Teléfono" },
];
const maintenanceFields: Field[] = [
  { key: "vehicle_id", label: "Vehículo", type: "number" }, { key: "workshop_id", label: "Taller", type: "number" },
  { key: "kind", label: "Tipo de mantenimiento", options: ["preventivo", "correctivo"] },
  { key: "scheduled_on", label: "Fecha programada", type: "date" },
  { key: "target_mileage", label: "Kilometraje objetivo", type: "number", optional: true },
  { key: "urgent", label: "Urgente", type: "checkbox" }, { key: "oil_change", label: "Cambio de aceite", type: "checkbox" },
  { key: "description", label: "Descripción" },
  { key: "estimate", label: "Costo estimado", type: "decimal", optional: true }, { key: "currency", label: "Moneda" },
];
const approval: Field = { key: "authorization_id", label: "Autorización" };

function MaintenanceList({ rows }: { rows: MaintenanceRow[] }) {
  const { t } = usePreferences();
  return <ul className="records">{rows.map((row) => <li key={row.id_mantenimiento}>
    <div>#{row.id_mantenimiento} · {t("Vehículo")} #{row.id_vehiculo} · {t("Taller")} #{row.id_taller} · {t(row.tipo_mantenimiento)}
      <p>{row.fecha_programada} · {t(row.estado_mantenimiento ?? "Registro histórico")}
        {row.autoruta_started_at && !row.autoruta_completed_at && <> · {t("En taller")}</>}
        {row.autoruta_urgent && <> · {t("Urgente")}</>}</p>
      {row.autoruta_result && <p>{row.autoruta_result}</p>}
    </div><strong>{row.costo_total ?? row.costo_estimado ?? "—"} {row.autoruta_currency}</strong>
  </li>)}</ul>;
}

function MaintenanceDetail({ record, manage, authorize }: { record: number; manage: boolean; authorize: boolean }) {
  const { t } = usePreferences();
  const [version, setVersion] = useState(0);
  const refresh = () => setVersion(version + 1);
  return <Query<MaintenanceRow> key={version} path={`maintenances/${record}`}>{(row) => <>
    <MaintenanceList rows={[row]} />
    {authorize && row.autoruta_revision && !row.autoruta_started_at && (row.autorizacion_pendiente ?
      <p role="status">{t("Ingreso a taller autorizado")}</p> :
      <Form title="Autorizar ingreso a taller" path={`maintenances/${record}/authorize-entry`}
        revision={row.autoruta_revision} fields={[]} refresh={refresh} />)}
    {manage && row.autoruta_revision && row.autoruta_completed_at && <Form title="Verificar salida de taller"
      path={`maintenances/${record}/release`} revision={row.autoruta_revision} fields={[]} refresh={refresh} />}
    {manage && row.autoruta_revision && !row.autoruta_completed_at && (row.autoruta_started_at ?
      <Form title="Finalizar mantenimiento" path={`maintenances/${record}/complete`} revision={row.autoruta_revision} refresh={refresh}
        fields={[{ key: "mileage", label: "Kilometraje", type: "number" }, { key: "actual_cost", label: "Costo cobrado", type: "decimal" }, { key: "result", label: "Resultado" }]} />
      : <>
        <Form title="Actualizar mantenimiento" path={`maintenances/${record}`} method="PATCH" revision={row.autoruta_revision}
          values={{ vehicle_id: row.id_vehiculo, workshop_id: row.id_taller, kind: row.tipo_mantenimiento,
            scheduled_on: row.fecha_programada, estimate: row.costo_estimado, currency: row.autoruta_currency,
            urgent: row.autoruta_urgent, oil_change: row.autoruta_oil_change ?? false, description: row.autoruta_description,
            target_mileage: row.autoruta_target_mileage }}
          fields={maintenanceFields} refresh={refresh} />
        <Form title="Ingresar a taller" path={`maintenances/${record}/start`} revision={row.autoruta_revision} refresh={refresh}
          values={{ authorization_id: row.autorizacion_pendiente ?? null }}
          fields={[{ key: "mileage", label: "Kilometraje", type: "number" }, { key: "expected_exit", label: "Salida prevista", type: "date" }, approval]} />
      </>)}
  </>}</Query>;
}

export function RemoteWorkshop({ role }: { role: Role }) {
  const { t } = usePreferences();
  const [version, setVersion] = useState(0);
  const refresh = () => setVersion((current) => current + 1);
  const [search, setSearch] = useState("");
  return <div className="stack">
    {role === "owner" && <Form title="Registrar taller" path="workshops" fields={workshopFields} refresh={refresh} />}
    {role === "maintenance" && <Form title="Programar mantenimiento" path="maintenances" fields={maintenanceFields} refresh={refresh} />}
    <section className="panel-card stack">
      <h2>{t("Talleres")}</h2>
      <label>{t("Buscar")}<input value={search} onChange={(event) => setSearch(event.target.value)} /></label>
      <Page<WorkshopRow> key={`${version}:${search}`} path={`workshops?q=${encodeURIComponent(search)}`}>{(rows) =>
        <ul className="records">{rows.map((row) => <li key={row.id_taller}>#{row.id_taller} · {row.nombre} · {row.direccion} · {row.telefono}</li>)}</ul>}
      </Page>
      {role === "owner" && <SearchRecord label="Taller">{(record) =>
        <Query<WorkshopRow> key={`${record}:${version}`} path={`workshops/${record}`}>{(row) =>
          row.autoruta_revision ? <Form title="Actualizar taller" path={`workshops/${record}`} method="PATCH" revision={row.autoruta_revision}
            fields={workshopFields} values={{ name: row.nombre, address: row.direccion, phone: row.telefono }} refresh={refresh} /> :
            <p>{row.nombre} · {t("Registro histórico")}</p>}
        </Query>}</SearchRecord>}
    </section>
    <section className="panel-card stack"><h2>{t("Mantenimientos")}</h2>
      <Page<MaintenanceRow> key={version} path="maintenances">{(rows) => <MaintenanceList rows={rows} />}</Page>
    </section>
    <SearchRecord label="Mantenimiento">{(record) => <MaintenanceDetail key={record} record={record} manage={role === "maintenance"} authorize={role === "owner"} />}</SearchRecord>
    <SearchRecord label="Vehículo">{(record) => <div key={record} className="stack">
      <Query<Fitness> path={`vehicles/${record}/fitness`}>{(row) => <p>{t("Aptitud")} · {t(row.status)}{" "}
        {[...row.reasons, ...row.missing.map((reason) => `${t("Sin verificar")}: ${reason}`)].join(" · ")}</p>}</Query>
      <Query<{ next_mileage: number | null; alert: boolean | null }> path={`vehicles/${record}/oil-service`}>{(row) =>
        <p>{t("Próximo cambio de aceite")} · {row.next_mileage === null ? t("Sin verificar") : `${row.next_mileage} km`}
          {row.alert && <> · {t("Alerta de mantenimiento")}</>}</p>}</Query>
      <Page<MaintenanceRow> path={`vehicles/${record}/maintenances`}>{(rows) => <MaintenanceList rows={rows} />}</Page>
    </div>}</SearchRecord>
  </div>;
}

type Part = { id: number; name: string; quantity: number; minimum: number; below_minimum: boolean; revision: number };

export function RemoteParts({ role }: { role: Role }) {
  const { t } = usePreferences();
  const [version, setVersion] = useState(0);
  const refresh = () => setVersion((previous) => previous + 1);
  return <section className="stack">
    {role === "maintenance" && <Form title="Registrar repuesto" path="workshop-parts" refresh={refresh}
      fields={[{ key: "name", label: "Nombre" }, { key: "quantity", label: "Cantidad", type: "number" },
        { key: "minimum", label: "Mínimo", type: "number" }]} />}
    <Page<Part> key={version} path="workshop-parts">{(rows) => rows.map((row) => <section className="panel-card stack" key={row.id}>
      <p>{row.name} · {t("Cantidad")} {row.quantity} · {t("Mínimo")} {row.minimum} {row.below_minimum && <>· {t("Stock bajo")}</>}</p>
      {role === "maintenance" && <Form title="Descontar repuestos usados" path={`workshop-parts/${row.id}/use`}
        fields={[{ key: "quantity", label: "Cantidad", type: "number" }]} revision={row.revision} refresh={refresh} />}
    </section>)}</Page>
  </section>;
}

const incidentFields: Field[] = [
  { key: "rental_id", label: "Alquiler", type: "number" },
  { key: "kind", label: "Tipo", options: ["choque", "pinchazo", "pérdida de llaves", "robo", "batería", "otros"] },
  { key: "occurred_at", label: "Fecha efectiva (La Paz)", type: "datetime-local" },
  { key: "location", label: "Ubicación" }, { key: "description", label: "Descripción" },
];
const fineFields: Field[] = [
  { key: "vehicle_id", label: "Vehículo", type: "number" }, incidentFields[2], incidentFields[4],
  { key: "fine_reference", label: "Referencia de multa" },
  { key: "amount", label: "Importe", type: "decimal" }, { key: "currency", label: "Moneda" },
];

export function RemoteCustomerIncident() {
  const [incident, setIncident] = useState<number>();
  return <div className="stack"><Form title="Reportar incidente" path="incidents" fields={incidentFields}
    onSaved={(result) => { if (typeof result.id_incidente === "number") setIncident(result.id_incidente); }} />
    {incident && <EvidenceUpload key={incident} incident={incident} />}
  </div>;
}

function EvidenceUpload({ incident, refresh }: { incident: number; refresh?: () => void }) {
  const { t } = usePreferences();
  const [pending, setPending] = useState<{ id: string; file: File }>();
  const [failure, setFailure] = useState<unknown>();
  const [saved, setSaved] = useState(false);
  const busy = useRef(false);
  async function send(upload: { id: string; file: File }) {
    if (busy.current) return;
    busy.current = true;
    setPending(upload);
    setFailure(undefined);
    try {
      await uploadIncidentImage(incident, upload.id, upload.file);
      setPending(undefined);
      setSaved(true);
      refresh?.();
    } catch (error) {
      setFailure(error);
      if (error instanceof WorkshopOperationError && [403, 404, 413, 415, 422].includes(error.status)) setPending(undefined);
    } finally { busy.current = false; }
  }
  return <form className="stack" onSubmit={(event) => {
    event.preventDefault();
    const file = new FormData(event.currentTarget).get("file");
    if (!pending && file instanceof File && file.size > 0) void send({ id: crypto.randomUUID(), file });
  }}>
    <label>{t("Fotos")}<input type="file" name="file" accept="image/jpeg,image/png,image/webp" required disabled={!!pending} /></label>
    {!pending && <button className="button">{t("Adjuntar foto")}</button>}
    {failure !== undefined && <Failure error={failure} retry={() => { if (pending) void send(pending); else setFailure(undefined); }} />}
    {saved && <p role="status">{t("Registrado.")}</p>}
  </form>;
}

function EvidenceLink({ incident, evidence }: { incident: number; evidence: string }) {
  const { t } = usePreferences();
  const [failure, setFailure] = useState<unknown>();
  async function open() {
    setFailure(undefined);
    try {
      const result = await workshopOperation<{ url: string }>(`incidents/${incident}/evidence/${evidence}/access`);
      const url = new URL(result.url);
      if (url.protocol !== "https:") throw new WorkshopOperationError(503);
      window.location.assign(url.href);
    } catch (error) { setFailure(error); }
  }
  return failure === undefined ? <button className="button secondary" onClick={() => void open()}>{t("Ver evidencia")}</button>
    : <Failure error={failure} retry={() => void open()} />;
}

function IncidentRecords({ rows }: { rows: IncidentRow[] }) {
  const { t } = usePreferences();
  return <ul className="records">{rows.map((row) => <li key={row.id_incidente}>
    <div>#{row.id_incidente} · {t(row.tipo)} · {t("Vehículo")} #{row.id_vehiculo} · {t("Alquiler")} {row.id_alquiler ?? "—"}
      <p>{row.descripcion} · {t(row.autoruta_state)}</p>
    </div><time>{row.autoruta_effective_at}</time>
  </li>)}</ul>;
}

function IncidentDetail({ record, manage, report, canReadCharges, canReadEvidence }: {
  record: number; manage: boolean; report: boolean; canReadCharges: boolean; canReadEvidence: boolean;
}) {
  const { t } = usePreferences();
  const [version, setVersion] = useState(0);
  const refresh = () => setVersion(version + 1);
  return <Query<IncidentRow> key={version} path={`incidents/${record}`}>{(row) => <>
    <IncidentRecords rows={[row]} />
    {row.autoruta_maintenance && <p>{t("Mantenimiento")} #{row.autoruta_maintenance}</p>}
    {row.followup?.map(({ at, notes }) => <p key={at}>{at} · {notes}</p>)}
    {canReadCharges && <Query<ChargeRow[]> path={`incidents/${record}/charges`}>{(charges) => <ul className="records">{charges.map((charge) =>
      <li key={charge.id}>{t(charge.charge_state)} · {charge.amount === null ? "—" : `${charge.amount} ${charge.currency}`}</li>)}</ul>}</Query>}
    {canReadEvidence && <><h2>{t("Evidencias")}</h2>
    <Query<{ id: string; mime: string }[]> path={`incidents/${record}/evidence`}>{(files) =>
      files.length ? <ul className="records">{files.map((file) => <li key={file.id}>
        {file.mime} <EvidenceLink incident={record} evidence={file.id} />
      </li>)}</ul> : <p>{t("No hay registros.")}</p>}
    </Query></>}
    {report && row.autoruta_state === "abierto" && <EvidenceUpload incident={record} refresh={refresh} />}
    {manage && row.autoruta_state === "abierto" && <>
      <Form title="Dar seguimiento" method="PATCH" path={`incidents/${record}`} revision={row.autoruta_revision}
        fields={[{ key: "notes", label: "Observaciones" }, { key: "maintenance_id", label: "Mantenimiento", type: "number", optional: true }]} refresh={refresh} />
      <Form title="Determinar cargo" path={`incidents/${record}/charge-approval`} revision={row.autoruta_revision} refresh={refresh}
        fields={[{ key: "status", label: "Resultado", options: ["calculado", "no_aplicable"] },
          { key: "currency", label: "Moneda", optional: true },
          { key: "repair_cost", label: "Costo de reparación", type: "decimal", optional: true },
          { key: "insurance_coverage", label: "Cobertura del seguro", type: "decimal", optional: true },
          { key: "exclusion_verified", label: "Exclusión del seguro verificada", type: "checkbox" },
          { key: "exclusion_reason", label: "Motivo de exclusión", options: ["", "licencia_vencida", "alcohol", "conductor_no_registrado"] },
          { key: "lost_income", label: "Lucro cesante", type: "decimal", optional: true },
          { key: "administrative_charge", label: "Cargo administrativo (multas)", type: "decimal", optional: true }]} />
      <Form title="Cerrar incidente" path={`incidents/${record}/resolve`} revision={row.autoruta_revision} fields={[]} refresh={refresh} />
    </>}
  </>}</Query>;
}

export function RemoteIncidents({ role, readOnly = false }: { role: Role; readOnly?: boolean }) {
  const { t } = usePreferences();
  const [version, setVersion] = useState(0);
  const refresh = () => setVersion((current) => current + 1);
  return <div className="stack">
    {!readOnly && role === "counter" && <Form title="Reportar incidente" path="incidents" fields={incidentFields} refresh={refresh} />}
    {!readOnly && (role === "owner" || role === "billing") && <Form title="Registrar multa" path="incidents/fines" fields={fineFields} refresh={refresh} />}
    <section className="panel-card stack"><h2>{t("Incidentes")}</h2>
      <Page<IncidentRow> key={version} path="incidents">{(rows) => <IncidentRecords rows={rows} />}</Page>
    </section>
    <SearchRecord label="Incidente">{(record) => <IncidentDetail key={record} record={record}
      manage={!readOnly && role === "owner"} report={!readOnly && role === "counter"}
      canReadCharges={role === "owner" || role === "billing"} canReadEvidence={role === "owner" || role === "counter"} />}</SearchRecord>
  </div>;
}
