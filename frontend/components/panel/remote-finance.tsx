"use client";

import { useCallback, useEffect, useRef, useState, type FormEvent, type ReactNode } from "react";
import {
  FinancialRequestError, methods, paymentKinds, remoteFinance,
  type AccreditAdvance, type DisbursementIntent, type DisbursementReceipt, type GuaranteeMovement, type Method, type MovementIntent, type PaymentKind, type PaymentReceipt,
  type ClosingIntent, type ClosingPreview, type CompanyInvoiceIntent, type ReceivableCollection, type SettlementCharge, type SettlementConfirmation, type SettlementPlan, type SettlementReceipt,
} from "../../app/services/remote-finance.service";
import type { Role } from "../../lib/permissions";
import { usePreferences } from "../layout/preferences";
import { useResource } from "../ui/use-resource";
import { QrPayment } from "../ui/qr-payment";
import { RentalClose } from "./rental-close";
import { formatMoney } from "../../lib/format";

const labels: Record<string, string> = {
  efectivo: "Efectivo", tarjeta: "Tarjeta", transferencia: "Transferencia", qr: "QR",
  adelanto: "Adelanto", parcial: "Parcial", final: "Final", cargo: "Cargo",
  registrado: "Registrado", acreditado: "Acreditado", no_verificable: "No verificable",
  vigente: "Vigente", en_mora: "En mora", saldada: "Saldada",
};

function Failure({ reason, retry }: { reason: unknown; retry?: () => void }) {
  const { t } = usePreferences();
  const status = reason instanceof FinancialRequestError ? reason.status : 503;
  const message = status === 503 ? "No se pudo completar la operación: revisa el monto exacto, el concepto y la fecha, o intenta de nuevo."
    : status === 409 ? "La operación no corresponde al estado actual de la reserva. Actualiza e intenta de nuevo."
    : status === 403 || status === 404 ? "Esta reserva no se puede consultar con tu sesión (revisa el número y la sucursal)."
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

function GuaranteeHistory({ id, cashier }: { id: number; cashier: boolean }) {
  const { t } = usePreferences();
  const [version, setVersion] = useState(0);
  // La versión vuelve a consultar custodia y movimientos después de cada acreditación.
  const balance = useCallback(() => (void version, remoteFinance.guarantee(id)), [id, version]);
  const load = useCallback((offset: number) => (void version, remoteFinance.movements(id, offset)), [id, version]);
  const disbursements = useCallback((offset: number) => remoteFinance.guaranteeDisbursements(id, offset), [id]);
  return <>
    <Read key={`balance-${version}`} load={balance}>{(row) => <p>{t("Garantía exigida")} {row.required} {row.currency} · {t("Custodia")} {row.in_custody} {row.currency} · {t("Pendiente")} {row.outstanding} {row.currency}</p>}</Read>
    <Page key={`movements-${version}`} load={load}>{(rows) => <ul className="records">{rows.map((row) => <li key={row.movement_id}>
      <span>{row.receipt_number} · {t(row.nature)} · {t(labels[row.method])} · {t(labels[row.accreditation])}
        {row.accreditation_receipt ? ` · ${row.accreditation_receipt}` : ""}</span>
      <strong>{row.amount} {row.currency}</strong>
      {cashier && row.nature === "aporte" && row.accreditation === "registrado" &&
        <GuaranteeAccreditation reservation={id} movement={row.movement_id} method={row.method}
          onAccredited={() => setVersion((value) => value + 1)} />}
      {cashier && row.nature === "aporte" && row.accreditation === "acreditado" &&
        <DisbursementForm reservation={id} method={row.method} contribution={row.movement_id} />}
    </li>)}</ul>}</Page>
    <h3>{t("Comprobantes de devolución de garantía")}</h3>
    <Page load={disbursements}>{(rows) => <DisbursementReceipts rows={rows} />}</Page>
  </>;
}

function GuaranteeAccreditation({ reservation, movement, method, onAccredited }: {
  reservation: number; movement: string; method: Method; onAccredited: () => void;
}) {
  const load = useCallback(() => remoteFinance.summary(reservation), [reservation]);
  return <Read load={load}>{(row) => row.writes_enabled && row.state === "confirmada" &&
    <GuaranteeAccreditationSubmission reservation={reservation} revision={row.revision}
      movement={movement} method={method} onAccredited={onAccredited} />
  }</Read>;
}

function GuaranteeAccreditationSubmission({ reservation, revision, movement, method, onAccredited }: {
  reservation: number; revision: string; movement: string; method: Method; onAccredited: () => void;
}) {
  const { t } = usePreferences();
  const pending = useRef<AccreditAdvance | undefined>(undefined);
  const sending = useRef(false);
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState<unknown>();

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (sending.current) return;
    const data = new FormData(event.currentTarget);
    sending.current = true;
    setBusy(true);
    setFailure(undefined);
    try {
      if (!pending.current) {
        let evidence: string | undefined;
        if (method !== "efectivo") {
          const file = data.get("evidence");
          if (!(file instanceof File) || file.size === 0 || file.size > 131072) throw new FinancialRequestError(413);
          const bytes = new Uint8Array(await file.arrayBuffer());
          evidence = btoa(Array.from(bytes, (byte) => String.fromCharCode(byte)).join(""));
        }
        pending.current = { expected_revision: revision, idempotency_key: crypto.randomUUID(), evidence_pdf: evidence };
      }
      await remoteFinance.accreditGuarantee(reservation, movement, pending.current);
      pending.current = undefined;
      onAccredited();
    } catch (reason) {
      setFailure(reason);
      pending.current = undefined;
    } finally {
      sending.current = false;
      setBusy(false);
    }
  }

  return <form className="stack" onSubmit={submit}>
    <fieldset className="field-grid" disabled={busy || !!pending.current}>
      {method !== "efectivo" && <label>{t("Conciliación PDF de la garantía (máximo 128 KiB)")}
        <input name="evidence" type="file" accept="application/pdf,.pdf" required />
      </label>}
      <label><input type="checkbox" required /> {t(method === "efectivo"
        ? "Verifiqué el efectivo de la garantía recibido en caja."
        : "Verifiqué la conciliación de la garantía con el medio de pago.")}</label>
    </fieldset>
    <button className="button" disabled={busy}>{t(pending.current ? "Reintentar" : "Acreditar garantía")}</button>
    {failure !== undefined && <Failure reason={failure} />}
  </form>;
}

