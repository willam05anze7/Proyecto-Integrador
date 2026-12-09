"use client";

import { useCallback, useRef, useState, type FormEvent, type ReactNode } from "react";
import {
  FinancialRequestError, methods, paymentKinds, remoteFinance,
  type AccreditAdvance, type GuaranteeMovement, type Method, type MovementIntent, type PaymentKind, type PaymentReceipt,
} from "../../app/services/remote-finance.service";
import type { Role } from "../../lib/permissions";
import { usePreferences } from "../layout/preferences";
import { useResource } from "../ui/use-resource";

const labels: Record<string, string> = {
  efectivo: "Efectivo", tarjeta: "Tarjeta", transferencia: "Transferencia", qr: "QR",
  adelanto: "Adelanto", parcial: "Parcial", final: "Final", cargo: "Cargo",
  registrado: "Registrado", acreditado: "Acreditado", no_verificable: "No verificable",
  vigente: "Vigente", en_mora: "En mora", saldada: "Saldada",
};

function Failure({ reason, retry }: { reason: unknown; retry?: () => void }) {
  const { t } = usePreferences();
  const status = reason instanceof FinancialRequestError ? reason.status : 503;
  const message = status === 503 ? "La fuente financiera no está disponible."
    : status === 409 ? "La operación financiera tiene un conflicto."
    : status === 403 || status === 404 ? "El expediente financiero no está disponible para esta sesión."
    : "No se pudo completar la operación financiera.";
  return <div className="notice error" role="alert">{t(message)}{" "}
    {retry && <button type="button" className="button secondary" onClick={retry}>{t("Reintentar")}</button>}
  </div>;
}

function ById({ label, children }: { label: string; children: (id: number) => ReactNode }) {
  const { t } = usePreferences();
  const [id, setID] = useState<number>();
  return <section className="panel-card stack">
    <form className="field-grid" onSubmit={(event) => {
      event.preventDefault();
      setID(Number(new FormData(event.currentTarget).get("id")));
    }}>
      <label>{t(label)}<input name="id" type="number" min={1} max={2147483647} required /></label>
      <button className="button secondary">{t("Consultar")}</button>
    </form>
    {id !== undefined && children(id)}
  </section>;
}

function Read<Value>({ load, children }: { load: () => Promise<Value>; children: (value: Value) => ReactNode }) {
  const { t } = usePreferences();
  const resource = useResource(load);
  if (resource.failed) return <Failure reason={resource.error} retry={resource.retry} />;
  if (resource.value === undefined) return <p role="status">{t("Cargando…")}</p>;
  return children(resource.value);
}

function Page<Value>({ load, children }: { load: (offset: number) => Promise<Value[]>; children: (value: Value[]) => ReactNode }) {
  const { t } = usePreferences();
  const [offset, setOffset] = useState(0);
  const fetchPage = useCallback(() => load(offset), [load, offset]);
  return <Read key={offset} load={fetchPage}>{(rows) => <>
    {rows.length ? children(rows) : <p>{t("No hay registros.")}</p>}
    <div className="field-grid">
      <button className="button secondary" disabled={offset === 0} onClick={() => setOffset(offset - 25)}>{t("Anterior")}</button>
      <button className="button secondary" disabled={rows.length < 25} onClick={() => setOffset(offset + 25)}>{t("Siguiente")}</button>
    </div>
  </>}</Read>;
}

function PaymentHistory({ id }: { id: number }) {
  const { t } = usePreferences();
  const load = useCallback((offset: number) => remoteFinance.payments(id, offset), [id]);
  return <Page load={load}>{(rows) => <ul className="records">{rows.map((row) => <li key={row.payment_id}>
    <span>{row.receipt_number} · {t(labels[row.kind])} · {t(labels[row.method])} · {t(labels[row.accreditation])}</span>
    <strong>{row.amount} {row.currency}</strong>
  </li>)}</ul>}</Page>;
}

function GuaranteeHistory({ id }: { id: number }) {
  const { t } = usePreferences();
  const balance = useCallback(() => remoteFinance.guarantee(id), [id]);
  const load = useCallback((offset: number) => remoteFinance.movements(id, offset), [id]);
  return <>
    <Read load={balance}>{(row) => <p>{t("Garantía exigida")} {row.required} {row.currency} · {t("Custodia")} {row.in_custody} {row.currency} · {t("Pendiente")} {row.outstanding} {row.currency}</p>}</Read>
    <Page load={load}>{(rows) => <ul className="records">{rows.map((row) => <li key={row.movement_id}>
      <span>{row.receipt_number} · {t(row.nature)} · {t(labels[row.method])} · {t(labels[row.accreditation])}</span>
      <strong>{row.amount} {row.currency}</strong>
    </li>)}</ul>}</Page>
  </>;
}

