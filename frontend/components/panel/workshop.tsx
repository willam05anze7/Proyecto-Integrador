"use client";

import { useState, type FormEvent } from "react";
import { getWorkshopData, recordMaintenance } from "../../app/services/workshop.service";
import { canAccess, type Role } from "../../lib/permissions";
import { formatMoney } from "../../lib/format";
import { usePreferences } from "../layout/preferences";
import { ResourceState } from "../ui/resource-state";
import { useResource } from "../ui/use-resource";

export function Workshop({ role }: { role: Role }) {
  const { t, error } = usePreferences();
  const resource = useResource(getWorkshopData);
  const [message, setMessage] = useState("");
  const [failed, setFailed] = useState(false);
  const [busy, setBusy] = useState(false);
  if (!resource.value || resource.failed) return <ResourceState {...resource} />;
  const { vehicles, workshops, maintenance } = resource.value;

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = event.currentTarget;
    const data = new FormData(form);
    const text = (key: string) => String(data.get(key) ?? "").trim();
    const number = (key: string) => text(key) ? Number(text(key)) : undefined;
    setBusy(true);
    try {
      await recordMaintenance({ placa: text("plate"), id_taller: Number(text("workshop")),
        fecha_programada: text("date") || undefined, tipo_mantenimiento: text("type"),
        kilometraje_ingreso: number("mileage"), costo_estimado: number("estimate"), costo_total: number("actual"),
        observaciones: text("notes") || undefined });
      form.reset();
      setFailed(false);
      setMessage(t("Registrado."));
      resource.retry();
    } catch (reason) { setFailed(true); setMessage(error(reason)); }
    finally { setBusy(false); }
  }

  return <div className="stack">
    {canAccess(role, "workshop", "schedule") && <form className="panel-card stack" onSubmit={(event) => void submit(event)}>
      <h2>{t("Programar mantenimiento")}</h2>
      <div className="field-grid">
        <label>{t("Vehículo")}<select name="plate">{vehicles.map(({ placa }) => <option key={placa}>{placa}</option>)}</select></label>
        <label>{t("Taller")}<select name="workshop">{workshops.map(({ id_taller, nombre }) => <option key={id_taller} value={id_taller}>{nombre}</option>)}</select></label>
        <label>{t("Fecha programada")}<input name="date" type="date" required /></label>
        <label>{t("Tipo de mantenimiento")}<input name="type" required /></label>
        <label>{t("Kilometraje de ingreso")}<input name="mileage" type="number" min="0" step="1" /></label>
        <label>{t("Costo estimado")}<input name="estimate" type="number" min="0" step=".01" /></label>
        <label>{t("Costo cobrado")}<input name="actual" type="number" min="0" step=".01" /></label>
      </div>
      <label>{t("Observaciones")}<textarea name="notes" /></label>
      {message && <p className={failed ? "error" : "status"} role={failed ? "alert" : "status"}>{message}</p>}
      <button className="button" disabled={busy}>{t(failed ? "Reintentar" : "Guardar")}</button>
    </form>}
    <section className="panel-card stack">
      <h2>{t("Historial de mantenimiento")}</h2>
      {maintenance.length ? <ul className="records">{maintenance.map((item) => <li key={item.id_mantenimiento}>
        <span>{item.placa} · {item.tipo_mantenimiento} · {item.fecha_programada}</span>
        {item.costo_total !== undefined && <strong>{formatMoney(item.costo_total)}</strong>}
      </li>)}</ul> : <p>{t("No hay registros.")}</p>}
    </section>
  </div>;
}