function DisbursementReceipts({ rows }: { rows: DisbursementReceipt[] }) {
  const { t } = usePreferences();
  return <ul className="records">{rows.map((row) => <li key={row.disbursement_id}>
    {row.receipt_number} · {t(labels[row.method])} · {row.amount} {row.currency}
  </li>)}</ul>;
}

function DisbursementForm({ reservation, method, contribution, payment }: {
  reservation: number; method: Method; contribution?: string; payment?: number;
}) {
  const load = useCallback(() => remoteFinance.summary(reservation), [reservation]);
  return <Read load={load}>{(row) => row.writes_enabled && ["cancelada", "no presentada"].includes(row.state) &&
    (contribution !== undefined || Number(row.advance_accredited) > 0) &&
    <DisbursementSubmission reservation={reservation} revision={row.revision}
      method={method} contribution={contribution} payment={payment} />
  }</Read>;
}

function DisbursementSubmission({ reservation, revision, method, contribution, payment }: {
  reservation: number; revision: string; method: Method; contribution?: string; payment?: number;
}) {
  const { t } = usePreferences();
  const pending = useRef<DisbursementIntent | undefined>(undefined);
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
        let evidence: string | undefined;
        if (method !== "efectivo") {
          const file = data.get("evidence");
          if (!(file instanceof File) || file.size === 0 || file.size > 131072) throw new FinancialRequestError(413);
          const bytes = new Uint8Array(await file.arrayBuffer());
          evidence = btoa(Array.from(bytes, (byte) => String.fromCharCode(byte)).join(""));
        }
        pending.current = { expected_revision: revision, idempotency_key: crypto.randomUUID(), evidence_pdf: evidence };
      }
      const result = payment !== undefined
        ? await remoteFinance.recordRefund(payment, pending.current)
        : contribution !== undefined
        ? await remoteFinance.returnGuarantee(reservation, { ...pending.current, contribution_id: contribution })
        : undefined;
      if (!result) throw new FinancialRequestError(422);
      setReceipt(`${result.receipt_number} · ${result.amount} ${result.currency}`);
      pending.current = undefined;
    } catch (reason) {
      setFailure(reason);
      pending.current = undefined;
    } finally {
      sending.current = false;
      setBusy(false);
    }
  }

  if (receipt) return <p role="status">{t("Comprobante de egreso")} {receipt}</p>;
  return <form className="stack" onSubmit={submit}>
    <fieldset className="field-grid" disabled={busy || !!pending.current}>
      {method !== "efectivo" && <label>{t("Comprobante PDF del egreso (máximo 128 KiB)")}
        <input name="evidence" type="file" accept="application/pdf,.pdf" required />
      </label>}
      <label><input type="checkbox" required /> {t("Verifiqué que el egreso se realizó por el medio original.")}</label>
    </fieldset>
    <button className="button" disabled={busy}>{t(pending.current ? "Reintentar" :
      contribution ? "Registrar devolución de garantía" : "Registrar reembolso")}</button>
    {failure !== undefined && <Failure reason={failure} />}
  </form>;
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
      pending.current = undefined;
    } finally {
      sending.current = false;
      setBusy(false);
    }
  }

  if (receipt) return <p role="status">{t("Pago acreditado")} · {receipt}</p>;
  return <form className="stack" onSubmit={submit}>
    <fieldset className="field-grid" disabled={busy || !!pending.current}>
      <label>{t("Identificador del pago")}<input name="payment" type="number" min={1} max={2147483647} required /></label>
      <label>{t("Comprobante PDF para tarjeta, transferencia o QR (máximo 128 KiB)")}
        <input name="evidence" type="file" accept="application/pdf,.pdf" /></label>
      <label><input type="checkbox" required /> {t("Verifiqué el efectivo recibido o la conciliación del pago.")}</label>
    </fieldset>
    <button className="button" disabled={busy}>{t(pending.current ? "Reintentar" : "Acreditar pago")}</button>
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
      setPending(undefined);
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
    {failure !== undefined && <Failure reason={failure} />}
    {cashier && summary?.writes_enabled &&
      (["pendiente", "en curso", "finalizada"].includes(summary.state) || accreditationCompleted) &&
      <AdvanceAccreditation id={id} revision={summary.revision} onAccredited={() => {
        setAccreditationCompleted(true);
        resource.retry();
      }} />}
    {receipt && <p role="status">{receipt.receipt_number} · {receipt.amount} {receipt.currency} · {t(labels[receipt.accreditation])}{" "}
      <button className="button secondary" onClick={() => setReceipt(undefined)}>{t("Nuevo movimiento")}</button></p>}
    {!pending && !sending && <button className="button secondary" onClick={changeRecord}>{t("Cambiar reserva")}</button>}
  </section>;
}