type Submission = { reservation: number; body: MovementIntent; kind: PaymentKind | "guarantee"; charge?: string };

function AdvanceAccreditation({ id, revision, onAccredited }: { id: number; revision: string; onAccredited: () => void }) {
  const { t } = usePreferences();
  const pending = useRef<{ payment: number; body: AccreditAdvance } | undefined>(undefined);
  const sending = useRef(false);
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState<unknown>();
  const [receipt, setReceipt] = useState("");

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (sending.current) return;
    const data = new FormData(event.currentTarget);
    sending.current = true;
    setBusy(true);
    setFailure(undefined);
    try {
      if (!pending.current) {
        const file = data.get("evidence");
        let evidence: string | undefined;
        if (file instanceof File && file.size) {
          if (file.size > 131072) throw new FinancialRequestError(413);
          const bytes = new Uint8Array(await file.arrayBuffer());
          evidence = btoa(Array.from(bytes, (byte) => String.fromCharCode(byte)).join(""));
        }
        pending.current = { payment: Number(data.get("payment")), body: {
          expected_revision: revision, idempotency_key: crypto.randomUUID(), evidence_pdf: evidence,
        } };
      }
      const result = await remoteFinance.accreditAdvance(id, pending.current.payment, pending.current.body);
      setReceipt(result.receipt_number);
      pending.current = undefined;
      onAccredited();
    } catch (reason) {
      setFailure(reason);
      if (reason instanceof FinancialRequestError && reason.status < 500) pending.current = undefined;
    } finally {
      sending.current = false;
      setBusy(false);
    }
  }

  if (receipt) return <p role="status">{t("Adelanto acreditado")} · {receipt}</p>;
  return <form className="stack" onSubmit={submit}>
    <fieldset className="field-grid" disabled={busy || !!pending.current}>
      <label>{t("Identificador del pago")}<input name="payment" type="number" min={1} max={2147483647} required /></label>
      <label>{t("Comprobante PDF para tarjeta, transferencia o QR (máximo 128 KiB)")}
        <input name="evidence" type="file" accept="application/pdf,.pdf" /></label>
      <label><input type="checkbox" required /> {t("Verifiqué el efectivo recibido o la conciliación del pago.")}</label>
    </fieldset>
    <button className="button" disabled={busy}>{t(pending.current ? "Reintentar" : "Acreditar adelanto")}</button>
    {failure !== undefined && <Failure reason={failure} />}
  </form>;
}

