"use client";

import { useCallback, useState, type FormEvent } from "react";
import { editOwnCustomer, fetchCustomers, fetchOwnCustomer, registerCompany, updateLicense } from "../../app/services/customer.service";
import { usePreferences } from "../layout/preferences";
import { ResourceState } from "../ui/resource-state";
import { useResource } from "../ui/use-resource";

/** Licencia del cliente; en una empresa, la del chofer designado. Sin ella no se puede cotizar ni entregar. */
function LicenseForm({ customer, company, current, onSaved }: {
  customer: number; company: boolean; onSaved: () => void;
  current: { numero_licencia?: string | null; vencimiento_licencia?: string | null; fecha_expedicion_licencia?: string | null };
}) {
  const { t } = usePreferences();
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<{ ok: boolean; text: string }>();
  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy) return;
    const data = new FormData(event.currentTarget);
    setBusy(true);
    setNotice(undefined);
    try {
      await updateLicense(customer, {
        numero_licencia: String(data.get("numero")).trim(),
        fecha_expedicion_licencia: String(data.get("expedicion")),
        vencimiento_licencia: String(data.get("vencimiento")),
      });
      setNotice({ ok: true, text: t("Licencia guardada.") });
      onSaved();
    } catch (error) {
      setNotice({ ok: false, text: t(error instanceof Error && error.message === "Clientes HTTP 422"
        ? "Revisa las fechas: la expedición debe ser pasada y el vencimiento futuro."
        : error instanceof Error && error.message === "Clientes HTTP 403"
          ? "No tienes permiso para registrar licencias." : "No se pudo guardar la licencia.") });
    } finally { setBusy(false); }
  }
  return <details><summary>{t(company ? "Licencia del chofer designado" : "Licencia de conducir")}
    {current.numero_licencia ? ` · ${current.numero_licencia} · ${t("vence")} ${current.vencimiento_licencia ?? "—"}` : ` · ${t("sin registrar")}`}</summary>
    <form className="field-grid" onSubmit={(event) => void save(event)}>
      <label>{t("Número de licencia")}<input name="numero" required maxLength={50} defaultValue={current.numero_licencia ?? ""} /></label>
      <label>{t("Fecha de expedición")}<input name="expedicion" type="date" required defaultValue={current.fecha_expedicion_licencia ?? ""} /></label>
      <label>{t("Fecha de vencimiento")}<input name="vencimiento" type="date" required defaultValue={current.vencimiento_licencia ?? ""} /></label>
      <button className="button secondary" disabled={busy}>{t(busy ? "Guardando…" : "Guardar licencia")}</button>
      {notice && <p className={notice.ok ? "ok-badge" : "error"} role={notice.ok ? "status" : "alert"}>{notice.text}</p>}
    </form>
  </details>;
}

export function RemoteCustomerDirectory({ canRegisterCompany, canEditLicense = false }: { canRegisterCompany: boolean; canEditLicense?: boolean }) {
  const { t } = usePreferences();
  const [query, setQuery] = useState({ search: "", offset: 0 });
  const [saving, setSaving] = useState<number>();
  const [status, setStatus] = useState<{ message: string; failed: boolean }>();
  const load = useCallback(async () => ({ query, rows: await fetchCustomers(query.search, query.offset) }), [query]);
  const resource = useResource(load);
  const rows = resource.value?.query === query ? resource.value.rows : undefined;
  async function classify(id: number) {
    if (saving !== undefined) return;
    setSaving(id);
    setStatus(undefined);
    try {
      await registerCompany(id);
      setStatus({ message: "Cliente registrado como empresa.", failed: false });
      resource.retry();
    } catch (error) {
      setStatus({ message: error instanceof Error && error.message === "Clientes HTTP 409"
        ? "El cliente no está activo o tiene reservas que requieren conciliación."
        : "No se pudo registrar la empresa.", failed: true });
    } finally {
      setSaving(undefined);
    }
  }
  return <section className="panel-card stack">
    <form className="field-grid" onSubmit={(event) => {
      event.preventDefault();
      const form = new FormData(event.currentTarget);
      setQuery({ search: String(form.get("q") ?? "").trim(), offset: 0 });
    }}>
      <label>{t("Buscar cliente")}<input type="search" name="q" maxLength={100} /></label>
      <button className="button secondary">{t("Buscar")}</button>
    </form>
    {status && <p role={status.failed ? "alert" : "status"}>{t(status.message)}</p>}
    {resource.failed || !rows ? <ResourceState {...resource} /> : <>
      {rows.length ? <ul className="records">{rows.map((row) => <li key={row.id_cliente}>
        <span>{row.nombre} {row.apellido} · {row.numero_documento}</span>
        <small>{t(row.estado)} · {t(row.tipo_cliente)}</small>
        {canEditLicense && row.estado === "activo" && <LicenseForm customer={row.id_cliente} company={row.tipo_cliente === "empresa"}
          current={row} onSaved={resource.retry} />}
        {canRegisterCompany && row.estado === "activo" && ["local", "turista"].includes(row.tipo_cliente) &&
          <details><summary>{t("Clasificación empresarial")}</summary>
            <button type="button" className="button secondary" disabled={saving !== undefined}
              onClick={() => void classify(row.id_cliente)}>{t("Registrar como empresa")}</button>
          </details>}
      </li>)}</ul> : <p>{t("No hay registros.")}</p>}
      <div className="field-grid">
        <button className="button secondary" disabled={!query.offset} onClick={() => setQuery({ ...query, offset: query.offset - 25 })}>{t("Anterior")}</button>
        <button className="button secondary" disabled={rows.length < 25} onClick={() => setQuery({ ...query, offset: query.offset + 25 })}>{t("Siguiente")}</button>
      </div>
    </>}
  </section>;
}

export function RemoteCustomerProfile() {
  const { t, error } = usePreferences();
  const resource = useResource(fetchOwnCustomer);
  const [saving, setSaving] = useState(false);
  const [notice, setNotice] = useState<{ failed: boolean; text: string }>();

  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (saving) return;
    const data = new FormData(event.currentTarget);
    setSaving(true);
    try {
      await editOwnCustomer({ nombre: String(data.get("nombre")), apellido: String(data.get("apellido")), telefono: String(data.get("telefono")) });
      setNotice({ failed: false, text: t("Datos guardados.") });
      resource.retry();
    } catch (reason) { setNotice({ failed: true, text: error(reason) }); }
    finally { setSaving(false); }
  }

  const row = resource.value;
  return <main className="container page narrow stack">
    <h1>{t("Mi perfil")}</h1>
    {row && !resource.failed ? <form className="panel-card stack" onSubmit={(event) => void save(event)}>
      <p>{row.email}</p>
      <label>{t("Nombre")}<input name="nombre" required maxLength={100} defaultValue={row.nombre} /></label>
      <label>{t("Apellido")}<input name="apellido" required maxLength={100} defaultValue={row.apellido} /></label>
      <label>{t("Teléfono")}<input name="telefono" type="tel" required maxLength={30} defaultValue={row.telefono} /></label>
      <button className="button" disabled={saving}>{t("Guardar")}</button>
    </form> : <ResourceState {...resource} />}
    {notice && <p role={notice.failed ? "alert" : "status"}>{notice.text}</p>}
  </main>;
}
