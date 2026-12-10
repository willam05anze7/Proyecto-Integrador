"use client";

import { useMemo, useRef, useState } from "react";
import { AuthApiError } from "../../app/services/auth.service";
import { verifyQrPayment, type QrConcept, type QrPaymentResult } from "../../app/services/reservations.service";
import { formatMoney } from "../../lib/format";
import { usePreferences } from "../layout/preferences";
import { Icon } from "./icon";

const SIZE = 25;

/** Dibujo de un código QR DE PRUEBA (no se puede pagar con él): patrón fijo a partir del texto. */
function testPattern(text: string) {
  let seed = 2166136261;
  for (const char of text) seed = Math.imul(seed ^ char.charCodeAt(0), 16777619);
  const next = () => {
    seed ^= seed << 13; seed ^= seed >>> 17; seed ^= seed << 5;
    return (seed >>> 0) % 100 < 48;
  };
  const finder = (x: number, y: number) => [[0, 0], [SIZE - 7, 0], [0, SIZE - 7]].some(([fx, fy]) =>
    x >= fx - 1 && x <= fx + 7 && y >= fy - 1 && y <= fy + 7);
  const cells: [number, number][] = [];
  for (let y = 0; y < SIZE; y += 1) {
    for (let x = 0; x < SIZE; x += 1) if (!finder(x, y) && next()) cells.push([x, y]);
  }
  return cells;
}

function Finder({ x, y }: { x: number; y: number }) {
  return <g>
    <rect x={x} y={y} width={7} height={7} fill="#111" />
    <rect x={x + 1} y={y + 1} width={5} height={5} fill="#fff" />
    <rect x={x + 2} y={y + 2} width={3} height={3} fill="#111" />
  </g>;
}

export function TestQrCode({ text, label }: { text: string; label: string }) {
  const cells = useMemo(() => testPattern(text), [text]);
  return <svg className="qr-frame" viewBox={`-2 -2 ${SIZE + 4} ${SIZE + 4}`} width={190} height={190} role="img" aria-label={label}
    style={{ shapeRendering: "crispEdges" }}>
    <rect x={-2} y={-2} width={SIZE + 4} height={SIZE + 4} fill="#fff" />
    {cells.map(([x, y]) => <rect key={`${x}-${y}`} x={x} y={y} width={1} height={1} fill="#111" />)}
    <Finder x={0} y={0} /><Finder x={SIZE - 7} y={0} /><Finder x={0} y={SIZE - 7} />
  </svg>;
}

type Props = {
  reservation: number;
  concept: QrConcept;
  amount: string | number | null | undefined;
  title?: string;
  disabled?: string | null;
  /** Solo cajero: permite elegir efectivo en lugar del QR. */
  allowCash?: boolean;
  onVerified?: (result: QrPaymentResult) => void;
};

/** Bloque "QR de prueba + Verificar". Los errores se muestran como aviso y el bloque sigue utilizable. */
export function QrPayment({ reservation, concept, amount, title, disabled, allowCash, onVerified }: Props) {
  const { t } = usePreferences();
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<QrPaymentResult | null>(null);
  const [failure, setFailure] = useState("");
  const [method, setMethod] = useState<"qr" | "efectivo">("qr");
  const key = useRef<string>(crypto.randomUUID());
  const label = concept === "adelanto" ? t("Adelanto") : t("Garantía");

  async function verify() {
    setBusy(true);
    setFailure("");
    try {
      const done = await verifyQrPayment(reservation, concept, key.current, method);
      setResult(done);
      onVerified?.(done);
    } catch (error) {
      setFailure(error instanceof AuthApiError ? error.message : t("No se pudo verificar el pago. Intenta de nuevo."));
      // Una clave nueva para el siguiente intento: el backend ya evita cobros duplicados.
      key.current = crypto.randomUUID();
    } finally {
      setBusy(false);
    }
  }

  return <section className="panel-card stack" aria-label={title ?? label} style={{ alignItems: "center", textAlign: "center" }}>
    <h2 style={{ display: "flex", gap: ".5rem", alignItems: "center" }}>
      <Icon name={concept === "adelanto" ? "calendarCheck" : "shield"} size={24} /> {title ?? label}</h2>
    {result ? <>
      <p className="ok-badge" role="status"><Icon name="checkCircle" /> OK</p>
      <p>{t(result.message)}</p>
      {result.amount && <p>{formatMoney(result.amount)}</p>}
      {result.method && <small className="notice">{t(result.method === "efectivo" ? "Efectivo" : "QR")}</small>}
      {result.receipt_number && <small className="notice">{t("Comprobante")} · {result.receipt_number}</small>}
    </> : <>
      {amount != null && amount !== "" && <p className="amount-big">{formatMoney(amount)}</p>}
      {disabled ? <p className="notice">{t(disabled)}</p> : <>
        {allowCash && <div className="segmented" role="group" aria-label={t("Método")}>
          {(["qr", "efectivo"] as const).map((value) => <button key={value} type="button" disabled={busy}
            aria-pressed={method === value} onClick={() => setMethod(value)}>
            <Icon name={value === "qr" ? "qr" : "cash"} size={18} /> {t(value === "qr" ? "QR" : "Efectivo")}</button>)}
        </div>}
        {method === "qr" ? <>
          <TestQrCode text={`AUTORUTA|${concept}|${reservation}|${amount ?? ""}`} label={`${t("Código QR de prueba")} · ${label}`} />
          <small className="notice">{t("Código QR de prueba: no realiza cobros reales.")}</small>
        </> : <p>{t("Recibe el monto exacto en efectivo y luego pulsa Verificar.")}</p>}
        <button type="button" className="button" disabled={busy} onClick={() => void verify()}>
          <Icon name={busy ? "refresh" : "check"} size={18} />{busy ? t("Verificando…") : t("Verificar")}
        </button>
      </>}
      {failure && <p className="error" role="alert">{failure}</p>}
    </>}
  </section>;
}