function MovementForm({ id, permittedGuarantee, cashier, changeRecord }: {
  id: number; permittedGuarantee: boolean; cashier: boolean; changeRecord: () => void;
}) {
  const { t } = usePreferences();
  const load = useCallback(() => remoteFinance.summary(id), [id]);
  const resource = useResource(load);
  const [kind, setKind] = useState<Submission["kind"]>("adelanto");
  const [pending, setPending] = useState<Submission>();
  const [receipt, setReceipt] = useState<PaymentReceipt | GuaranteeMovement>();
  const [failure, setFailure] = useState<unknown>();
  const busy = useRef(false);
  const [sending, setSending] = useState(false);
  const [accreditationCompleted, setAccreditationCompleted] = useState(false);

  async function send(submission: Submission) {
    if (busy.current) return;
    busy.current = true;
    setSending(true);
    setFailure(undefined);
    setPending(submission);
    try {
      const result = submission.kind === "guarantee"
        ? await remoteFinance.recordGuarantee(submission.reservation, submission.body)
        : await remoteFinance.recordPayment(submission.reservation, {
          ...submission.body, kind: submission.kind, ...(submission.charge ? { charge_id: submission.charge } : {}),
        });
      setReceipt(result);
      setPending(undefined);
      resource.retry();
    } catch (reason) {
      setFailure(reason);
      if (reason instanceof FinancialRequestError && [401, 403, 404, 422].includes(reason.status)) setPending(undefined);
    } finally {
      busy.current = false;
      setSending(false);
    }
  }

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (pending || !resource.value?.writes_enabled || resource.failed) return;
    const form = new FormData(event.currentTarget);
    const reference = String(form.get("reference") ?? "").trim();
    void send({
      reservation: id, kind, charge: kind === "cargo" ? String(form.get("charge")) : undefined,
      body: {
        amount: String(form.get("amount")), currency: resource.value.currency, method: form.get("method") as Method,
        effective_at: `${String(form.get("effective"))}:00-04:00`, expected_revision: resource.value.revision,
        idempotency_key: crypto.randomUUID(), ...(reference ? { reference } : {}),
      },
    });
  }

  if (resource.failed && !pending && !receipt) return <>
    <Failure reason={resource.error} retry={resource.retry} />
    <button className="button secondary" onClick={changeRecord}>{t("Cambiar reserva")}</button>
  </>;
  if (!resource.value && !pending) return <p role="status">{t("Cargando…")}</p>;
  const summary = resource.value;
  return <section className="stack">
    {summary && <p>#{summary.reservation_id} · {t(summary.state)} · {t("Precio pactado")} {summary.agreed_price} {summary.currency} ·{" "}
      {t("Adelanto exigido")} {summary.advance_required} · {t("Acreditado")} {summary.advance_accredited} ·{" "}
      {t("Pendiente")} {summary.advance_pending} · {t("Vencimiento")} {summary.advance_deadline ?? "—"}</p>}
    <form className="stack" onSubmit={submit}>
      <fieldset className="field-grid" disabled={!summary?.writes_enabled || !!pending || sending || resource.failed || !!receipt}>
        <label>{t("Concepto")}<select value={kind} onChange={(event) => setKind(event.target.value as Submission["kind"])}>
          {paymentKinds.map((value) => <option key={value} value={value}>{t(labels[value])}</option>)}
          {permittedGuarantee && <option value="guarantee">{t("Garantía")}</option>}
        </select></label>
        <label>{t("Método")}<select name="method">{methods.map((method) => <option key={method} value={method}>{t(labels[method])}</option>)}</select></label>
        <label>{t("Importe")}<input name="amount" inputMode="decimal" pattern="[0-9]{1,18}([.][0-9]{1,10})?" required /></label>
        <label>{t("Fecha efectiva (La Paz)")}<input name="effective" type="datetime-local" required /></label>
        <label>{t("Referencia operativa")}<input name="reference" placeholder="OP-" maxLength={64} /></label>
        {kind === "cargo" && <label>{t("Identificador del cargo")}<input name="charge" required /></label>}
      </fieldset>
      {summary?.writes_enabled && !receipt && !pending && <button className="button" disabled={sending || resource.failed}>{t("Registrar movimiento")}</button>}
    </form>
    {summary && !summary.writes_enabled && <p className="notice">{t("El registro financiero está deshabilitado.")}</p>}
    {failure !== undefined && <Failure reason={failure} retry={pending ? () => void send(pending) : undefined} />}
    {pending && <p role="status">{t("Conserva esta pantalla para reintentar con la misma clave.")}</p>}
    {cashier && summary?.writes_enabled && (summary.state === "pendiente" || accreditationCompleted) &&
      <AdvanceAccreditation id={id} revision={summary.revision} onAccredited={() => {
        setAccreditationCompleted(true);
        resource.retry();
      }} />}
    {receipt && <p role="status">{receipt.receipt_number} · {receipt.amount} {receipt.currency} · {t(labels[receipt.accreditation])}{" "}
      <button className="button secondary" onClick={() => setReceipt(undefined)}>{t("Nuevo movimiento")}</button></p>}
    {!pending && !sending && <button className="button secondary" onClick={changeRecord}>{t("Cambiar reserva")}</button>}
  </section>;
}

