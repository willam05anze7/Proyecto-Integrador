"use client";

import { useCallback } from "react";
import { fleetRequest } from "../../app/services/vehicle.service";
import { usePreferences } from "../layout/preferences";
import { ResourceState } from "../ui/resource-state";
import { useResource } from "../ui/use-resource";

const sections = {
  mantenimientos: "Mantenimiento", incidentes: "Incidentes", alquileres: "Alquileres",
  traslados: "Traslados", seguros: "Seguros", documentos: "Documentación",
};

export function FleetHistory({ vehicleId }: { vehicleId: number }) {
  const { t } = usePreferences();
  const load = useCallback(async () => await fleetRequest(`/vehicles/${vehicleId}/history?limit=10`) as
    Record<keyof typeof sections, object[]> & { documentacion_habilitada: boolean }, [vehicleId]);
  const resource = useResource(load);
  if (!resource.value || resource.failed) return <ResourceState {...resource} />;
  return <div className="stack">{Object.entries(sections).map(([key, label]) => {
    const rows = resource.value?.[key as keyof typeof sections] ?? [];
    return <section key={key} className="detail-block">
      <h3>{t(label)}</h3>
      {key === "documentos" && !resource.value?.documentacion_habilitada ? <p>{t("Pendientes de integración")}</p>
        : rows.length ? <ul className="detail-list">{rows.map((row, index) => <li key={index}>
        {Object.values(row).filter((value) => value !== null && typeof value !== "object").map(String).join(" · ")}
      </li>)}</ul> : <p>{t("No hay registros.")}</p>}
    </section>;
  })}</div>;
}
