"use client";

import { useCallback, useState, type FormEvent } from "react";
import { fleetPages, fleetRequest } from "../../app/services/vehicle.service";
import { AuthApiError } from "../../app/services/auth.service";
import { usePreferences } from "../layout/preferences";
import { ResourceState } from "../ui/resource-state";
import { useResource } from "../ui/use-resource";

type Document = { id_documento: string; tipo: string; fecha_vencimiento: string };
type Tracker = { codigo: string; activo: boolean };

export function FleetCompliance({ vehicleId }: { vehicleId: number }) {
  const { t, error } = usePreferences();
  const base = `/vehicles/${vehicleId}`;
  const load = useCallback(async () => {
    try {
      const [documents, tracker] = await Promise.all([
        fleetPages<Document>(`${base}/documents`), fleetRequest(`${base}/tracker`) as Promise<Tracker | null>,
      ]);
      return { documents, tracker };
    } catch (reason) {
      if (reason instanceof AuthApiError && reason.status === 503) return { unavailable: reason.message };
      throw reason;
    }
  }, [base]);
  const resource = useResource(load);
  const [feedback, setFeedback] = useState<{ message: string; failed: boolean }>();
  const [busy, setBusy] = useState(false);

  async function save(event: FormEvent<HTMLFormElement>, kind: "documents" | "tracker") {
    event.preventDefault();
    const form = event.currentTarget;
    const data = new FormData(form);
    setBusy(true);
    try {
      await fleetRequest(`${base}/${kind}`, kind === "documents" ? "POST" : "PUT", kind === "documents"
        ? { tipo: data.get("tipo"), fecha_vencimiento: data.get("expiry") }
        : { codigo: data.get("code"), activo: data.has("active") });
      if (kind === "documents") form.reset();
      setFeedback({ message: t("Datos guardados."), failed: false });
      resource.retry();
    } catch (reason) {
      setFeedback({ message: reason instanceof AuthApiError ? t(reason.message) : error(reason), failed: true });
    } finally { setBusy(false); }
  }

  if (!resource.value || resource.failed) return <ResourceState {...resource} />;
  const { documents, tracker, unavailable } = resource.value;
  if (unavailable) return <div className="stack">
    <p className="notice" role="status">{t(unavailable)}</p>
    <button type="button" className="text-button" onClick={resource.retry}>{t("Reintentar")}</button>
  </div>;
  return <div className="stack">
    <section className="detail-block">
      <h3>{t("Documentación")}</h3>
      <ul className="detail-list">{documents?.map((row) => <li key={row.id_documento}>
        {t(row.tipo === "revision_tecnica" ? "Revisión técnica" : "Impuesto")} · {row.fecha_vencimiento}
      </li>)}</ul>
      <form className="field-grid" onSubmit={(event) => void save(event, "documents")}>
        <label>{t("Documento")}<select name="tipo"><option value="revision_tecnica">{t("Revisión técnica")}</option><option value="impuesto">{t("Impuesto")}</option></select></label>
        <label>{t("Vencimiento")}<input type="date" name="expiry" required /></label>
        <button className="button" disabled={busy}>{t("Guardar")}</button>
      </form>
    </section>
    <section className="detail-block">
      <h3>{t("Rastreador")}</h3>
      <form className="field-grid" key={`${tracker?.codigo ?? ""}:${tracker?.activo ?? false}`} onSubmit={(event) => void save(event, "tracker")}>
        <label>{t("Código del dispositivo")}<input name="code" required maxLength={150} defaultValue={tracker?.codigo} /></label>
        <label className="check"><input name="active" type="checkbox" defaultChecked={tracker?.activo} />{t("Activo")}</label>
        <button className="button" disabled={busy}>{t("Guardar")}</button>
      </form>
    </section>
    {feedback && <p role={feedback.failed ? "alert" : "status"} className={feedback.failed ? "error" : "status"}>{feedback.message}</p>}
  </div>;
}
