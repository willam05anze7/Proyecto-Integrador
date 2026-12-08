"use client";

import { useState, type FormEvent } from "react";
import { getChargeRates, saveChargeRates } from "../../app/services/configuration.service";
import type { ReturnRates } from "../../lib/return-charges";
import { usePreferences } from "../layout/preferences";

const labels: Record<keyof ReturnRates, string> = {
  hoursGrace: "Tolerancia de retraso en horas", lateHour: "Cargo por hora de retraso (Bs.)",
  includedKmPerDay: "Kilómetros incluidos por día", extraKm: "Cargo por kilómetro extra (Bs.)",
  fuelPoint: "Cargo por punto de combustible faltante (Bs.)", cleaning: "Cargo por limpieza (Bs.)",
};

export function ChargeSettings({ readOnly = false }: { readOnly?: boolean }) {
  const { t, error } = usePreferences();
  const [rates] = useState(getChargeRates);
  const [status, setStatus] = useState("");
  const [failed, setFailed] = useState(false);

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const data = new FormData(event.currentTarget);
    const values = Object.fromEntries(Object.keys(labels).map((key) => [key, Number(data.get(key))])) as ReturnRates;
    try {
      saveChargeRates(values);
      setFailed(false);
      setStatus(t("Datos guardados."));
    } catch (reason) { setFailed(true); setStatus(error(reason)); }
  }

  return <form className="panel-card stack" onSubmit={submit}>
    <h2>{t("Cargos de devolución de demostración")}</h2>
    <div className="field-grid">{(Object.keys(labels) as (keyof ReturnRates)[]).map((key) => (
      <label key={key}>{t(labels[key])}<input name={key} defaultValue={rates[key]} type="number" min="0" step="0.01" disabled={readOnly} required={!readOnly} /></label>
    ))}</div>
    {!readOnly && status && <p className={failed ? "error" : "status"} role={failed ? "alert" : "status"}>{status}</p>}
    {!readOnly && <button className="button">{t(failed ? "Reintentar" : "Guardar")}</button>}
  </form>;
}