function RefundsAndReceipt({ id, cashier }: { id: number; cashier: boolean }) {
  const { t } = usePreferences();
  const receipt = useCallback(() => remoteFinance.receipt(id), [id]);
  const refunds = useCallback((offset: number) => remoteFinance.paymentDisbursements(id, offset), [id]);
  return <>
    <Read load={receipt}>{(row) => <>
      <p>{t("Comprobante de pago")} {row.receipt_number} · {row.amount} {row.currency} · {t(labels[row.accreditation])}</p>
      {cashier && row.kind === "adelanto" &&
        <DisbursementForm reservation={row.reservation_id} method={row.method} payment={id} />}
    </>}</Read>
    <h2>{t("Reembolsos")}</h2>
    <Page load={refunds}>{(rows) => <DisbursementReceipts rows={rows} />}</Page>
  </>;
}

function SettlementChargeForm({ charge, submit, disabled }: {
  charge: SettlementCharge;
  submit: (status: "calculado" | "no_aplicable", amount: string, reason: string) => void;
  disabled: boolean;
}) {
  const { t } = usePreferences();
  const [status, setStatus] = useState<"calculado" | "no_aplicable">("calculado");
  return <form className="stack" onSubmit={(event) => {
    event.preventDefault();
    const data = new FormData(event.currentTarget);
    const reason = String(data.get("reason")).trim();
    if (reason) submit(status, String(data.get("amount") ?? ""), reason);
  }}>
    <fieldset className="field-grid" disabled={disabled}>
      <legend>{t("Resolver cargo")} · {t(charge.concept)}</legend>
      <label>{t("Resolución")}<select value={status} onChange={(event) =>
        setStatus(event.target.value === "no_aplicable" ? "no_aplicable" : "calculado")}>
        <option value="calculado">{t("Calculado")}</option>
        <option value="no_aplicable">{t("No aplicable")}</option>
      </select></label>
      {status === "calculado" && <label>{t("Importe")}
        <input name="amount" inputMode="decimal" pattern="[0-9]{1,10}([.][0-9]{1,2})?" required />
      </label>}
      <label>{t("Motivo")}<input name="reason" maxLength={500} required /></label>
    </fieldset>
    <button className="button secondary" disabled={disabled}>{t("Guardar resolución")}</button>
  </form>;
}

