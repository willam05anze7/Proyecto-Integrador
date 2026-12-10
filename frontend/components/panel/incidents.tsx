"use client";

import { useState } from "react";
import { getVehicles, USE_MOCKS } from "../../app/services/catalog.service";
import { getIncidents } from "../../app/services/rental.service";
import { canAccess, puedeGestionar, type Role } from "../../lib/permissions";
import { formatDateTime } from "../../lib/format";
import { usePreferences } from "../layout/preferences";
import { IncidentForm } from "../reservation/incident-form";
import { EvidenceFiles } from "../ui/evidence-files";
import { ResourceState } from "../ui/resource-state";
import { useResource } from "../ui/use-resource";
import { RemoteIncidents } from "./remote-workshop";

export function Incidents({ role, context }: { role: Role; context: "incidents" | "workshop" }) {
  return USE_MOCKS ? <DemoIncidents role={role} context={context} /> : <RemoteIncidents role={role} readOnly={context === "workshop"} />;
}

function DemoIncidents({ role, context }: { role: Role; context: "incidents" | "workshop" }) {
  const { t } = usePreferences();
  const records = useResource(getIncidents);
  const vehicles = useResource(getVehicles);
  const [vehicleId, chooseVehicle] = useState("");
  const reporting = context === "incidents" && puedeGestionar(role, "incidents");
  const visibility = canAccess(role, "incidents") || canAccess(role, "workshop");
  return <div className="stack">
    {reporting && <section className="panel-card stack">
      <h2>{t("Reportar incidente")}</h2>
      {!vehicles.value || vehicles.failed ? <ResourceState {...vehicles} /> :
        <label>{t("Vehículo")}<select value={vehicleId} onChange={(event) => chooseVehicle(event.target.value)}>
          <option value="">{t("Elige un vehículo")}</option>
          {vehicles.value.map((vehicle) => <option key={vehicle.placa} value={vehicle.id_vehiculo}>{vehicle.placa}</option>)}
        </select></label>}
      {vehicleId && <IncidentForm key={vehicleId} vehicleId={Number(vehicleId)} onSaved={records.retry} />}
    </section>}
    {visibility && <section className="panel-card stack">
      <h2>{t("Avisos de incidentes")}</h2>
      {!records.value || records.failed ? <ResourceState {...records} /> : records.value.length ? <ul className="records">
        {records.value.map((incident) => <li key={incident.id_incidente}>
          <div><strong>{incident.placa} · {t(incident.tipo)}</strong><p>{incident.descripcion ?? ""} · {incident.ubicacion ?? ""}</p><EvidenceFiles draftKey={`incident-${incident.id_incidente}`} /></div>
          <time dateTime={incident.fecha_hora}>{formatDateTime(new Date(incident.fecha_hora))}</time>
        </li>)}
      </ul> : <p>{t("No hay registros.")}</p>}
    </section>}
  </div>;
}
