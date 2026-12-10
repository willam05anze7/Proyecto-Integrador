"use client";

import { useCallback, useRef, useState, type FormEvent } from "react";
import { AuthApiError } from "../../app/services/auth.service";
import { remoteOperations as api, failedRequirements, type Candidate, type Charge, type Contract,
  type DeliveryPreparation, type RentalDetail, type Requirement, type ReturnInspection,
  type ReturnPreparation } from "../../app/services/remote-operations.service";
import { formatDateTime } from "../../lib/format";
import { usePreferences } from "../layout/preferences";
import { ResourceState } from "../ui/resource-state";
import { useResource } from "../ui/use-resource";
import { SignaturePad, type SignatureHandle } from "./signature-pad";

type Operation = "handover" | "returns";
const pageSize = 25;
type Media = { id: string; blob: Blob };
type Draft = {
  photos: Media[];
  physical: string;
  observations: string | null;
  revision: string;
  mileage: number;
} & ({ phase: "delivery"; preparation: DeliveryPreparation; accessories: { id: number; condition: string }[] } |
     { phase: "return"; preparation: ReturnPreparation; inspection: ReturnInspection; rental: RentalDetail });

const read = (data: FormData, key: string) => String(data.get(key) ?? "").trim();
const date = (value: string) => formatDateTime(new Date(value));
const unavailable = (reason: unknown) => reason instanceof AuthApiError && reason.status === 503;
const unavailableLabel = "No se pudo verificar la operación.";

/** Motivos de rechazo de entrega/devolución explicados en lenguaje simple. */
const conflictMessages: Record<string, string> = {
  kilometraje_inferior: "El kilometraje es menor al registrado del vehículo. Escribe lo que marca el tablero (igual o mayor al último registro).",
  kilometraje_inferior_a_entrega: "El kilometraje de devolución no puede ser menor al de la entrega.",
  kilometraje_inferior_al_historial: "El kilometraje es menor al último registrado del vehículo.",
  accesorios_no_coinciden: "Los accesorios no coinciden con los del vehículo. Pulsa Volver a preparar.",
  acta_modificada: "El acta cambió. Pulsa Volver a preparar.",
  contrato_modificado: "El contrato cambió. Pulsa Volver a preparar.",
  revision_modificada: "La reserva cambió mientras se preparaba. Pulsa Volver a preparar.",
  evidencia_invalida: "Una foto o la firma no es válida. Vuelve a subir las fotos y firmar.",
  evidencias_incompletas: "Faltan fotos o la firma. Vuelve a preparar y firma de nuevo.",
  firma_no_verificada: "La firma no se pudo verificar. Dibuja la firma de nuevo.",
  limpieza_no_registrada: "Elige el estado de limpieza.",
  requisitos_incumplidos: "Hay requisitos sin cumplir (revisa la lista de verificación).",
  alquiler_no_activo: "El alquiler ya no está activo.",
  vehiculo_distinto: "El vehículo no corresponde a la reserva.",
  vehiculo_no_liberable: "El vehículo no se puede liberar todavía.",
};

function conflictMessage(reason: unknown) {
  if (!(reason instanceof AuthApiError)) return undefined;
  const payload = reason.payload as { detail?: { code?: unknown } } | undefined;
  const code = payload?.detail?.code;
  return typeof code === "string" ? conflictMessages[code] : undefined;
}
const requirementsLabels: Record<string, string> = {
  reserva_confirmada: "Reserva confirmada", documentos: "Documentos vigentes", adelanto: "Adelanto pagado",
  garantia: "Garantía pagada", fotografias: "Fotos", firma: "Firma digital", acta: "Acta",
  vehiculo_no_liberable: "Vehículo no disponible",
};

function Checks({ values }: { values: Requirement[] }) {
  const { t } = usePreferences();
  const states = { verificado: "Verificado", incumplido: "Incumplido", no_verificable: "No verificable" };
  return <ul className="detail-list">{values.map(({ code, status }) =>
    <li key={code}>{t(requirementsLabels[code] ?? code.replaceAll("_", " "))} · {t(states[status])}</li>)}</ul>;
}