function SettlementPlanView({ id, role }: { id: number; role: Role }) {
  const load = useCallback(() => remoteFinance.settlementPlan(id), [id]);
  const { value: plan, retry: reload, error, failed } = useResource<SettlementPlan>(load);
  const { t } = usePreferences();
  const pending = useRef<SettlementConfirmation | undefined>(undefined);
  const sending = useRef(false);
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState<unknown>();
  const [receipt, setReceipt] = useState<SettlementReceipt>();
  const [invoice, setInvoice] = useState<{ invoice_id: number; total: string; currency: string }>();
  const [reference, setReference] = useState("");

  async function act(operation: () => Promise<unknown>) {
    if (sending.current) return;
    sending.current = true;
    setBusy(true);
    setFailure(undefined);
    try {
      await operation();
      reload();
    } catch (reason) {
      setFailure(reason);
      if (reason instanceof FinancialRequestError && reason.status === 409) reload();
    } finally {
      sending.current = false;
      setBusy(false);
    }
  }

  function confirm(revision: string, form: FormData) {
    void act(async () => {
      if (!pending.current) {
        const evidence: Record<string, string> = {};
        let size = 0;
        for (const item of plan?.proposal?.returns ?? []) {
          if (item.method === "efectivo") continue;
          const file = form.get(item.contribution_id);
          if (!(file instanceof File) || file.size === 0 || file.size > 131072) throw new FinancialRequestError(413);
          size += file.size;
          if (size > 1400000) throw new FinancialRequestError(413);
          const bytes = new Uint8Array(await file.arrayBuffer());
          evidence[item.contribution_id] = btoa(Array.from(bytes, (byte) => String.fromCharCode(byte)).join(""));
        }
        pending.current = { revision, key: crypto.randomUUID(), reference: reference.trim() || undefined,
          return_evidence: Object.keys(evidence).length ? evidence : undefined };
      }
      try {
        setReceipt(await remoteFinance.confirmSettlement(id, pending.current));
        pending.current = undefined;
      } catch (reason) {
        pending.current = undefined;
        throw reason;
      }
    });
  }

  function issueInvoice() {
    void act(async () => setInvoice(await remoteFinance.issueInternalInvoice(id)));
  }

  const invoiceAction = invoice
    ? <p role="status">{t("Factura interna")} #{invoice.invoice_id} · {invoice.total} {invoice.currency}</p>
    : role === "billing" && <button className="button secondary" disabled={busy} onClick={issueInvoice}>
      {t("Emitir factura interna")}
    </button>;
  if (receipt) return <div className="stack">
    <p role="status">{t("Comprobante de liquidación")} {receipt.receipt_number} ·
      {" "}{t("Deducido")} {receipt.deducted} {receipt.currency} · {t("Devuelto")} {receipt.returned} {receipt.currency}</p>
    {Number(receipt.credit_amount ?? "0") > 0 &&
      <p>{t("Cuenta por cobrar generada")} · {receipt.credit_amount} {receipt.currency}</p>}
    {invoiceAction}
    {failure !== undefined && <Failure reason={failure} />}
  </div>;
  const retrySettlement = pending.current;
  if (!plan && !retrySettlement) return failed
    ? <Failure reason={error} retry={reload} />
    : <p role="status">{t("Cargando…")}</p>;

  const deductions = plan?.proposal?.deductions ?? [];
  const returns = plan?.proposal?.returns ?? [];
  const open = !!plan?.return_registered && !plan.settled;
  const determined = open && plan.pending_charges === 0;
  const needsApproval = deductions.some((item) => !plan?.approvals?.some((approval) =>
    approval.charge_id === item.charge_id && Number(approval.amount) >= Number(item.amount)));
  const covered = plan?.charges.every((charge) => Number(charge.remaining) <= 0 ||
    deductions.some((item) => item.charge_id === charge.id && Number(item.amount) >= Number(charge.remaining)));
  const canSettle = determined && Number(plan.rental_outstanding) <= Number(plan.credit_amount ?? "0") &&
    Number(plan.pending_accreditation) === 0 && covered && !needsApproval;
  const disabled = busy || !!retrySettlement;

  return <div className="stack">
    {plan && <>
      <p>#{plan.rental_id} · {t("Precio pactado")} {plan.price} {plan.currency} ·
        {" "}{t("Acreditado")} {plan.rental_paid} {plan.currency} · {t("Saldo del alquiler")} {plan.rental_outstanding} {plan.currency}</p>
      <p>{t("Pendiente de acreditación")} {plan.pending_accreditation} {plan.currency} ·
        {" "}{t("Saldo de cargos")} {plan.charges_outstanding} {plan.currency} · {t("Garantía disponible")} {plan.guarantee_available} {plan.currency}</p>
      {Number(plan.credit_amount ?? "0") > 0 &&
        <p>{t("Saldo previsto a crédito")} {plan.credit_amount} {plan.currency}</p>}
      {!!plan.charges.length && <ul className="records">{plan.charges.map((charge) => <li key={charge.id}>
        <span>{t(charge.concept)} · {t(charge.source)} · {charge.undetermined
          ? <strong>{t("Pendiente de determinar")}</strong>
          : <>{t("Pendiente")} {charge.remaining} {plan.currency}</>}</span>
        {role === "owner" && open && charge.source === "devolucion" && charge.undetermined &&
          <SettlementChargeForm charge={charge} disabled={disabled} submit={(status, amount, reason) =>
            void act(() => remoteFinance.resolveSettlementCharge(id, {
              revision: plan.revision, charge_id: charge.id, status, reason,
              ...(status === "calculado" ? { amount } : {}),
            }))} />}
      </li>)}</ul>}
      {open && plan.proposal && <section className="stack">
        <h3>{t("Propuesta de liquidación")}</h3>
        <ul className="records">{[...deductions, ...returns].map((item) => <li key={`${item.contribution_id}:${item.charge_id ?? "return"}`}>
          {t(item.charge_id ? "Deducción" : "Devolución")} · {item.charge_id &&
            <>{t(plan.charges.find((charge) => charge.id === item.charge_id)?.concept ?? item.charge_id)} · </>}
          {t(labels[item.method])} · {item.amount} {plan.currency}
        </li>)}</ul>
        {!deductions.length && !returns.length && <p>{t("Sin movimientos de garantía propuestos.")}</p>}
        {needsApproval && <p>{t("Las deducciones requieren autorización del Administrador.")}</p>}
      </section>}
      {plan.settled && <><p role="status">{t("Alquiler liquidado.")}</p>{invoiceAction}</>}
      {!plan.return_registered && <p>{t("Registra la devolución para liquidar el alquiler.")}</p>}
      {role === "owner" && determined && needsApproval &&
        <button className="button" disabled={disabled} onClick={() =>
          void act(() => remoteFinance.approveSettlement(id, plan.revision))}>{t("Autorizar deducciones")}</button>}
    </>}
    {role === "billing" && (retrySettlement || (plan && canSettle)) &&
      <form className="stack" onSubmit={(event) => {
        event.preventDefault();
        const revision = retrySettlement?.revision ?? plan?.revision;
        if (revision) confirm(revision, new FormData(event.currentTarget));
      }}>
        <fieldset className="field-grid" disabled={disabled}>
          {returns.filter((item) => item.method !== "efectivo").map((item) => <label key={item.contribution_id}>
            {t("PDF del egreso")} · {t(labels[item.method])} · {item.amount} {plan?.currency}
            <input name={item.contribution_id} type="file" accept="application/pdf,.pdf" required />
          </label>)}
          {!!returns.length && <label><input type="checkbox" required /> {t("Verifiqué la devolución por el medio original.")}</label>}
        </fieldset>
        <label>{t("Referencia del egreso (opcional)")}
          <input value={reference} onChange={(event) => setReference(event.target.value)} disabled={disabled} maxLength={200} />
        </label>
        <button className="button" disabled={busy}>{t(retrySettlement ? "Reintentar liquidación" : "Liquidar")}</button>
      </form>}
    {failure !== undefined && <Failure reason={failure} />}
  </div>;
}

