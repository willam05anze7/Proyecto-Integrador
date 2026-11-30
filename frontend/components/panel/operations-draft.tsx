"use client";

import { useCallback, useEffect, useRef, useState, type FormEvent } from "react";
import { completeHandover, getHandoverOptions } from "../../app/services/handover.service";
import { useResource } from "../ui/use-resource";
import { getDraft, saveDraft } from "../../app/services/drafts.service";
import { formatMoney } from "../../lib/format";
import type { calculateReturnCharges } from "../../lib/return-charges";
import { usePreferences } from "../layout/preferences";
import { SignaturePad, type SignatureHandle } from "./signature-pad";

type Work = "handover" | "returns";
const labels = {
  handover: { title: "Registrar entrega", checks: ["Documentos vigentes", "Garantía pagada", "Adelanto pagado", "Reserva confirmada"] },
  returns: { title: "Registrar devolución", checks: ["Limpieza revisada", "Estado comparado con la entrega"] },
} as const;

export function OperationsDraft({ kind, userId, afterSave }: { kind: Work; userId: number; afterSave: () => void }) {
  const { t, error } = usePreferences();
  const form = useRef<HTMLFormElement>(null);
  const signature = useRef<SignatureHandle>(null);
  const attachments = useRef<[string, File][]>([]);
  const draftKey = `auto-card.${kind}.${userId}`;
  const [online, setOnline] = useState(true);
  const [message, setMessage] = useState("");
  const [failed, setFailed] = useState(false);
  const [pending, setPending] = useState(false);
  const [files, setFiles] = useState(0);
  const [charges, setCharges] = useState<ReturnType<typeof calculateReturnCharges>>();
  const [reference, setReference] = useState("");
  const [busy, setBusy] = useState(false);
  const load = useCallback(() => getHandoverOptions(kind), [kind]);
  const options = useResource(load);
  const definition = labels[kind];

  useEffect(() => {
    const refresh = () => setOnline(navigator.onLine);
    refresh();
    window.addEventListener("online", refresh);
    window.addEventListener("offline", refresh);
    return () => { window.removeEventListener("online", refresh); window.removeEventListener("offline", refresh); };
  }, []);
  useEffect(() => {
    let active = true;
    void getDraft(draftKey).then((data) => {
      if (!active) return;
      attachments.current = [];
      for (const [key, value] of data) {
        if (value instanceof File) {
          if (key === "drawing") signature.current?.restore(value);
          else attachments.current.push([key, value]);
          continue;
        }
        if (key === "reference") { setReference(value); continue; }
        const input = form.current?.elements.namedItem(key);
        if ((input instanceof HTMLInputElement && !input.value) || input instanceof HTMLSelectElement) input.value = value;
        if (input instanceof HTMLInputElement && input.type === "checkbox") input.checked = value === "on";
      }
      setFiles(attachments.current.filter(([key]) => key === "photos").length);
      setPending(data.length > 0);
    }).catch(() => { if (active) setFailed(true); });
    return () => { active = false; };
  }, [draftKey]);

  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const action = (event.nativeEvent as SubmitEvent).submitter?.getAttribute("value");
    const formData = new FormData(event.currentTarget);
    setFailed(false);
    setBusy(true);
    try {
      const entries = Array.from(formData).filter(([, value]) => typeof value === "string" || value.size > 0);
      const drawing = await signature.current?.capture();
      if (drawing) entries.push(["drawing", new File([drawing], "signature.png", { type: drawing.type })]);
      const previous = attachments.current.filter(([key]) => !entries.some(([input]) => input === key));
      if (action === "complete") {
        if (definition.checks.some((item) => !formData.has(item))) throw new Error("incompleteChecks");
        const mileage = String(formData.get("kilometraje") ?? "");
        const fuel = String(formData.get("combustible") ?? "").trim();
        if (!reference || !mileage || !fuel || Number(mileage) < 0) throw new Error("invalidHandover");
        const calculated = await completeHandover({ entries: [...entries, ...previous], userId, reference: Number(reference), mileage: Number(mileage), fuel }, kind);
        setCharges(calculated);
        await saveDraft(draftKey, []);
        setPending(false);
        setMessage(t("Registrado."));
        setReference("");
        attachments.current = [];
        setFiles(0);
        form.current?.reset();
        signature.current?.clear();
        options.retry();
        afterSave();
        return;
      }
      await saveDraft(draftKey, [...entries, ...previous]);
      const next = [...entries, ...previous].filter((entry): entry is [string, File] => entry[1] instanceof File && entry[0] !== "drawing");
      attachments.current = next;
      setFiles(next.filter(([key]) => key === "photos").length);
      setPending(true);
      setMessage("");
    } catch (reason) { setFailed(true); setMessage(error(reason)); }
    finally { setBusy(false); }
  }

  return <form ref={form} className="panel-card stack" onSubmit={(event) => void save(event)}>
    <h2>{t(definition.title)}</h2>
    {!online && <p className="notice" role="status">{t("Sin conexión")}</p>}
    {pending && <p className="status" role="status">{t("Pendiente de sincronizar")}</p>}
    {definition.checks.map((check) => <label key={check} className="check"><input name={check} type="checkbox" />{t(check)}</label>)}
    <div className="field-grid">
      <label>{t(kind === "handover" ? "Reserva" : "Alquiler")}<select name="reference" value={reference} onChange={(event) => setReference(event.target.value)} required>
        <option value="">{t("Elegir registro")}</option>
        {options.value?.map((item) => <option key={item.id} value={item.id}>#{item.id} · {item.plate}</option>)}
      </select></label>
      <label>{t("Kilometraje")}<input name="kilometraje" type="number" min="0" required /></label>
      <label>{t("Combustible (%)")}<input name="combustible" type="number" min="0" max="100" required /></label>
      <label>{t("Accesorios")}<input name="accesorios" /></label>
      {kind === "returns" && <>
        <label>{t("Limpieza")}<select name="cleanliness"><option value="clean">{t("Limpio")}</option><option value="needsCleaning">{t("Requiere limpieza")}</option></select></label>
        <label>{t("Daños (Bs.)")}<input name="damage" type="number" min="0" step="0.01" /></label>
      </>}
      <label>{t("Fotos")}<input name="photos" type="file" accept="image/*" multiple /></label>
    </div>
    {options.failed && <button type="button" className="button secondary" onClick={options.retry}>{t("Reintentar")}</button>}
    {kind === "returns" && reference && options.value?.map((item) => item.id === Number(reference) && "kilometraje_entrega" in item && "combustible_entrega" in item
      ? <p key={item.id}>{t("Kilometraje de entrega")}: {String(item.kilometraje_entrega)} · {t("Combustible de entrega")}: {String(item.combustible_entrega)}</p> : undefined)}
    {files > 0 && <p>{t("Fotos guardadas en el borrador")} · {files}</p>}
    <SignaturePad ref={signature} />
    {failed && <p role="alert" className="error">{message || t("No se pudo cargar.")}</p>}
    {charges && <dl className="breakdown">{[
      ["Retraso", charges.cargo_retraso], ["Kilometraje extra", charges.cargo_km_extra],
      ["Combustible", charges.cargo_combustible], ["Limpieza", charges.cargo_limpieza], ["Daños", charges.cargo_danos],
    ].map(([label, amount]) => <div key={label}><dt>{t(String(label))}</dt><dd>{formatMoney(Number(amount))}</dd></div>)}</dl>}
    {!failed && message && <p role="status" className="status">{message}</p>}
    <div className="button-row">
      <button className="button secondary" value="draft" formNoValidate disabled={busy}>{t("Guardar borrador")}</button>
      <button className="button" value="complete" disabled={busy || !reference}>{t(failed ? "Reintentar" : definition.title)}</button>
    </div>
  </form>;
}