function Terms({ contract }: { contract: Contract }) {
  const { t } = usePreferences();
  return <section className="stack">
    <p>{t("Reserva")} #{contract.reservation_id} · {t("Vehículo")} #{contract.vehicle_id} · {t("Cliente")} #{contract.customer_id}</p>
    <p>{t("Conductores autorizados")}: {contract.driver_ids.join(", ")}</p>
    <p>{date(contract.starts_at)} → {date(contract.ends_at)} · {t("Sucursales")}: #{contract.pickup_branch_id} → #{contract.return_branch_id}</p>
    <p>{t("Total del alquiler")}: {contract.confirmed_price} {contract.currency} · {t("Garantía")}: {contract.deposit_required} {contract.currency}</p>
    <p>{t("Kilometraje")}: {contract.mileage_plan === "unlimited" ? t("Libre") : `${contract.daily_km ?? "—"} km / ${t("Día")}`}</p>
    {contract.extras.length > 0 && <ul className="detail-list">{contract.extras.map((extra, index) =>
      <li key={`${extra.code}-${index}`}>{extra.code} · {extra.quantity} · {extra.amount} {contract.currency}</li>)}</ul>}
    <p>{t("Versión del contrato")}: {contract.template_version} · {contract.terms_version}</p>
    <p style={{ whiteSpace: "pre-wrap" }}>{contract.terms_text}</p>
  </section>;
}

function EvidenceLink({ id }: { id: string }) {
  const { t, error } = usePreferences();
  const [url, setUrl] = useState("");
  const [message, setMessage] = useState("");
  async function access() {
    setUrl("");
    setMessage("");
    try {
      setUrl((await api.access(id)).url);
      setMessage("");
    } catch (reason) { setMessage(unavailable(reason) ? t(unavailableLabel) : error(reason)); }
  }
  return <div>
    <button type="button" className="button secondary" onClick={() => void access()}>{t("Solicitar acceso a evidencia")}</button>
    {url && <a href={url} target="_blank" rel="noopener noreferrer">{t("Abrir evidencia temporal")}</a>}
    {message && <p role="alert">{message}</p>}
  </div>;
}

export function ChargeDetails({ lines }: { lines: Charge[] }) {
  const { t } = usePreferences();
  const states = { calculado: "Calculado", no_aplicable: "No aplicable", pendiente: "Pendiente de determinación" };
  const amounts = lines.flatMap((line) => line.status === "calculado" && line.amount !== null ? [line] : []);
  const totals = new Map<string, { units: bigint; scale: number }>();
  for (const line of amounts) {
    if (!line.amount || !/^\d+(?:\.\d+)?$/.test(line.amount)) continue;
    const [whole, fraction = ""] = line.amount.split(".");
    const previous = totals.get(line.currency) ?? { units: BigInt(0), scale: 0 };
    const scale = Math.max(previous.scale, fraction.length);
    const units = previous.units * BigInt(10) ** BigInt(scale - previous.scale)
      + BigInt(whole + fraction.padEnd(scale, "0"));
    totals.set(line.currency, { units, scale });
  }
  return <div className="stack"><ul className="detail-list">{lines.map((line) => <li key={line.concept}>
    <strong>{t(line.concept.replaceAll("_", " "))}</strong> · {t(states[line.status])}
    {line.quantity !== null && <> · {line.quantity} {line.unit}</>}
    {line.rate !== null && <> · {t("Tarifa")}: {line.rate} {line.currency}</>}
    {line.status === "calculado" && <> · {line.amount} {line.currency}</>}
    <p>{t(line.reason.replaceAll("_", " "))}</p>
  </li>)}</ul>{Array.from(totals, ([currency, { units, scale }]) => {
    const digits = units.toString().padStart(scale + 1, "0");
    return <p key={currency}>{t("Total determinado")} · {scale ? `${digits.slice(0, -scale)}.${digits.slice(-scale)}` : digits} {currency}</p>;
  })}<p>{t("Los importes determinados no constituyen un saldo liquidado.")}</p></div>;
}