function RefundsAndReceipt({ id }: { id: number }) {
  const { t } = usePreferences();
  const receipt = useCallback(() => remoteFinance.receipt(id), [id]);
  const refunds = useCallback((offset: number) => remoteFinance.refunds(id, offset), [id]);
  const entitlement = useCallback(() => remoteFinance.refundEntitlement(id), [id]);
  return <>
    <Read load={receipt}>{(row) => <p>{t("Comprobante de pago")} {row.receipt_number} · {row.amount} {row.currency} · {t(labels[row.accreditation])}</p>}</Read>
    <h2>{t("Reembolsos")}</h2>
    <Read load={entitlement}>{(row) => <p>{row.policy} · {t("Derecho reconocido")} {row.amount} {row.currency} ·{" "}
      {t("Pendiente")} {row.pending} · {t("Devuelto")} {row.returned} · {t(labels[row.method])}
      {row.reason && <> · {row.reason}</>}{row.authorization_id && <> · {t("Autorización")} {row.authorization_id}</>}
    </p>}</Read>
    <Page load={refunds}>{(rows) => <ul className="records">{rows.map((row) => <li key={row.refund_id}>
      {row.receipt_number} · {row.policy} · {t(labels[row.method])} · {row.amount} {row.currency}
      {row.authorizer_id !== null && <> · {t("Autorizador")} #{row.authorizer_id}</>}
    </li>)}</ul>}</Page>
    <p className="notice">{t("El registro de reembolsos depende de una autorización verificable.")}</p>
  </>;
}

function Settlement({ id }: { id: number }) {
  const { t } = usePreferences();
  const load = useCallback(() => remoteFinance.settlement(id), [id]);
  return <Read load={load}>{(row) => <>
    <p>#{row.rental_id} · {t("Precio pactado")} {row.agreed_price} {row.currency} · {t("Exigible")} {row.due} · {t("Acreditado")} {row.accredited} · {t("Custodia")} {row.custody}</p>
    <p>{t("Deducciones")} {row.covered_by_guarantee} · {t("Crédito autorizado")} {row.authorized_credit} · {t("Saldo")} {row.balance}</p>
    {!!row.pending_charge_ids.length && <p>{t("Cargos pendientes de determinación")} · {row.pending_charge_ids.join(", ")}</p>}
    {!!row.determined_charges.length && <ul className="records">{row.determined_charges.map(({ charge_id, line }) =>
      <li key={charge_id}>{t(line.concept)} · {line.amount} {line.currency}</li>)}</ul>}
    {!!row.open_obligations.length && <ul>{row.open_obligations.map((obligation) => <li key={obligation}>{obligation}</li>)}</ul>}
    <p>{t(row.ready ? "Listo para verificar la liquidación" : "Liquidación pendiente")}</p>
  </>}</Read>;
}

export function RemotePayments({ role }: { role: Role }) {
  const { t } = usePreferences();
  const canRead = role === "owner" || role === "billing";
  const canWrite = role === "billing" || role === "counter" || role === "handover";
  // Selecting another record must never discard a submitted intent.
  const [record, setRecord] = useState<number>();
  return <div className="stack">
    {canWrite && <section className="panel-card stack">
      {!record && <form className="field-grid" onSubmit={(event) => {
        event.preventDefault();
        setRecord(Number(new FormData(event.currentTarget).get("reservation")));
      }}>
        <label>{t("Reserva")}<input type="number" min={1} max={2147483647} required name="reservation" /></label>
        <button className="button">{t("Consultar")}</button>
      </form>}
      {record && <MovementForm id={record} cashier={role === "billing"} permittedGuarantee={role !== "handover"} changeRecord={() => setRecord(undefined)} />}
    </section>}
    {canRead && <>
      <ById label="Reserva">{(id) => <div key={id} className="stack">
        <h2>{t("Historial de pagos")}</h2><PaymentHistory id={id} />
        <h2>{t("Garantía")}</h2><GuaranteeHistory id={id} />
        <p className="notice">{t("Las deducciones y devoluciones de garantía requieren una fuente autorizada.")}</p>
      </div>}</ById>
      <ById label="Pago">{(id) => <RefundsAndReceipt key={id} id={id} />}</ById>
      <ById label="Alquiler">{(id) => <Settlement key={id} id={id} />}</ById>
    </>}
  </div>;
}

function InvoiceDetail({ id }: { id: number }) {
  const { t } = usePreferences();
  const load = useCallback(() => remoteFinance.invoice(id), [id]);
  return <Read load={load}>{(invoice) => <>
    <p>#{invoice.invoice_id} · {t(invoice.document === "interno" ? "Documento interno" : "Factura fiscal externa")} · {invoice.total} {invoice.currency}</p>
    {invoice.fiscal_reference && <p>{invoice.fiscal_reference}</p>}
    <p>{t("Cliente")} #{invoice.customer_id} · {invoice.issued_at} · {t(invoice.kind === "empresarial" ? "Empresarial" : "Individual")}</p>
    {invoice.legal_name && <p>{t("Razón social")} {invoice.legal_name} · NIT {invoice.tax_id ?? "—"}</p>}
    {invoice.fiscal_data_verified !== null && <p>{t(invoice.fiscal_data_verified ? "Datos fiscales verificados" : "Datos fiscales pendientes")}</p>}
    {invoice.period_start && invoice.period_end && <p>{invoice.period_start} – {invoice.period_end}</p>}
    <p>{t("Solicitud de factura")} {invoice.request_id}</p>
    <ul className="records">{invoice.lines.map((line) => <li key={line.source_id}>
      <span>{t("Vehículo")} #{line.vehicle_id} · {t("Reserva")} #{line.reservation_id} · {line.starts_on} – {line.ends_on} · {line.concept}</span>
      <strong>{line.subtotal} {line.currency} · {t("Descuento")} {line.discount}</strong>
    </li>)}</ul>
  </>}</Read>;
}

export function RemoteInvoices() {
  const { t } = usePreferences();
  return <div className="stack">
    <section className="panel-card stack">
      <h2>{t("Facturas")}</h2>
      <Page load={remoteFinance.invoices}>{(rows) => <ul className="records">{rows.map((row) => <li key={row.invoice_id}>
        <span>#{row.invoice_id} · {t(row.document === "interno" ? "Documento interno" : "Factura fiscal externa")}</span><strong>{row.total} {row.currency}</strong>
      </li>)}</ul>}</Page>
      <p className="notice">{t("Emisión pendiente de autorización y verificación fiscal.")}</p>
    </section>
    <ById label="Factura">{(id) => <InvoiceDetail key={id} id={id} />}</ById>
  </div>;
}

export function RemoteReceivables() {
  const { t } = usePreferences();
  const [filters, setFilters] = useState<Record<string, string>>({});
  const load = useCallback((offset: number) => remoteFinance.receivables(offset, filters), [filters]);
  return <section className="panel-card stack">
    <form className="field-grid" onSubmit={(event) => {
      event.preventDefault();
      const data = new FormData(event.currentTarget);
      setFilters(Object.fromEntries([...data].filter(([, value]) => !!value)) as Record<string, string>);
    }}>
      <label>{t("Cliente")}<input type="number" min={1} max={2147483647} name="customer_id" /></label>
      <label>{t("Estado")}<select name="status"><option value="">{t("Todos")}</option>
        {["vigente", "en_mora", "saldada"].map((status) => <option key={status} value={status}>{t(labels[status])}</option>)}
      </select></label>
      <button className="button secondary">{t("Consultar")}</button>
    </form>
    <Page key={JSON.stringify(filters)} load={load}>{(rows) => <ul className="records">{rows.map((row) => <li key={row.obligation_id}>
      <div>{t("Cliente")} #{row.customer_id} · {t(labels[row.status])} · {t("Vencimiento")} {row.due_on} · {row.age_days} {t("días")}
        {row.credit_position && <p>{t("Límite de crédito")} {row.credit_position.limit} {row.currency} ·{" "}
          {t("Crédito utilizado")} {row.credit_position.used} · {t("Crédito disponible")} {row.credit_position.available} ·{" "}
          {t(row.credit_position.overdue ? "En mora" : "Sin mora")}</p>}
      </div>
      <strong>{t("Saldo")} {row.balance} {row.currency} · {t("Importe")} {row.amount} · {t("Acreditado")} {row.applied}</strong>
    </li>)}</ul>}</Page>
  </section>;
}

export function RemoteClosings() {
  const { t } = usePreferences();
  return <section className="panel-card stack">
    <p className="notice">{t("El registro del cierre requiere una conciliación autorizada.")}</p>
    <Page load={remoteFinance.closings}>{(rows) => <ul className="records">{rows.map((row) => <li key={row.closing_id}>
      <div><strong>{row.receipt_number}</strong> · {t("Empleado")} #{row.actor_id} · {t("Sucursal")} #{row.branch_id}
        <p>{row.starts_at} – {row.ends_at}</p>
        {row.counted_cash !== null && <p>{t("Efectivo contado")} {row.counted_cash} {row.currency} · {t("Diferencia")} {row.cash_difference ?? "—"}</p>}
        {!!row.included_movement_ids.length && <p>{t("Movimientos incluidos")} · {row.included_movement_ids.join(", ")}</p>}
        {row.observations && <p>{t("Observaciones")} · {row.observations}</p>}
        {row.totals.map((total) => <p key={total.method}>{t(labels[total.method])} · {t("Flujo esperado")} {total.expected_flow} {row.currency} ·{" "}
          {t("Cobros")} {total.collections} · {t("Garantía")} {total.deposits} · {t("Reembolsos")} {total.refunds} ·{" "}
          {t("Devoluciones")} {total.guarantee_returns} · {t("Deducciones")} {total.deductions} · {t("Reversos")} {total.reversals}</p>)}
      </div>
    </li>)}</ul>}</Page>
  </section>;
}
