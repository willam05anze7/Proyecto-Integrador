"use client";

import { useState, type FormEvent } from "react";
import { reportIncident } from "../../app/services/rental.service";
import { usePreferences } from "../layout/preferences";

const incidentTypes = ["Choque", "Pinchazo", "Pérdida de llaves", "Robo", "Batería", "Otros"];

export function IncidentForm({ vehicleId, onSaved }: { vehicleId: number; onSaved?: () => void }) {
  const { t, error } = usePreferences();
  const [message, setMessage] = useState("");
  const [failed, setFailed] = useState(false);
  const [busy, setBusy] = useState(false);
  const [location, setLocation] = useState("");

  function locate() {
    if (!navigator.geolocation) { setFailed(true); setMessage(t("Introduce la ubicación manualmente.")); return; }
    navigator.geolocation.getCurrentPosition(
      ({ coords }) => setLocation(`${coords.latitude.toFixed(5)}, ${coords.longitude.toFixed(5)}`),
      () => { setFailed(true); setMessage(t("Introduce la ubicación manualmente.")); },
    );
  }
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = event.currentTarget;
    const data = new FormData(form);
    setBusy(true);
    try {
      const photos = data.getAll("photos").filter((value): value is File => value instanceof File && value.size > 0);
      await reportIncident({ id_vehiculo: vehicleId, tipo: String(data.get("type")), descripcion: String(data.get("description")).trim(), ubicacion: location.trim() }, photos);
      setFailed(false);
      setMessage(t("Registrado."));
      onSaved?.();
      setLocation("");
      form.reset();
    } catch (reason) { setFailed(true); setMessage(error(reason)); }
    finally { setBusy(false); }
  }
  return <form onSubmit={(event) => void submit(event)} className="stack">
    <label>{t("Tipo de incidente")}<select name="type">{incidentTypes.map((type) => <option key={type} value={type}>{t(type)}</option>)}</select></label>
    <label>{t("Ubicación")}<input value={location} onChange={(event) => setLocation(event.target.value)} required /></label>
    <button type="button" className="button secondary" onClick={locate}>{t("Usar mi ubicación")}</button>
    <label>{t("Descripción")}<textarea name="description" required /></label>
    <label>{t("Fotos")}<input name="photos" type="file" accept="image/*" multiple /></label>
    <small>{t("Las fotos se guardan en este dispositivo.")}</small>
    {message && <p role={failed ? "alert" : "status"} className={failed ? "error" : "status"}>{message}</p>}
    <button className="button" disabled={busy}>{t(failed ? "Reintentar" : "Reportar incidente")}</button>
  </form>;
}
