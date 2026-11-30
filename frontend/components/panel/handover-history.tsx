"use client";

import { getHandoverHistory } from "../../app/services/handover.service";
import { formatDateTime, readLocalDateTime } from "../../lib/format";
import { usePreferences } from "../layout/preferences";
import { EvidenceFiles } from "../ui/evidence-files";

export function HandoverHistory({ kind }: { kind: "handover" | "returns" }) {
  const { t } = usePreferences();
  const history = getHandoverHistory();
  const records = kind === "handover" ? history.rentals.map((item) => ({
    id: item.id_alquiler, date: item.fecha_alquiler, key: `handover-evidence-${item.id_alquiler}`,
  })) : history.returns.map((item) => ({
    id: item.id_devolucion, date: item.fecha_devolucion, key: `return-evidence-${item.id_devolucion}`,
  }));

  return <section className="panel-card stack">
    <h2>{t("Operaciones registradas")}</h2>
    {records.length ? <ul className="records">{records.map((item) => <li key={item.id}>
      <span>#{item.id} · {formatDateTime(readLocalDateTime(item.date))}</span><EvidenceFiles draftKey={item.key} />
    </li>)}</ul> : <p>{t("No hay registros.")}</p>}
  </section>;
}
