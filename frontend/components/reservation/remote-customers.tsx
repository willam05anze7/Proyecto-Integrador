"use client";

import { useCallback, useState, type FormEvent } from "react";
import { editOwnCustomer, fetchCustomers, fetchOwnCustomer } from "../../app/services/customer.service";
import { usePreferences } from "../layout/preferences";
import { ResourceState } from "../ui/resource-state";
import { useResource } from "../ui/use-resource";

export function RemoteCustomerDirectory() {
  const { t } = usePreferences();
  const [query, setQuery] = useState({ search: "", offset: 0 });
  const load = useCallback(async () => ({ query, rows: await fetchCustomers(query.search, query.offset) }), [query]);
  const resource = useResource(load);
  const rows = resource.value?.query === query ? resource.value.rows : undefined;
  return <section className="panel-card stack">
    <form className="field-grid" onSubmit={(event) => {
      event.preventDefault();
      const form = new FormData(event.currentTarget);
      setQuery({ search: String(form.get("q") ?? "").trim(), offset: 0 });
    }}>
      <label>{t("Buscar cliente")}<input type="search" name="q" maxLength={100} /></label>
      <button className="button secondary">{t("Buscar")}</button>
    </form>
    {resource.failed || !rows ? <ResourceState {...resource} /> : <>
      {rows.length ? <ul className="records">{rows.map((row) => <li key={row.id_cliente}>
        <span>{row.nombre} {row.apellido} · {row.numero_documento}</span><small>{t(row.estado)}</small>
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