/** Cajero: cobros de una reserva en dos bloques separados (Adelanto y Garantía), cada uno con QR de prueba y "Verificar". */
function ReservationCharges() {
  const { t } = usePreferences();
  const [record, setRecord] = useState<number>();
  const [version, setVersion] = useState(0);
  return <section className="panel-card stack">
    <h2>{t("Cobros de la reserva")}</h2>
    <form className="field-grid" onSubmit={(event) => {
      event.preventDefault();
      setRecord(Number(new FormData(event.currentTarget).get("reservation")));
      setVersion((value) => value + 1);
    }}>
      <label>{t("Reserva")}<input type="number" min={1} max={2147483647} required name="reservation" /></label>
      <button className="button">{t("Consultar")}</button>
    </form>
    {record && <ChargeBlocks key={`${record}-${version}`} id={record} />}
  </section>;
}

function ChargeBlocks({ id }: { id: number }) {
  const { t } = usePreferences();
  const loadSummary = useCallback(() => remoteFinance.summary(id), [id]);
  const summary = useResource(loadSummary);
  const loadGuarantee = useCallback(() => remoteFinance.guarantee(id), [id]);
  const guarantee = useResource(loadGuarantee);
  const refresh = () => window.setTimeout(() => { summary.retry(); guarantee.retry(); }, 2500);
  if (summary.failed) return <Failure reason={summary.error} retry={summary.retry} />;
  if (!summary.value) return <p role="status">{t("Cargando…")}</p>;
  const value = summary.value;
  const advancePaid = Number(value.advance_pending) <= 0 || value.state !== "pendiente";
  const confirmed = value.state === "confirmada" || value.state === "en curso";
  const outstanding = guarantee.value ? Number(guarantee.value.outstanding) : undefined;
  return <div className="stack">
    <p>#{value.reservation_id} · <span className="status">{t(value.state)}</span> · {t("Precio pactado")} {formatMoney(value.agreed_price)}</p>
    <div className="charge-grid">
      <QrPayment key={`adelanto-${value.revision}`} reservation={id} concept="adelanto" title={t("Adelanto (30 %)")} allowCash
        amount={advancePaid ? value.advance_required : value.advance_pending}
        disabled={value.state === "pendiente" && !advancePaid ? null
          : ["confirmada", "en curso", "finalizada"].includes(value.state) ? "Adelanto pagado." : "La reserva no admite adelanto."}
        onVerified={refresh} />
      <QrPayment key={`garantia-${value.revision}-${guarantee.value?.in_custody ?? ""}`} reservation={id} concept="garantia" allowCash
        title={t("Garantía (se cobra al entregar el vehículo)")}
        amount={guarantee.value ? (outstanding! > 0 ? guarantee.value.outstanding : guarantee.value.required) : undefined}
        disabled={value.state === "finalizada" ? "La garantía se resuelve en el cierre del alquiler."
          : !confirmed ? "Primero debe pagarse el adelanto (reserva confirmada)."
          : guarantee.failed ? "No se pudo leer la garantía. Pulsa Consultar de nuevo."
          : !guarantee.value ? "Cargando…"
          : outstanding! <= 0 ? "Garantía completa en custodia." : null}
        onVerified={refresh} />
    </div>
    {["en curso", "finalizada"].includes(value.state) && <RentalClose id={id} />}
  </div>;
}