async function sendEvidence(draft: Draft, media: Media, kind: "photo" | "signature") {
  const form = new FormData();
  form.set("file", media.blob, kind === "photo" ? "photo" : "signature.png");
  form.set("preparation_id", draft.preparation.id);
  form.set("evidence_id", media.id);
  form.set("phase", draft.phase);
  form.set("kind", kind);
  form.set("fingerprint", draft.phase === "delivery" ? draft.preparation.contract_sha256 : draft.preparation.act_sha256);
  await api.upload(form, media.id);
}

export function RemoteOperationForm({ kind, afterSave }: { kind: Operation; afterSave: () => void }) {
  const { t, error } = usePreferences();
  const returning = kind === "returns";
  const [selected, select] = useState(0);
  const [draft, setDraft] = useState<Draft>();
  const [message, setMessage] = useState("");
  const [failure, setFailure] = useState("");
  const [blocked, setBlocked] = useState<Requirement[]>([]);
  const [busy, setBusy] = useState(false);
  const [attempted, setAttempted] = useState(false);
  const [signatureVersion, renewSignature] = useState(0);
  const [finalCharges, setFinalCharges] = useState<Charge[]>([]);
  const signature = useRef<SignatureHandle>(null);
  const pendingRequest = useRef(false);
  const submission = useRef<{ key: string; signature: Media } | null>(null);
  const options = useOperationPage(useCallback(async (offset: number) => returning
    ? (await api.rentals(offset)).map((item) => ({ id: item.rental_id, vehicle: item.vehicle_id }))
    : (await api.candidates(offset)).map((item) => ({ id: item.reservation_id, vehicle: item.vehicle_id })), [returning]));
  const dossier = useResource(useCallback(async (): Promise<Candidate | RentalDetail | null> => {
    if (!selected) return null;
    return returning ? api.rental(selected) : api.candidate(selected);
  }, [returning, selected]));
  const rental = returning && dossier.value && "rental_id" in dossier.value && dossier.value.rental_id === selected ? dossier.value : null;
  const candidate = !returning && dossier.value && "requirements" in dossier.value && dossier.value.reservation_id === selected ? dossier.value : null;
  const original = rental?.original_inspection;
  const canPrepare = !!options.items && !options.error && !dossier.error && (returning
    ? rental?.state === "activo" && !!original && !!rental.contract
    : !!candidate && candidate.requirements.length > 0 &&
      candidate.requirements.filter(({ code }) => !["acta", "fotografias", "firma"].includes(code)).every(({ status }) => status === "verificado"));

  function reportFailure(reason: unknown) {
    const explained = conflictMessage(reason);
    setFailure(explained ? t(explained) : unavailable(reason) ? t(unavailableLabel) : error(reason));
    setBlocked(failedRequirements(reason));
  }

  async function prepare(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!canPrepare || pendingRequest.current) return;
    const data = new FormData(event.currentTarget);
    pendingRequest.current = true;
    setFailure(""); setBlocked([]); setBusy(true); setMessage(""); setFinalCharges([]);
    try {
      const photos = data.getAll("photos").filter((file): file is File => file instanceof File && file.size > 0)
        .map((blob) => ({ blob, id: crypto.randomUUID() }));
      if (!photos.length) throw new Error("missingEvidence");
      const mileage = Number(read(data, "mileage"));
      const physical = read(data, "physical");
      const observations = read(data, "observations") || null;
      if (rental && original) {
        const affected = read(data, "affected");
        const damage = read(data, "damage");
        if ((!affected && damage) || (affected && !damage)) throw new Error("Describe el elemento afectado y el daño.");
        const inspection = {
          mileage, fuel_percent: Number(read(data, "fuel")), physical_condition: physical,
          observations, cleaning: read(data, "cleaning"), photo_ids: photos.map((photo) => photo.id),
          accessories: original.accessories.map(({ id }) => {
            const present = data.has(`present-${id}`);
            return { id, present, condition: present ? read(data, `condition-${id}`) || null : null };
          }),
          damages: damage ? [{ affected_area: affected, description: damage, needs_review: data.has("review"), photo_ids: [] }] : [],
        };
        const preparation = await api.prepareReturn(rental.rental_id, rental.revision, inspection);
        setDraft({ phase: "return", preparation, inspection, rental, revision: rental.revision, photos, mileage, physical, observations });
      } else if (candidate) {
        const preparation = await api.prepareDelivery(candidate.reservation_id, candidate.revision);
        setDraft({ phase: "delivery", preparation, accessories: preparation.accessory_ids.map((id) => ({ id, condition: "" })),
          revision: candidate.revision, photos, mileage, physical, observations });
      }
    } catch (reason) { reportFailure(reason); }
    finally { pendingRequest.current = false; setBusy(false); }
  }

  async function confirm(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!draft || pendingRequest.current) return;
    const data = new FormData(event.currentTarget);
    pendingRequest.current = true;
    setBusy(true); setFailure(""); setBlocked([]);
    try {
      if (!submission.current) {
        const attached = data.get("signature-file");
        const blob = await signature.current?.capture() ?? (attached instanceof File && attached.size ? attached : undefined);
        if (!blob) throw new Error("missingEvidence");
        if (blob.type !== "image/png" || blob.size > 1024 * 1024 ||
          draft.photos.some((photo) => photo.blob.size > 5 * 1024 * 1024) ||
          draft.photos.reduce((sum, photo) => sum + photo.blob.size, blob.size) > 25 * 1024 * 1024) {
          throw new Error("Revisa el formato y el tamaño de las evidencias.");
        }
        submission.current = { key: crypto.randomUUID(), signature: { blob, id: crypto.randomUUID() } };
        setAttempted(true);
      }
      const attempt = submission.current;
      for (const photo of draft.photos) await sendEvidence(draft, photo, "photo");
      await sendEvidence(draft, attempt.signature, "signature");
      const common = { preparation_id: draft.preparation.id, expected_revision: draft.revision,
        signature_id: attempt.signature.id, idempotency_key: attempt.key };
      if (draft.phase === "delivery") {
        const receipt = await api.confirmDelivery({ ...common, reservation_id: draft.preparation.contract.reservation_id,
          contract_sha256: draft.preparation.contract_sha256,
          inspection: { vehicle_id: draft.preparation.contract.vehicle_id, mileage: draft.mileage, fuel: "lleno",
            physical_condition: draft.physical, observations: draft.observations, accessories: draft.accessories,
            photo_ids: draft.photos.map((photo) => photo.id) } });
        setMessage(`${t("Entrega registrada")} · ${t("Alquiler")} #${receipt.rental_id} · ${date(receipt.confirmed_at)}`);
      } else {
        const receipt = await api.confirmReturn(draft.rental.rental_id, { ...common, act_sha256: draft.preparation.act_sha256, inspection: draft.inspection });
        setFinalCharges(receipt.charges);
        setMessage(`${t("Devolución registrada")} #${receipt.return_id} · ${date(receipt.received_at)} · ${t(receipt.vehicle_status)} · ${t("Siguiente paso: en Caja → Cobros de la reserva se cobran los extras y se devuelve la garantía.")}`);
      }
      submission.current = null; setAttempted(false); setDraft(undefined); select(0); options.retry(); afterSave();
    } catch (reason) { reportFailure(reason); }
    finally { pendingRequest.current = false; setBusy(false); }
  }

  return <section className="panel-card stack">
    {failure && <p role="alert" className="error">{failure}</p>}
    {!failure && message && <p role="status">{message}</p>}
    {!!blocked.length && <Checks values={blocked} />}
    {!!finalCharges.length && <ChargeDetails lines={finalCharges} />}
    {!draft ? <form className="stack" onSubmit={(event) => void prepare(event)}>
      <h2>{t(returning ? "Registrar devolución" : "Registrar entrega")}</h2>
      {!options.items || options.error ? <OperationResource {...options} /> :
        <label>{t(returning ? "Alquiler" : "Reserva")}<select required disabled={busy} value={selected || ""} onChange={(event) => select(Number(event.target.value))}>
          <option value="">{t("Elegir registro")}</option>
          {options.items.map(({ id, vehicle }) => <option key={id} value={id}>#{id} · {t("Vehículo")} #{vehicle}</option>)}
        </select></label>}
      <OperationPages offset={options.offset} hasNext={options.hasNext} disabled={busy}
        onPage={(offset) => { select(0); options.setOffset(offset); }} />
      {selected > 0 && !options.error && (dossier.error || !(candidate || rental)) && <OperationResource {...dossier} />}
      {candidate && !dossier.error && <Checks values={candidate.requirements} />}
      {rental && !dossier.error && (!original || !rental.contract) && <p role="status">{t("El expediente de entrega está incompleto.")}</p>}
      {!dossier.error && rental?.contract && <Terms contract={rental.contract} />}
      {!dossier.error && original && <div className="stack"><p>{t("Kilometraje de entrega")}: {original.mileage} · {t("Combustible de entrega")}: {original.fuel_percent}% · {original.physical_condition}</p>
        {original.evidence_ids.map((id) => <EvidenceLink key={id} id={id} />)}</div>}
      <fieldset key={selected} disabled={!canPrepare || busy} className="field-grid">
        <label>{t("Kilometraje")}<input name="mileage" type="number" min={original?.mileage ?? 0} required /></label>
        {returning ? <label>{t("Combustible (%)")}<input name="fuel" type="number" min="0" max="100" required /></label> :
          <label>{t("Combustible")}<select name="fuel" required><option value="lleno">{t("Tanque lleno")}</option></select></label>}
        <label>{t("Estado físico")}<input name="physical" maxLength={2000} required /></label>
        <label>{t("Observaciones")}<textarea name="observations" maxLength={2000} /></label>
        {original?.accessories.map(({ id, condition }) => <div className="stack" key={id}>
          <label className="check"><input type="checkbox" name={`present-${id}`} defaultChecked />{t("Accesorio")} #{id} · {condition}</label>
          <label>{t("Estado físico")}<input name={`condition-${id}`} defaultValue={condition} /></label>
        </div>)}
        {returning && <>
          <label>{t("Limpieza")}<select name="cleaning" required><option value="">{t("Elegir registro")}</option><option value="no_requiere">{t("Limpio")}</option><option value="ordinaria">{t("Limpieza ordinaria")}</option><option value="especial">{t("Limpieza especial")}</option></select></label>
          <label>{t("Elemento afectado")}<input name="affected" maxLength={150} /></label>
          <label>{t("Daño observado")}<textarea name="damage" maxLength={2000} /></label>
          <label className="check"><input name="review" type="checkbox" />{t("Requiere revisión")}</label>
        </>}
        <label>{t("Fotos")}<input name="photos" type="file" accept="image/jpeg,image/png,image/webp" multiple required /></label>
      </fieldset>
      <button className="button" disabled={!canPrepare || busy}>{t(returning ? "Preparar acta de devolución" : "Preparar contrato")}</button>
    </form> : <form className="stack" onSubmit={(event) => void confirm(event)}>
      <h2>{t(draft.phase === "delivery" ? "Contrato preliminar" : "Acta preliminar")}</h2>
      {draft.phase === "delivery" ? <><Terms contract={draft.preparation.contract} />
        {draft.accessories.map((item) => <label key={item.id}>{t("Accesorio")} #{item.id}
          <input required maxLength={300} disabled={attempted || busy} value={item.condition} onChange={(event) => {
            const condition = event.target.value;
            setDraft({ ...draft, accessories: draft.accessories.map((row) => row.id === item.id ? { ...row, condition } : row) });
            renewSignature((current) => current + 1);
          }} /></label>)}</> :
        <><p>{t("Kilómetros recorridos")}: {draft.preparation.facts.driven_km} · {t("Combustible faltante")}: {draft.preparation.facts.missing_fuel_points}%</p>
          <p>{t("Accesorios faltantes")}: {draft.preparation.facts.missing_accessory_ids.join(", ") || "—"}</p>
          <p>{t("Accesorios con cambios")}: {draft.preparation.facts.changed_accessory_ids.join(", ") || "—"}</p>
          <p>{t("Limpieza")}: {t(draft.inspection.cleaning)} · {t("Combustible (%)")}: {draft.inspection.fuel_percent}</p>
          {draft.inspection.damages.map((damage) => <p key={damage.affected_area}>{damage.affected_area}: {damage.description}</p>)}
          <Checks values={draft.preparation.requirements} />
          <ChargeDetails lines={draft.preparation.estimated_charges} /></>}
      <p>{t("Kilometraje")}: {draft.mileage} · {draft.physical} · {draft.observations} · {t("Fotos")}: {draft.photos.length}</p>
      {!attempted && <div key={signatureVersion} className="stack"><SignaturePad ref={signature} accept="image/png" />
        <p>{t("La firma requiere verificación del titular antes de confirmar.")}</p><label className="check"><input type="checkbox" required />
        {t("El cliente acepta el contenido mostrado")}</label></div>}
      <button className="button" disabled={busy}>{t(attempted ? "Reintentar" : "Confirmar operación")}</button>
      <button type="button" className="button secondary" disabled={busy} onClick={() => {
        submission.current = null; setAttempted(false); setFailure(""); setBlocked([]); setDraft(undefined);
      }}>{t("Volver a preparar")}</button>
    </form>}
  </section>;
}

function OperationResource({ error, failed, retry }: { error?: unknown; failed: boolean; retry: () => void }) {
  const { t } = usePreferences();
  if (unavailable(error)) return <div role="alert" className="notice error">
    <p>{t(unavailableLabel)}</p><button type="button" className="button secondary" onClick={retry}>{t("Reintentar")}</button>
  </div>;
  return <ResourceState failed={failed} retry={retry} />;
}

function useOperationPage<Value>(load: (offset: number) => Promise<Value[]>) {
  const [offset, setOffset] = useState(0);
  const resource = useResource(useCallback(async () => ({ offset, entries: await load(offset) }), [load, offset]));
  const entries = resource.value?.offset === offset ? resource.value.entries : undefined;
  return { ...resource, offset, setOffset, items: entries?.slice(0, pageSize), hasNext: (entries?.length ?? 0) > pageSize };
}

function OperationPages({ offset, hasNext, disabled, onPage }: {
  offset: number; hasNext: boolean; disabled?: boolean; onPage: (offset: number) => void;
}) {
  const { t } = usePreferences();
  return <>
    {offset > 0 && <button type="button" disabled={disabled} onClick={() => onPage(offset - pageSize)}>{t("Anterior")}</button>}
    {hasNext && <button type="button" disabled={disabled} onClick={() => onPage(offset + pageSize)}>{t("Siguiente")}</button>}
  </>;
}

export function RemoteHistory({ returning }: { returning: boolean }) {
  const { t } = usePreferences();
  const [offset, setOffset] = useState(0);
  const load = useCallback(() => api.history(returning, offset), [returning, offset]);
  const resource = useResource(load);
  if (!resource.value || resource.error) return <OperationResource {...resource} />;
  const entries = resource.value;
  return <section className="panel-card stack"><h2>{t("Historial")}</h2>
    {!entries.length && <p>{t("No hay registros.")}</p>}
    {entries.slice(0, 10).map((entry) => <details key={entry.id} className="inline-details">
      <summary>#{entry.id} · {t("Alquiler")} #{entry.rental_id} · {date(entry.occurred_at)}</summary>
      {entry.contract ? <Terms contract={entry.contract} /> : <p>{t("Contrato no disponible en el expediente")}</p>}
      {entry.evidence_ids.length ? entry.evidence_ids.map((id) => <EvidenceLink key={id} id={id} />) : <p>{t("Sin evidencias vinculadas")}</p>}
      {!!entry.charges.length && <ChargeDetails lines={entry.charges} />}
    </details>)}
    {offset > 0 && <button type="button" onClick={() => setOffset(offset - 10)}>{t("Anterior")}</button>}
    {entries.length > 10 && <button type="button" onClick={() => setOffset(offset + 10)}>{t("Siguiente")}</button>}
  </section>;
}

export function RemoteLate() {
  const { t } = usePreferences();
  const resource = useOperationPage(api.late);
  return <section className="panel-card">
    {!resource.items || resource.error ? <OperationResource {...resource} /> :
      resource.items.length ? <ul className="records">{resource.items.map((item) =>
    <li key={item.rental_id}>#{item.rental_id} · {t("Vehículo")} #{item.vehicle_id} · {date(item.due_at)}
      <p>{t("Minutos de atraso")}: {Math.floor(Number(item.late_seconds) / 60)}</p>
      <p>{t(item.next_reservation_impact === "afectada" ? "Siguiente reserva afectada" :
        item.next_reservation_impact === "sin_impacto" ? "Sin impacto" : "No verificable")}
        {item.next_pickup_at && <> · #{item.next_reservation_id} · {date(item.next_pickup_at)}</>}</p>
    </li>)}</ul> : <p>{t("No hay devoluciones atrasadas.")}</p>}
    <OperationPages offset={resource.offset} hasNext={resource.hasNext} onPage={resource.setOffset} />
  </section>;
}

export function RemoteCleaning({ canComplete }: { canComplete: boolean }) {
  const { t, error } = usePreferences();
  const resource = useOperationPage(api.cleaning);
  const keys = useRef(new Map<string, string>());
  const [message, setMessage] = useState("");
  const [failure, setFailure] = useState("");
  const [busy, setBusy] = useState(false);
  async function complete(id: string) {
    const key = keys.current.get(id) ?? crypto.randomUUID();
    if (busy) return;
    keys.current.set(id, key); setBusy(true); setFailure(""); setMessage("");
    try {
      const result = await api.completeCleaning(id, key);
      keys.current.delete(id);
      setMessage(`${t("Limpieza completada")} · ${t(result.released ? "Vehículo disponible" : "Vehículo aún bloqueado")} · ${t(result.vehicle_status)}`);
      resource.retry();
    } catch (reason) { setFailure(unavailable(reason) ? t(unavailableLabel) : error(reason)); }
    finally { setBusy(false); }
  }
  return <section className="panel-card stack">
    {message && <p role="status">{message}</p>}
    {failure && <p role="alert">{failure}</p>}
    {!resource.items || resource.error ? <OperationResource {...resource} /> :
      resource.items.length ? <ul className="records">{resource.items.map((task) => <li key={task.id}>
        <p>{t("Vehículo")} #{task.vehicle_id} · {t("Limpieza pendiente")} · {task.next_pickup_at ? date(task.next_pickup_at) : t("No verificable")}</p>
        {canComplete && <button className="button" disabled={busy} onClick={() => void complete(task.id)}>{t("Marcar como limpio")}</button>}
      </li>)}</ul> : <p>{t("No hay registros.")}</p>}
    <OperationPages offset={resource.offset} hasNext={resource.hasNext} disabled={busy} onPage={resource.setOffset} />
  </section>;
}
