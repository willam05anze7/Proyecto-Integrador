"use client";

import { getLateReturns } from "../../app/services/handover.service";
import { formatDateTime, readLocalDateTime } from "../../lib/format";
import { usePreferences } from "../layout/preferences";
import { ResourceState } from "../ui/resource-state";
import { useResource } from "../ui/use-resource";

export function LateReturns() {
  const { t } = usePreferences();
  const resource = useResource(getLateReturns);
  if (!resource.value || resource.failed) return <ResourceState {...resource} />;
  return <section className="panel-card">
    {resource.value.length ? <ul className="records">{resource.value.map((item) => <li key={item.id}>
      <div><strong>{item.plate} · {t("Alquiler")} #{item.id}</strong>
        <p>{t("Devolución prevista")} · {formatDateTime(readLocalDateTime(item.overdueSince))}</p>
        {item.next && <p className="error">{t("Siguiente reserva afectada")} · {formatDateTime(readLocalDateTime(item.next))}</p>}
      </div>
    </li>)}</ul> : <p>{t("No hay devoluciones atrasadas.")}</p>}
  </section>;
}