export function RemotePayments({ role }: { role: Role }) {
  const { t } = usePreferences();
  const canRead = role === "owner" || role === "billing";
  const canWrite = role === "billing" || role === "counter" || role === "handover";
  // Selecting another record must never discard a submitted intent.
  const [record, setRecord] = useState<number>();
  return <div className="stack">
    {role === "billing" && <ReservationCharges />}
    {canWrite && <details className="panel-card stack" open={role !== "billing"}>
      <summary>{t(role === "billing" ? "Otros cobros (registro manual: parcial, final, cargos)" : "Registrar pago")}</summary>
      {!record && <form className="field-grid" onSubmit={(event) => {
        event.preventDefault();
        setRecord(Number(new FormData(event.currentTarget).get("reservation")));
      }}>
        <label>{t("Reserva")}<input type="number" min={1} max={2147483647} required name="reservation" /></label>
        <button className="button">{t("Consultar")}</button>
      </form>}
      {record && <MovementForm id={record} cashier={role === "billing"} permittedGuarantee={role !== "handover"} changeRecord={() => setRecord(undefined)} />}
    </details>}
    {canRead && <details className="stack" open={role !== "billing"}>
      <summary>{t("Historial y consultas")}</summary>
      <ById label="Reserva">{(id) => <div key={id} className="stack">
        <h2>{t("Historial de pagos")}</h2><PaymentHistory id={id} />
        <h2>{t("Garantía")}</h2><GuaranteeHistory id={id} cashier={role === "billing"} />
      </div>}</ById>
      <ById label="Pago">{(id) => <RefundsAndReceipt key={id} id={id} cashier={role === "billing"} />}</ById>
      <ById label="Alquiler">{(id) => <SettlementPlanView key={id} id={id} role={role} />}</ById>
    </details>}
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

export function RemoteInvoices({ canIssue }: { canIssue: boolean }) {
  const { t } = usePreferences();
  const pending = useRef<{ customer: number; body: CompanyInvoiceIntent } | undefined>(undefined);
  const sending = useRef(false);
  const [busy, setBusy] = useState(false);
  const [issued, setIssued] = useState<number>();
  const [failure, setFailure] = useState<unknown>();

  async function issue(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (sending.current) return;
    const form = new FormData(event.currentTarget);
    pending.current ??= { customer: Number(form.get("customer")), body: {
      period_start: String(form.get("from")), period_end: String(form.get("through")),
      idempotency_key: crypto.randomUUID(),
    } };
    sending.current = true;
    setBusy(true);
    setFailure(undefined);
    try {
      const invoice = await remoteFinance.issueCompanyInvoice(pending.current.customer, pending.current.body);
      setIssued(invoice.invoice_id);
      pending.current = undefined;
    } catch (reason) {
      setFailure(reason);
      pending.current = undefined;
    } finally {
      sending.current = false;
      setBusy(false);
    }
  }

  return <div className="stack">
    {canIssue && <section className="panel-card stack">
      <form className="stack" onSubmit={issue}>
        <fieldset className="field-grid" disabled={busy || !!pending.current}>
          <legend>{t("Factura interna empresarial")}</legend>
          <label>{t("Cliente empresarial")}<input name="customer" type="number" min={1} max={2147483647} required /></label>
          <label>{t("Desde")}<input name="from" type="date" required /></label>
          <label>{t("Hasta")}<input name="through" type="date" required /></label>
        </fieldset>
        <p>{t("Incluye liquidaciones del período cerrado que todavía no se facturaron.")}</p>
        <button className="button" disabled={busy}>{t(pending.current ? "Reintentar emisión" : "Emitir factura interna")}</button>
      </form>
      {issued !== undefined && <><p role="status">{t("Factura interna emitida")} #{issued}</p><InvoiceDetail key={issued} id={issued} /></>}
      {failure !== undefined && <Failure reason={failure} />}
    </section>}
    <section className="panel-card stack">
      <h2>{t("Facturas")}</h2>
      <Page key={issued} load={remoteFinance.invoices}>{(rows) => <ul className="records">{rows.map((row) => <li key={row.invoice_id}>
        <span>#{row.invoice_id} · {t(row.document === "interno" ? "Documento interno" : "Factura fiscal externa")}</span><strong>{row.total} {row.currency}</strong>
      </li>)}</ul>}</Page>
    </section>
    <ById label="Factura">{(id) => <InvoiceDetail key={id} id={id} />}</ById>
  </div>;
}

function CompanyCreditForm() {
  const { t } = usePreferences();
  const sending = useRef(false);
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState<unknown>();
  const [saved, setSaved] = useState<{ customer_id: number; revision: string }>();

  async function approve(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (sending.current) return;
    const form = new FormData(event.currentTarget);
    sending.current = true;
    setBusy(true);
    setFailure(undefined);
    setSaved(undefined);
    try {
      setSaved(await remoteFinance.approveCompanyCredit(Number(form.get("customer")), {
        expected_revision: Number(form.get("revision")), limit: String(form.get("limit")),
        term_days: Number(form.get("term")), valid_from: String(form.get("from")),
        valid_through: String(form.get("through")), portfolio_verified: form.has("verified"),
      }));
    } catch (reason) {
      setFailure(reason);
    } finally {
      sending.current = false;
      setBusy(false);
    }
  }

  return <form className="stack" onSubmit={approve}>
    <fieldset className="field-grid" disabled={busy}>
      <legend>{t("Autorización de crédito empresarial")}</legend>
      <label>{t("Cliente empresarial")}<input name="customer" type="number" min={1} max={2147483647} required /></label>
      <label>{t("Revisión vigente (0 para primera autorización)")}<input name="revision" type="number" min={0} required /></label>
      <label>{t("Límite en BOB")}<input name="limit" inputMode="decimal" pattern="[0-9]{1,10}([.][0-9]{1,2})?" required /></label>
      <label>{t("Plazo en días")}<input name="term" type="number" min={1} max={2147483647} required /></label>
      <label>{t("Vigente desde")}<input name="from" type="date" required /></label>
      <label>{t("Vigente hasta")}<input name="through" type="date" required /></label>
      <label><input name="verified" type="checkbox" /> {t("Verifiqué la cartera de la empresa.")}</label>
    </fieldset>
    <button className="button" disabled={busy}>{t("Guardar autorización")}</button>
    {saved && <p role="status">{t("Autorización guardada")} · {t("Cliente")} #{saved.customer_id} · {t("Revisión")} {saved.revision}</p>}
    {failure !== undefined && <Failure reason={failure} />}
  </form>;
}

function ReceivableCollectionForm({ obligation, balance, onCollected }: {
  obligation: string; balance: string; onCollected: (receipt: PaymentReceipt) => void;
}) {
  const { t } = usePreferences();
  const pending = useRef<ReceivableCollection | undefined>(undefined);
  const sending = useRef(false);
  const [method, setMethod] = useState<Method>("efectivo");
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState<unknown>();

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (sending.current) return;
    const form = new FormData(event.currentTarget);
    sending.current = true;
    setBusy(true);
    setFailure(undefined);
    try {
      if (!pending.current) {
        let evidence: string | undefined;
        if (method !== "efectivo") {
          const file = form.get("evidence");
          if (!(file instanceof File) || file.size === 0 || file.size > 131072) throw new FinancialRequestError(413);
          const bytes = new Uint8Array(await file.arrayBuffer());
          evidence = btoa(Array.from(bytes, (byte) => String.fromCharCode(byte)).join(""));
        }
        pending.current = { idempotency_key: crypto.randomUUID(), expected_balance: balance,
          amount: String(form.get("amount")), method, reference: String(form.get("reference") ?? "").trim() || undefined,
          evidence_pdf: evidence };
      }
      const receipt = await remoteFinance.collectReceivable(obligation, pending.current);
      pending.current = undefined;
      onCollected(receipt);
    } catch (reason) {
      setFailure(reason);
      pending.current = undefined;
    } finally {
      sending.current = false;
      setBusy(false);
    }
  }

  return <details><summary>{t("Cobrar cuenta")}</summary>
    <form className="stack" onSubmit={submit}>
      <fieldset className="field-grid" disabled={busy || !!pending.current}>
        <label>{t("Importe en BOB")}<input name="amount" inputMode="decimal" pattern="[0-9]{1,8}([.][0-9]{1,2})?" required /></label>
        <label>{t("Medio")}<select value={method} onChange={(event) => setMethod(event.target.value as Method)}>
          {methods.map((option) => <option key={option} value={option}>{t(labels[option])}</option>)}
        </select></label>
        {method !== "efectivo" && <>
          <label>{t("Referencia de conciliación")}<input name="reference" maxLength={64} required /></label>
          <label>{t("Comprobante PDF del cobro")}<input name="evidence" type="file" accept="application/pdf,.pdf" required /></label>
        </>}
        <label><input type="checkbox" required /> {t("Verifiqué que el pago se recibió.")}</label>
      </fieldset>
      <button className="button" disabled={busy}>{t(pending.current ? "Reintentar cobro" : "Registrar cobro")}</button>
      {failure !== undefined && <Failure reason={failure} />}
    </form>
  </details>;
}

export function RemoteReceivables({ approvesCredit, collects }: { approvesCredit: boolean; collects: boolean }) {
  const { t } = usePreferences();
  const [filters, setFilters] = useState<Record<string, string>>({});
  const [version, setVersion] = useState(0);
  const [receipt, setReceipt] = useState<PaymentReceipt>();
  const load = useCallback((offset: number) => remoteFinance.receivables(offset, filters), [filters]);
  return <section className="panel-card stack">
    {approvesCredit && <CompanyCreditForm />}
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
    {receipt && <p role="status">{t("Comprobante de cobro")} {receipt.receipt_number} · {receipt.amount} {receipt.currency}</p>}
    <Page key={`${JSON.stringify(filters)}:${version}`} load={load}>{(rows) => <ul className="records">{rows.map((row) => <li key={row.obligation_id}>
      <div>{t("Cliente")} #{row.customer_id} · {t(labels[row.status])} · {t("Vencimiento")} {row.due_on} · {row.age_days} {t("días")}
        {row.credit_position && <p>{t("Límite de crédito")} {row.credit_position.limit} {row.currency} ·{" "}
          {t("Crédito utilizado")} {row.credit_position.used} · {t("Crédito disponible")} {row.credit_position.available} ·{" "}
          {t(row.credit_position.overdue ? "En mora" : "Sin mora")}</p>}
      </div>
      <strong>{t("Saldo")} {row.balance} {row.currency} · {t("Importe")} {row.amount} · {t("Acreditado")} {row.applied}</strong>
      {collects && Number(row.balance) > 0 && <ReceivableCollectionForm obligation={row.obligation_id} balance={row.balance}
        onCollected={(payment) => { setReceipt(payment); setVersion((previous) => previous + 1); }} />}
    </li>)}</ul>}</Page>
  </section>;
}

/** Fecha de hoy en La Paz (AAAA-MM-DD), la misma zona con la que PostgreSQL arma la jornada. */
function todayInLaPaz() {
  return new Intl.DateTimeFormat("en-CA", { timeZone: "America/La_Paz" }).format(new Date());
}

/** Totales del día por método, antes de cerrar (solo movimientos que aún no entraron en otro cierre). */
function ClosingPreviewView({ day, version, onLoaded }: { day: string; version: number; onLoaded: (preview?: ClosingPreview) => void }) {
  const { t } = usePreferences();
  const load = useCallback(() => remoteFinance.closingPreview(day), [day, version]); // eslint-disable-line react-hooks/exhaustive-deps
  const resource = useResource(load);
  const value = resource.value;
  useEffect(() => { onLoaded(value); }, [value, onLoaded]);
  if (resource.failed) return <Failure reason={resource.error} retry={resource.retry} />;
  if (!value) return <p role="status">{t("Cargando…")}</p>;
  return <div className="stack">
    {value.already_closed && <p className="notice">{t("Ya registraste un cierre para esta fecha.")}</p>}
    <p>{t("Movimientos por cerrar")} · <strong>{value.movement_count}</strong> · {t("Efectivo esperado")} ·{" "}
      <strong>{value.expected_cash ?? "0"} BOB</strong></p>
    <ul className="records">{value.totals.map((total) => <li key={total.method}>
      <span>{t(labels[total.method])}</span>
      <span>{t("Cobros")} {total.collections} · {t("Garantía")} {total.deposits} · {t("Devoluciones")} {total.guarantee_returns}
        {Number(total.refunds) > 0 && <> · {t("Reembolsos")} {total.refunds}</>}
        {Number(total.deductions) > 0 && <> · {t("Deducciones")} {total.deductions}</>}</span>
      <strong>{t("Flujo esperado")} {total.expected_flow} BOB</strong>
    </li>)}</ul>
  </div>;
}

export function RemoteClosings({ role }: { role: Role }) {
  const { t } = usePreferences();
  const pending = useRef<ClosingIntent | undefined>(undefined);
  const sending = useRef(false);
  const [busy, setBusy] = useState(false);
  const [version, setVersion] = useState(0);
  const [receipt, setReceipt] = useState("");
  const [failure, setFailure] = useState<unknown>();
  const [day, setDay] = useState(todayInLaPaz);
  const [preview, setPreview] = useState<ClosingPreview>();
  const onPreview = useCallback((value?: ClosingPreview) => setPreview(value), []);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (sending.current) return;
    const form = new FormData(event.currentTarget);
    sending.current = true;
    setBusy(true);
    setFailure(undefined);
    try {
      pending.current ??= {
        business_day: String(form.get("day")),
        opening_cash: String(form.get("opening")),
        counted_cash: String(form.get("counted")),
        idempotency_key: crypto.randomUUID(),
        references: Object.fromEntries(["qr", "tarjeta", "transferencia"]
          .map((method) => [method, String(form.get(method) ?? "").trim()]).filter(([, reference]) => reference)),
      };
      const closed = await remoteFinance.close(pending.current);
      setReceipt(closed.receipt_number);
      setVersion((value) => value + 1);
      pending.current = undefined;
    } catch (reason) {
      setFailure(reason);
      pending.current = undefined;
    } finally {
      sending.current = false;
      setBusy(false);
    }
  }

  return <section className="panel-card stack">
    {role === "billing" && <form className="stack" onSubmit={submit}>
      <h2>{t("Cierre de caja diario")}</h2>
      <fieldset className="field-grid" disabled={busy || !!pending.current}>
        <label>{t("Fecha de caja")}<input name="day" type="date" required value={day} max={todayInLaPaz()}
          onChange={(event) => { setDay(event.target.value); setPreview(undefined); }} /></label>
        <label>{t("Efectivo de apertura")}<input name="opening" inputMode="decimal" defaultValue="0" pattern="[0-9]{1,10}([.][0-9]{1,2})?" required /></label>
        <label>{t("Efectivo contado")}<input name="counted" inputMode="decimal" pattern="[0-9]{1,10}([.][0-9]{1,2})?" required /></label>
        {(preview?.reference_methods ?? []).map((method) => <label key={`${day}:${method}`}>
          {t("Referencia de conciliación")} · {t(labels[method])}
          <input name={method} maxLength={200} required defaultValue={`${method.toUpperCase()}-${day}`} />
        </label>)}
      </fieldset>
      {day && <ClosingPreviewView key={`${day}:${version}`} day={day} version={version} onLoaded={onPreview} />}
      <small className="notice">{t("La diferencia (sobrante o faltante) se calcula con: contado − apertura − efectivo esperado.")}</small>
      <button className="button" disabled={busy || !preview || preview.already_closed}>
        {t(pending.current ? "Reintentar cierre" : "Cerrar caja")}</button>
    </form>}
    {receipt && <p role="status">{t("Comprobante de cierre")} {receipt}</p>}
    {failure !== undefined && <Failure reason={failure} />}
    <Page key={version} load={remoteFinance.closings}>{(rows) => <ul className="records">{rows.map((row) => <li key={row.closing_id}>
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
