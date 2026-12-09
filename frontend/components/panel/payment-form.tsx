"use client";

import { useCallback, useState, type FormEvent } from "react";
import { USE_MOCKS } from "../../app/services/catalog.service";
import { getReservations, recordPayment } from "../../app/services/rental.service";
import type { Session } from "../../app/services/session.service";
import { puedeGestionar, type Module } from "../../lib/permissions";
import { usePreferences } from "../layout/preferences";
import { ResourceState } from "../ui/resource-state";
import { useResource } from "../ui/use-resource";
import { RemotePayments } from "./remote-finance";

const methods = ["Efectivo", "Tarjeta", "Transferencia", "QR"];
const concepts = ["Adelanto", "Parcial", "Final", "Cargo"];

export function PaymentForm({ session, module, refresh }: { session: Session; module: Module; refresh?: () => void }) {
  return USE_MOCKS ? <DemoPaymentForm session={session} module={module} refresh={refresh} /> : <RemotePayments role={session.role} />;
}

function DemoPaymentForm({ session, module, refresh }: { session: Session; module: Module; refresh?: () => void }) {
  const { t, error } = usePreferences();
  const load = useCallback(async () => (await getReservations()).filter(({ estado }) => estado !== "cancelada"), []);
  const resource = useResource(load);
  const [message, setMessage] = useState("");
  const [failed, setFailed] = useState(false);
  const [busy, setBusy] = useState(false);
  const canRecordGuarantee = puedeGestionar(session.role, module);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = event.currentTarget;
    const data = new FormData(form);
    const concept = String(data.get("concept"));
    setBusy(true);
    try {
      await recordPayment({ id_reserva: Number(data.get("reservation")),
        monto: Number(data.get("amount")), tipo_pago: concept.toLowerCase(), concepto: concept, metodo_pago: String(data.get("method")) });
      form.reset();
      setFailed(false);
      setMessage(t("Registrado."));
      refresh?.();
    } catch (reason) { setFailed(true); setMessage(error(reason)); }
    finally { setBusy(false); }
  }

  if (!resource.value || resource.failed) return <ResourceState {...resource} />;
  return <form className="panel-card stack" onSubmit={(event) => void submit(event)}>
    <h2>{t("Registrar pago")}</h2>
    {resource.value.length ? <div className="field-grid">
      <label>{t("Reserva")}<select name="reservation" required>{resource.value.map((item) => <option key={item.id_reserva} value={item.id_reserva}>#{item.id_reserva} · {item.placa}</option>)}</select></label>
      <label>{t("Concepto")}<select name="concept">{[...concepts, ...(canRecordGuarantee ? ["Garantía"] : [])].map((item) => <option key={item} value={item}>{t(item)}</option>)}</select></label>
      <label>{t("Método")}<select name="method">{methods.map((method) => <option key={method} value={method}>{t(method)}</option>)}</select></label>
      <label>{t("Monto (Bs.)")}<input name="amount" type="number" min="0.01" step="0.01" required /></label>
    </div> : <p>{t("Sin reservas registradas.")}</p>}
    {message && <p className={failed ? "error" : "status"} role={failed ? "alert" : "status"}>{message}</p>}
    <button className="button" disabled={busy || !resource.value.length}>{t(failed ? "Reintentar" : "Registrar pago")}</button>
  </form>;
}
