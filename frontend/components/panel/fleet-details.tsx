"use client";

import { useCallback, useState, type FormEvent } from "react";
import { addAccessory, addInsurance, getVehicleExtras, removeAccessory, removeInsurance } from "../../app/services/vehicle-extras.service";
import { formatMoney } from "../../lib/format";
import { usePreferences } from "../layout/preferences";
import { ResourceState } from "../ui/resource-state";
import { useResource } from "../ui/use-resource";

export function FleetDetails({ vehicleId, readOnly }: { vehicleId: number; readOnly: boolean }) {
  const { t, error } = usePreferences();
  const load = useCallback(async () => getVehicleExtras(vehicleId), [vehicleId]);
  const resource = useResource(load);
  const [message, setMessage] = useState("");
  const [failed, setFailed] = useState(false);

  function save(action: () => void) {
    try {
      action();
      setFailed(false);
      setMessage(t("Datos guardados."));
      resource.retry();
    } catch (reason) {
      setFailed(true);
      setMessage(error(reason));
    }
  }

  function submitInsurance(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = event.currentTarget;
    const data = new FormData(form);
    save(() => {
      addInsurance({
        id_vehiculo: vehicleId,
        tipo_seguro: String(data.get("type") ?? "").trim(),
        aseguradora: String(data.get("company") ?? "").trim(),
        deducible: data.get("deductible") ? Number(data.get("deductible")) : null,
        fecha_vencimiento: String(data.get("expiry") ?? ""),
      });
      form.reset();
    });
  }

  function submitAccessory(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = event.currentTarget;
    const data = new FormData(form);
    save(() => {
      addAccessory({ id_vehiculo: vehicleId, nombre_accesorio: String(data.get("name") ?? "").trim() });
      form.reset();
    });
  }

  if (!resource.value || resource.failed) return <ResourceState {...resource} />;
  const { insurance, accessories } = resource.value;

  return <div className="stack">
    <section className="stack">
      <h3>{t("Seguros")}</h3>
      {insurance.length ? <ul className="records">{insurance.map((item) => <li key={item.id_seguro}>
        <span>{item.tipo_seguro} · {item.aseguradora} · {formatMoney(item.deducible ?? 0)} · {item.fecha_vencimiento}</span>
        {!readOnly && <button className="text-button" type="button" onClick={() => save(() => removeInsurance(item.id_seguro))}>{t("Eliminar")}</button>}
      </li>)}</ul> : <p className="muted">{t("Sin seguro registrado")}</p>}
      {!readOnly && <form className="field-grid" onSubmit={submitInsurance}>
        <label>{t("Tipo de seguro")}<input name="type" required maxLength={80} /></label>
        <label>{t("Aseguradora")}<input name="company" required maxLength={80} /></label>
        <label>{t("Deducible")}<input name="deductible" type="number" min="0" step="0.01" /></label>
        <label>{t("Vencimiento")}<input name="expiry" type="date" required /></label>
        <button className="button" type="submit">{t("Agregar seguro")}</button>
      </form>}
    </section>
    <section className="stack">
      <h3>{t("Accesorios")}</h3>
      {accessories.length ? <ul className="records">{accessories.map((item) => <li key={item.id_accesorio}>
        <span>{t(item.nombre_accesorio)}</span>
        {!readOnly && <button className="text-button" type="button" onClick={() => save(() => removeAccessory(item.id_accesorio))}>{t("Eliminar")}</button>}
      </li>)}</ul> : <p className="muted">{t("Sin accesorios registrados")}</p>}
      {!readOnly && <form className="field-grid" onSubmit={submitAccessory}>
        <label>{t("Accesorio")}<input name="name" required maxLength={80} /></label>
        <button className="button" type="submit">{t("Agregar accesorio")}</button>
      </form>}
    </section>
    {message && <p role={failed ? "alert" : "status"} className={failed ? "error" : "status"}>{message}</p>}
  </div>;
}
