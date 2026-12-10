"use client";

import { useCallback, useState, type FormEvent } from "react";
import { addAccessory, addInsurance, getVehicleExtras, removeAccessory, removeInsurance } from "../../app/services/vehicle-extras.service";
import { USE_MOCKS } from "../../app/services/catalog.service";
import { fleetPages, fleetRequest } from "../../app/services/vehicle.service";
import { AuthApiError } from "../../app/services/auth.service";
import type { Seguro, VehiculoAccesorio } from "../../app/models/schema";
import { formatMoney } from "../../lib/format";
import { usePreferences } from "../layout/preferences";
import { ResourceState } from "../ui/resource-state";
import { useResource } from "../ui/use-resource";

export function FleetDetails({ vehicleId, readOnly }: { vehicleId: number; readOnly: boolean }) {
  const { t, error } = usePreferences();
  const base = `/vehicles/${vehicleId}`;
  const load = useCallback(async () => USE_MOCKS ? getVehicleExtras(vehicleId) : {
    insurance: await fleetPages<Seguro & { vencido?: boolean }>(`${base}/insurance`),
    accessories: await fleetPages<VehiculoAccesorio>(`${base}/accessories`),
  }, [vehicleId, base]);
  const resource = useResource(load);
  const [message, setMessage] = useState("");
  const [failed, setFailed] = useState(false);
  const [addingInsurance, setAddingInsurance] = useState(false);
  const [addingAccessory, setAddingAccessory] = useState(false);
  const [editingInsurance, setEditingInsurance] = useState<Seguro>();
  const [editingAccessory, setEditingAccessory] = useState<VehiculoAccesorio>();
  const [busy, setBusy] = useState(false);

  async function save(action: () => unknown, done?: () => void) {
    setBusy(true);
    try {
      await action();
      setFailed(false);
      setMessage(t("Datos guardados."));
      resource.retry();
      done?.();
    } catch (reason) {
      setFailed(true);
      setMessage(reason instanceof AuthApiError ? t(reason.message) : error(reason));
    } finally { setBusy(false); }
  }

  function submitInsurance(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = event.currentTarget;
    const data = new FormData(form);
    const values = {
        tipo_seguro: String(data.get("type") ?? "").trim(),
        aseguradora: String(data.get("company") ?? "").trim(),
        deducible: data.get("deductible") ? Number(data.get("deductible")) : null,
        fecha_vencimiento: String(data.get("expiry") ?? ""),
        es_obligatorio: data.has("mandatory"),
        vigente_desde: data.get("validFrom") ? String(data.get("validFrom")) : null,
    };
    void save(() => USE_MOCKS ? addInsurance({ ...values, id_vehiculo: vehicleId })
      : fleetRequest(`${base}/insurance${editingInsurance ? `/${editingInsurance.id_seguro}` : ""}`, editingInsurance ? "PATCH" : "POST", values), () => {
      form.reset();
      setAddingInsurance(false);
      setEditingInsurance(undefined);
    });
  }

  function submitAccessory(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = event.currentTarget;
    const data = new FormData(form);
    const values = { nombre_accesorio: String(data.get("name") ?? "").trim() };
    void save(() => USE_MOCKS ? addAccessory({ ...values, id_vehiculo: vehicleId })
      : fleetRequest(`${base}/accessories${editingAccessory ? `/${editingAccessory.id_accesorio}` : ""}`, editingAccessory ? "PATCH" : "POST", values), () => {
      form.reset();
      setAddingAccessory(false);
      setEditingAccessory(undefined);
    });
  }

  if (!resource.value || resource.failed) return <ResourceState {...resource} />;
  const { insurance, accessories } = resource.value;

  return <div className="stack">
    <section className="detail-block">
      <div className="detail-heading">
        <h3>{t("Seguros")}</h3>
        {!readOnly && <button className="text-button" type="button" onClick={() => { setEditingInsurance(undefined); setAddingInsurance((value) => !value); }}>
          {t(addingInsurance ? "Cancelar" : "Agregar seguro")}
        </button>}
      </div>
      {insurance.length ? <ul className="detail-list">{insurance.map((item) => <li key={item.id_seguro}>
        <span>{item.tipo_seguro} · {item.aseguradora} · {item.deducible === null ? "—" : formatMoney(item.deducible)} · {item.vigente_desde ? `${item.vigente_desde} → ` : ""}{item.fecha_vencimiento}
          {item.es_obligatorio ? ` · ${t("Obligatorio")}` : ""}
          {"vencido" in item && item.vencido ? ` · ${t("Vencido")}` : ""}</span>
        {!readOnly && (USE_MOCKS
          ? <button className="text-button danger" type="button" disabled={busy} onClick={() => void save(() => removeInsurance(item.id_seguro))}>{t("Eliminar")}</button>
          : <button className="text-button" type="button" disabled={busy} onClick={() => { setEditingInsurance(item); setAddingInsurance(true); }}>{t("Editar")}</button>)}
      </li>)}</ul> : <p className="empty-state">{t("Sin seguro registrado")}</p>}
      {!readOnly && addingInsurance && <form className="row-editor" key={editingInsurance?.id_seguro ?? "new"} onSubmit={submitInsurance}>
        <div className="field-grid">
          <label>{t("Tipo de seguro")}<input name="type" defaultValue={editingInsurance?.tipo_seguro} required maxLength={80} /></label>
          <label>{t("Aseguradora")}<input name="company" defaultValue={editingInsurance?.aseguradora} required maxLength={80} /></label>
          <label>{t("Deducible")}<input name="deductible" defaultValue={editingInsurance?.deducible ?? undefined} type="number" min="0" step="0.01" /></label>
          <label>{t("Vigencia desde")}<input name="validFrom" defaultValue={editingInsurance?.vigente_desde ?? undefined} type="date" /></label>
          <label>{t("Vencimiento")}<input name="expiry" defaultValue={editingInsurance?.fecha_vencimiento} type="date" required /></label>
          <label className="check"><input name="mandatory" type="checkbox" defaultChecked={editingInsurance?.es_obligatorio ?? false} />{t("Seguro obligatorio (SOAT)")}</label>
        </div>
        <button className="button" type="submit" disabled={busy}>{t(editingInsurance ? "Guardar" : "Agregar seguro")}</button>
      </form>}
    </section>

    <section className="detail-block">
      <div className="detail-heading">
        <h3>{t("Accesorios")}</h3>
        {!readOnly && <button className="text-button" type="button" onClick={() => { setEditingAccessory(undefined); setAddingAccessory((value) => !value); }}>
          {t(addingAccessory ? "Cancelar" : "Agregar accesorio")}
        </button>}
      </div>
      {accessories.length ? <ul className="detail-list">{accessories.map((item) => <li key={item.id_accesorio}>
        <span>{t(item.nombre_accesorio)}</span>
        {!readOnly && !USE_MOCKS && <button className="text-button" type="button" disabled={busy}
          onClick={() => { setEditingAccessory(item); setAddingAccessory(true); }}>{t("Editar")}</button>}
        {!readOnly && <button className="text-button danger" type="button" disabled={busy}
          onClick={() => void save(() => USE_MOCKS ? removeAccessory(item.id_accesorio) : fleetRequest(`${base}/accessories/${item.id_accesorio}`, "DELETE"))}>{t("Eliminar")}</button>}
      </li>)}</ul> : <p className="empty-state">{t("Sin accesorios registrados")}</p>}
      {!readOnly && addingAccessory && <form className="row-editor" key={editingAccessory?.id_accesorio ?? "new"} onSubmit={submitAccessory}>
        <label>{t("Accesorio")}<input name="name" defaultValue={editingAccessory?.nombre_accesorio} required maxLength={80} /></label>
        <button className="button" type="submit" disabled={busy}>{t(editingAccessory ? "Guardar" : "Agregar accesorio")}</button>
      </form>}
    </section>

    {message && <p role={failed ? "alert" : "status"} className={failed ? "error" : "status"}>{message}</p>}
  </div>;
}
