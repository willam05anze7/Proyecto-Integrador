"use client";

import { useCallback, useState } from "react";
import { business, BusinessError } from "../../app/services/business.service";
import { usePreferences } from "./preferences";
import { ResourceState } from "../ui/resource-state";
import { useResource } from "../ui/use-resource";

const noticeLabels: Record<string, string> = {
  incident_reported: "Incidente registrado", incident_updated: "Incidente actualizado",
  oil_due: "Cambio de aceite vencido", oil_soon: "Cambio de aceite próximo",
  inspection_expired: "Revisión técnica vencida", inspection_soon: "Revisión técnica próxima",
  insurance_expired: "Seguro obligatorio vencido", insurance_soon: "Seguro obligatorio próximo",
  reservation_created: "Nueva reserva", reservation_confirmed: "Reserva confirmada", reservation_cancelled: "Reserva cancelada",
  pickup_reminder: "Recordatorio de entrega", return_reminder: "Recordatorio de devolución",
  reservation_update: "Reserva actualizada", return_late: "Devolución atrasada",
  workshop_affected: "Reserva afectada por taller", urgent_maintenance: "Mantenimiento urgente",
  stock_low: "Stock bajo", receivable_overdue: "Cuenta en mora",
  deposit_pending: "Garantía pendiente", refund_pending: "Reembolso pendiente",
};

const reservationKinds = new Set(["reservation_created", "reservation_confirmed", "reservation_cancelled",
  "pickup_reminder", "return_reminder", "reservation_update"]);

function Inbox({ refreshCount }: { refreshCount: () => void }) {
  const { t, language } = usePreferences();
  const [offset, setOffset] = useState(0);
  const [unread, setUnread] = useState(false);
  const [saving, setSaving] = useState(false);
  const [failure, setFailure] = useState(false);
  const load = useCallback(async () => ({ offset, unread, rows: await business.notices(offset, unread) }), [offset, unread]);
  const resource = useResource(load);
  const rows = resource.value?.offset === offset && resource.value.unread === unread ? resource.value.rows : undefined;

  async function mark(id?: string) {
    if (saving) return;
    setSaving(true);
    setFailure(false);
    try {
      if (id) await business.read(id);
      else await business.readAll();
      setOffset(0);
      resource.retry();
      refreshCount();
    } catch (error) {
      setFailure(error instanceof BusinessError || error instanceof Error);
    } finally {
      setSaving(false);
    }
  }

  return <section className="panel-card stack">
    <label><input type="checkbox" checked={unread} onChange={(event) => {
      setUnread(event.target.checked); setOffset(0);
    }} /> {t("Solo no leídas")}</label>
    {failure && <p className="notice error" role="alert">{t("No se pudo actualizar la lectura.")}</p>}
    {!rows || resource.failed ? <ResourceState {...resource} /> : <>
      {rows.length ? <ul className="records">{rows.map((item) => <li key={item.id}>
        <div><strong>{t(noticeLabels[item.kind] ?? "Aviso del sistema")}</strong>{" "}
          {reservationKinds.has(item.kind) && <span>· {t("Reserva")} #{item.source_id}{" "}</span>}
          <time>{new Date(item.created_at).toLocaleString(language, { timeZone: "America/La_Paz" })}</time></div>
        {item.read_at ? <small>{t("Leída")}</small> :
          <button className="button secondary" disabled={saving} onClick={() => void mark(item.id)}>{t("Marcar como leída")}</button>}
      </li>)}</ul> : <p>{t("No hay registros.")}</p>}
      <div className="field-grid">
        <button className="button secondary" disabled={!offset} onClick={() => setOffset(offset - 25)}>{t("Anterior")}</button>
        <button className="button secondary" disabled={rows.length < 25} onClick={() => setOffset(offset + 25)}>{t("Siguiente")}</button>
        <button className="button secondary" disabled={saving} onClick={() => void mark()}>{t("Marcar todas como leídas")}</button>
      </div>
    </>}
  </section>;
}

export function NotificationBell() {
  const { t } = usePreferences();
  const [open, setOpen] = useState(false);
  const counter = useResource(business.unread);
  return <details onToggle={(event) => {
    const visible = event.currentTarget.open;
    setOpen(visible);
    if (visible) counter.retry();
  }}>
    <summary className="button secondary">{t("Notificaciones")}
      {counter.failed ? " · —" : counter.value ? ` · ${counter.value.count}` : ""}
    </summary>
    {open && <Inbox refreshCount={counter.retry} />}
  </details>;
}
