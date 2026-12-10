"use client";

import { useCallback, useRef, useState } from "react";
import { AuthApiError } from "../../app/services/auth.service";
import { closeRental, rentalCloseView, type RentalCloseResult } from "../../app/services/reservations.service";
import { formatMoney } from "../../lib/format";
import { usePreferences } from "../layout/preferences";
import { TestQrCode } from "../ui/qr-payment";
import { useResource } from "../ui/use-resource";
import { Icon } from "../ui/icon";

const concepts: Record<string, string> = {
  danos: "Daños", combustible: "Combustible faltante", llenado: "Servicio de llenado", kilometraje: "Kilometraje extra",
  retraso: "Devolución tardía", limpieza: "Limpieza", accesorios: "Accesorios",
};

/** Caja: saldo del alquiler + extras de la devolución + devolución de la garantía, en un solo paso. */
export function RentalClose({ id, onDone }: { id: number; onDone?: () => void }) {
  const { t } = usePreferences();
  const load = useCallback(() => rentalCloseView(id), [id]);
  const view = useResource(load);
  const [method, setMethod] = useState<"qr" | "efectivo">("efectivo");
  const [mode, setMode] = useState<"descontar" | "cobrar">("descontar");
  const [amounts, setAmounts] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState("");
  const [result, setResult] = useState<RentalCloseResult>();
  const key = useRef(crypto.randomUUID());

  if (view.failed) return <section className="panel-card stack"><h2>{t("Cierre del alquiler")}</h2>
    <p className="error" role="alert">{view.error instanceof AuthApiError ? view.error.message : t("No se pudo leer el alquiler.")}</p>
    <button type="button" className="button secondary" onClick={view.retry}>{t("Reintentar")}</button></section>;
  if (!view.value) return <p role="status">{t("Cargando…")}</p>;
  const data = view.value;
  if (!data.rental_id) return null;

  const returned = !!data.return_registered;
  const charges = data.charges ?? [];
  const extras = charges.reduce((sum, item) => sum + Number(item.undetermined ? amounts[item.id] || 0 : item.remaining), 0);
  const credit = Number(data.credit_amount ?? 0);
  // Lo que cubre el crédito empresarial no se cobra en caja: queda como cuenta por cobrar al cerrar.
  const outstanding = Math.max(0, Number(data.rental_outstanding ?? 0) - credit);
  const invoice = result?.invoice ?? data.invoice;
  const guarantee = Number(data.guarantee_available ?? 0);
  const fromGuarantee = mode === "descontar" ? Math.min(extras, guarantee) : 0;
  const toCharge = outstanding + extras - fromGuarantee;
  const toReturn = guarantee - fromGuarantee;
  const missing = charges.some((item) => item.undetermined && !/^[0-9]{1,15}([.][0-9]{1,2})?$/.test(amounts[item.id] ?? ""));
  const nothingToDo = !returned && outstanding <= 0;

  async function submit() {
    setBusy(true); setFailure("");
    try {
      const done = await closeRental(id, { clave: key.current, metodo: method, modo: mode,
        cargos: Object.fromEntries(charges.filter((item) => item.undetermined).map((item) => [item.id, amounts[item.id] ?? "0"])) });
      setResult(done);
      onDone?.();
    } catch (error) {
      setFailure(error instanceof AuthApiError ? error.message : t("No se pudo completar el cobro. Intenta de nuevo."));
      key.current = crypto.randomUUID();
      view.retry();
    } finally { setBusy(false); }
  }

  return <section className="panel-card stack">
    <h2 style={{ display: "flex", gap: ".5rem", alignItems: "center" }}><Icon name={returned ? "undo" : "wallet"} size={24} />
      {t(returned ? "Cierre del alquiler (devolución)" : "Saldo del alquiler")}</h2>
    {data.settled || result?.closed ? <>
      <p className="ok-badge" role="status"><Icon name="checkCircle" /> OK · {t("Alquiler cerrado")}</p>
      {result?.message && <p>{t(result.message)}</p>}
      {result?.returned != null && <p>{t("Garantía devuelta")} · {formatMoney(result.returned)}</p>}
      {result?.deducted != null && Number(result.deducted) > 0 && <p>{t("Descontado de la garantía")} · {formatMoney(result.deducted)}</p>}
      {invoice ? <p className="ok-badge"><Icon name="receipt" /> {t("Factura emitida")} #{invoice.invoice_id} · {formatMoney(invoice.total)}</p>
        : credit > 0 ? <p>{t("Saldo a crédito de la empresa")} · {formatMoney(credit)} · {t("Se cobra desde Cuentas por cobrar y se incluye en la factura consolidada de la empresa.")}</p>
        : null}
    </> : <>
      <dl className="summary-list">
        <div><dt>{t("Precio del alquiler")}</dt><dd>{formatMoney(data.price ?? 0)}</dd></div>
        <div><dt>{t("Ya pagado")}</dt><dd>{formatMoney(data.rental_paid ?? 0)}</dd></div>
        <div><dt>{t("Saldo del alquiler")}</dt><dd>{formatMoney(outstanding)}</dd></div>
        {credit > 0 && <div><dt>{t("A crédito de la empresa")}</dt><dd>{formatMoney(credit)}</dd></div>}
      </dl>
      {returned && <>
        <h3>{t("Extras de la devolución")}</h3>
        {charges.length ? <ul className="records">{charges.map((item) => <li key={item.id}>
          <span>{t(concepts[item.concept] ?? item.concept)}</span>
          {item.undetermined ? <label>{t("Monto (0 si no corresponde)")}
            <input inputMode="decimal" required value={amounts[item.id] ?? ""} disabled={busy}
              onChange={(event) => setAmounts({ ...amounts, [item.id]: event.target.value.trim() })} /></label>
            : <strong>{formatMoney(item.remaining)}</strong>}
        </li>)}</ul> : <p>{t("Sin extras: no hubo daños ni costos adicionales.")}</p>}
        {extras > 0 && <div className="segmented" role="group" aria-label={t("Extras")}>
          {(["descontar", "cobrar"] as const).map((value) => <button key={value} type="button" disabled={busy}
            aria-pressed={mode === value} onClick={() => setMode(value)}>
            <Icon name={value === "descontar" ? "shield" : "cash"} size={18} />
            {t(value === "descontar" ? "Descontar de la garantía" : "Cobrar aparte")}</button>)}
        </div>}
        <p>{t("Garantía en custodia")} · {formatMoney(guarantee)}</p>
      </>}
      {!returned && <p className="notice">{t("Cuando el vehículo vuelva, aquí verás los extras (daños, combustible…) y devolverás la garantía.")}</p>}
      {!nothingToDo && <>
        <p style={{ fontSize: "1.2rem" }}>{t("A cobrar ahora")} · <strong>{formatMoney(Math.max(0, toCharge))}</strong>
          {returned && <> · {t("Garantía a devolver")} · <strong>{formatMoney(Math.max(0, toReturn))}</strong></>}</p>
        {toCharge > 0 && <>
          <div className="segmented" role="group" aria-label={t("Método")}>
            {(["efectivo", "qr"] as const).map((value) => <button key={value} type="button" disabled={busy}
              aria-pressed={method === value} onClick={() => setMethod(value)}>
              <Icon name={value === "qr" ? "qr" : "cash"} size={18} /> {t(value === "qr" ? "QR" : "Efectivo")}</button>)}
          </div>
          {method === "qr" && <TestQrCode text={`AUTORUTA|cierre|${id}|${toCharge}`} label={t("Código QR de prueba")} />}
        </>}
        <button type="button" className="button" disabled={busy || (returned && missing)} onClick={() => void submit()}>
          <Icon name={busy ? "refresh" : "check"} size={18} />{busy ? t("Procesando…") : t(returned ? (toCharge > 0 ? "Cobrar y devolver garantía" : "Devolver garantía y cerrar") : "Cobrar saldo")}
        </button>
        {returned && missing && <small className="notice">{t("Escribe el monto de cada extra (0 si no corresponde).")}</small>}
      </>}
      {!returned && nothingToDo && <p>{t("Saldo pagado.")}</p>}
      {result && !result.closed && <p className="ok-badge" role="status"><Icon name="checkCircle" /> OK · {t(result.message)}</p>}
      {failure && <p className="error" role="alert">{failure}</p>}
    </>}
  </section>;
}
