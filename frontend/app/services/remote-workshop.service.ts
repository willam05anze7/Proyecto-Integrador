export type WorkshopRow = { id_taller: number; nombre: string; direccion: string; telefono: string; autoruta_revision: number | null };
export type MaintenanceRow = {
  id_mantenimiento: number; id_vehiculo: number; id_taller: number; tipo_mantenimiento: string;
  fecha_programada: string; kilometraje_ingreso: number; costo_estimado: string | null; costo_total: string | null;
  autoruta_revision: number | null; autoruta_urgent: boolean | null; autoruta_result: string | null;
  autoruta_started_at: string | null; autoruta_completed_at: string | null; autoruta_currency: string | null;
  estado_mantenimiento: "programado" | "vencido" | "realizado" | null;
  autoruta_description: string | null; autoruta_target_mileage: number | null;
  autoruta_oil_change?: boolean; autorizacion_pendiente?: string | null;
};
export type IncidentRow = {
  id_incidente: number; id_vehiculo: number; id_alquiler: number | null; tipo: string;
  descripcion: string; autoruta_state: "abierto" | "cerrado"; autoruta_revision: number;
  autoruta_effective_at: string; autoruta_maintenance: number | null;
  followup?: { notes: string; at: string }[];
};
export type ChargeRow = { id: string; charge_state: "pendiente" | "calculado" | "no_aplicable"; amount: string | null; currency: string | null };
export type Fitness = { status: "apto" | "no_apto" | "no_verificable"; reasons: string[]; missing: string[] };

export class WorkshopOperationError extends Error {
  constructor(readonly status: number) { super(`Operations HTTP ${status}`); }
}

export async function workshopOperation<T>(path: string, method = "GET", body?: Record<string, unknown>): Promise<T> {
  if (process.env.NEXT_PUBLIC_USE_MOCKS !== "false") throw new WorkshopOperationError(404);
  const response = await fetch(`/api/workshop-operations/${path}`, {
    method, cache: "no-store",
    ...(body ? { headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) } : {}),
  });
  if (!response.ok) throw new WorkshopOperationError(response.status);
  const data: unknown = await response.json();
  const rows = Array.isArray(data) ? data : [data];
  for (const row of rows) {
    if (!row || typeof row !== "object") throw new WorkshopOperationError(503);
    for (const key of ["costo_estimado", "costo_total", "amount", "monto"]) {
      const value = (row as Record<string, unknown>)[key];
      if (value !== undefined && value !== null && (typeof value !== "string" || !/^[0-9]{1,18}(\.[0-9]{1,10})?$/.test(value))) {
        throw new WorkshopOperationError(503);
      }
    }
  }
  return data as T;
}

export async function uploadIncidentImage(incident: number, id: string, file: File): Promise<void> {
  if (process.env.NEXT_PUBLIC_USE_MOCKS !== "false") throw new WorkshopOperationError(404);
  const body = new FormData();
  body.append("file", file);
  body.append("evidence_id", id);
  const response = await fetch(`/api/workshop-operations/incidents/${incident}/evidence`, { method: "POST", body, cache: "no-store" });
  if (!response.ok) throw new WorkshopOperationError(response.status);
  if ((await response.json()).id !== id) throw new WorkshopOperationError(503);
}
