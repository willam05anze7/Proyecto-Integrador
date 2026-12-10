"use client";

import { useState, type FormEvent } from "react";
import { getInvoices, getReceivables, issueInvoice } from "../../app/services/finance.service";
import { USE_MOCKS } from "../../app/services/catalog.service";
import { formatMoney } from "../../lib/format";
import { usePreferences } from "../layout/preferences";
import { ResourceState } from "../ui/resource-state";
import { useResource } from "../ui/use-resource";
import { RemoteInvoices, RemoteReceivables } from "./remote-finance";

export function InvoicePanel({ permission }: { permission: "read" | "issue" }) {
  return USE_MOCKS ? <DemoInvoices permission={permission} /> : <RemoteInvoices canIssue={permission === "issue"} />;
}

function DemoInvoices({ permission }: { permission: "read" | "issue" }) {
  const { t, error } = usePreferences();
  const resource = useResource(getInvoices);
  const [message, setMessage] = useState("");
  const [failed, setFailed] = useState(false);
  const [busy, setBusy] = useState(false);
  if (!resource.value || resource.failed) return <ResourceState {...resource} />;
  const { invoices, eligible } = resource.value;

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = event.currentTarget;
    const values = new FormData(form);
    setBusy(true);
    try {
      await issueInvoice({ paymentId: Number(values.get("payment")), name: String(values.get("name")), nit: String(values.get("nit")) });
      form.reset();
      setFailed(false);
      setMessage(t("Registrado."));
      resource.retry();
    } catch (reason) { setFailed(true); setMessage(error(reason)); }
    finally { setBusy(false); }
  }

  return <div className="stack">
    {permission === "issue" && <form className="panel-card stack" onSubmit={(event) => void submit(event)}>
      <h2>{t("Emitir factura de demostración")}</h2>
      {eligible.length ? <div className="field-grid">
        <label>{t("Pago")}<select name="payment">{eligible.map(({ id_pago, id_reserva, monto }) => <option key={id_pago} value={id_pago}>#{id_pago} · {t("Reserva")} #{id_reserva} · {formatMoney(monto)}</option>)}</select></label>
        <label>{t("Razón social")}<input name="name" minLength={2} required /></label>
        <label>NIT<input name="nit" pattern="[0-9]+" inputMode="numeric" required /></label>
      </div> : <p>{t("No hay pagos disponibles para facturar.")}</p>}
      {message && <p role={failed ? "alert" : "status"} className={failed ? "error" : "status"}>{message}</p>}
      <button className="button" disabled={busy || !eligible.length}>{t(failed ? "Reintentar" : "Emitir factura de demostración")}</button>
    </form>}
    <section className="panel-card stack">
      <h2>{t("Facturas")}</h2>
      {invoices.length ? <ul className="records">{invoices.map((item) => <li key={item.id_factura}>
        <span>#{item.numero_factura} · NIT {item.nit}</span><strong>{formatMoney(item.total)}</strong>
      </li>)}</ul> : <p>{t("No hay registros.")}</p>}
      <p className="muted">{t("Facturación consolidada pendiente de integración.")}</p>
    </section>
  </div>;
}

export function ReceivablesPanel({ approvesCredit = false, collects = false }: { approvesCredit?: boolean; collects?: boolean }) {
  return USE_MOCKS ? <DemoReceivables /> : <RemoteReceivables approvesCredit={approvesCredit} collects={collects} />;
}

function DemoReceivables() {
  const { t } = usePreferences();
  const resource = useResource(getReceivables);
  if (!resource.value || resource.failed) return <ResourceState {...resource} />;
  return <section className="panel-card stack">
    {resource.value.length ? <ul className="records">{resource.value.map((item) => <li key={item.reference}>
      <div><strong>{item.name}</strong> · {t("Reserva")} #{item.reference}
        {item.limit !== undefined && <div>{t("Límite de crédito")} · {formatMoney(item.limit)}</div>}
        {item.term !== undefined && <div>{t("Plazo")} · {item.term} {t("días")}</div>}
      </div><strong>{formatMoney(item.balance)}</strong>
    </li>)}</ul> : <p>{t("No hay registros.")}</p>}
    <p className="muted">{t("Antigüedad de deuda y bloqueo pendientes de integración.")}</p>
  </section>;
}
