"use client";

import { useCallback, useState, type FormEvent } from "react";
import type { Modelo } from "../../app/models/schema";
import { AuthApiError } from "../../app/services/auth.service";
import { fleetPages, fleetRequest } from "../../app/services/vehicle.service";
import { usePreferences } from "../layout/preferences";
import { ResourceState } from "../ui/resource-state";
import { useResource } from "../ui/use-resource";

export function FleetModels() {
  const { t, error } = usePreferences();
  const [search, setSearch] = useState("");
  const [item, setItem] = useState<Modelo>();
  const [message, setMessage] = useState("");
  const [failed, setFailed] = useState(false);
  const [busy, setBusy] = useState(false);
  const load = useCallback(() => fleetPages<Modelo>("/models"), []);
  const resource = useResource(load);

  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = event.currentTarget;
    const data = new FormData(form);
    setBusy(true);
    try {
      await fleetRequest(item ? `/models/${item.id_modelo}` : "/models", item ? "PATCH" : "POST",
        { marca: data.get("marca"), nombre_modelo: data.get("nombre_modelo") });
      setMessage(t("Datos guardados."));
      setFailed(false);
      form.reset();
      setItem(undefined);
      resource.retry();
    } catch (reason) {
      setFailed(true);
      setMessage(reason instanceof AuthApiError ? t(reason.message) : error(reason));
    } finally { setBusy(false); }
  }

  if (!resource.value || resource.failed) return <ResourceState {...resource} />;
  return <section className="panel-card stack">
    <h2>{t("Marca y modelo")}</h2>
    <form key={item?.id_modelo ?? "new"} className="field-grid" onSubmit={(event) => void save(event)}>
      <label>{t("Marca")}<input name="marca" defaultValue={item?.marca} maxLength={150} required /></label>
      <label>{t("Modelo")}<input name="nombre_modelo" defaultValue={item?.nombre_modelo} maxLength={150} required /></label>
      <button className="button" disabled={busy}>{t("Guardar")}</button>
      {item && <button className="button secondary" type="button" onClick={() => setItem(undefined)}>{t("Cancelar")}</button>}
    </form>
    <label>{t("Buscar")}<input type="search" value={search} onChange={(event) => setSearch(event.target.value)} /></label>
    <ul className="detail-list">{resource.value.filter((row) => `${row.marca} ${row.nombre_modelo}`.toLowerCase().includes(search.trim().toLowerCase())).map((row) => <li key={row.id_modelo}>
      {row.marca} {row.nombre_modelo}
      <button type="button" className="text-button" onClick={() => setItem(row)}>{t("Editar")}</button>
    </li>)}</ul>
    {message && <p className={failed ? "error" : "status"} role={failed ? "alert" : "status"}>{message}</p>}
  </section>;
}
