"use client";

import { useCallback, useState, type FormEvent } from "react";
import { AuthApiError, listAuditEvents } from "../../app/services/auth.service";
import { usePreferences } from "../layout/preferences";
import { ResourceState } from "../ui/resource-state";
import { useResource } from "../ui/use-resource";

const pageSize = 25;
const resultLabels = { success: "Correcto", denied: "Denegado", failed: "Fallido", submitted: "Solicitado" };
const moduleLabels: Record<string, string> = {
  employees: "Empleados", customers: "Clientes", auth: "Autenticación", audit: "Bitácora",
  branches: "Sucursales", categories: "Categorías", fleet: "Flota", handover: "Entrega y devolución",
};
const entityLabels: Record<string, string> = { empleado: "Empleado", cliente: "Cliente", sucursal: "Sucursal",
  telefono_sucursal: "Teléfono de sucursal", categoria: "Categoría", vehiculo: "Vehículo", modelo: "Modelo",
  accesorio: "Accesorio", seguro: "Seguro", documento: "Documento", rastreador: "Rastreador", traslado: "Traslado",
  alquiler: "Alquiler", contrato: "Contrato", acta: "Acta", devolucion: "Devolución", cargo: "Cargo", tarea_limpieza: "Tarea de limpieza" };
const actionLabels: Record<string, string> = {
  login: "Inicio de sesión", logout: "Cerrar sesión", recover: "Recuperación de contraseña",
  reset_password: "Restablecer contraseña", password_failed: "Credenciales incorrectas",
  lock: "Bloqueo", unlock: "Desbloqueo", create: "Crear", edit: "Modificar", read: "Consultar",
  assign_branch: "Asignar sucursal", assign_role: "Asignar rol", status: "Cambiar estado",
  add_phone: "Agregar teléfono", edit_phone: "Editar teléfono", remove_phone: "Retirar teléfono",
  replace_schedules: "Modificar horarios", change_experience: "Cambiar experiencia mínima",
};

export function AuditEvents() {
  const { t, language } = usePreferences();
  const [query, setQuery] = useState({ filters: "", offset: 0 });
  const load = useCallback(async () => {
    const params = new URLSearchParams(query.filters);
    params.set("offset", String(query.offset));
    params.set("limit", String(pageSize + 1));
    try {
      return { query, events: await listAuditEvents(params), unavailable: null };
    } catch (reason) {
      if (reason instanceof AuthApiError && reason.status === 503) {
        return { query, events: [], unavailable: reason.message };
      }
      throw reason;
    }
  }, [query]);
  const resource = useResource(load);
  const events = resource.value?.query === query ? resource.value.events : undefined;
  const unavailable = resource.value?.query === query ? resource.value.unavailable : null;

  function filter(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const values = new FormData(event.currentTarget);
    const params = new URLSearchParams();
    for (const [key, value] of values) {
      if (typeof value !== "string" || !value.trim()) continue;
      const date = key === "since" || key === "until";
      params.set(key, date ? new Date(`${value}T00:00:00-04:00`).toISOString() : value.trim());
    }
    setQuery({ filters: params.toString(), offset: 0 });
  }

  return <div className="stack">
    <form className="panel-card field-grid" onSubmit={filter}>
      <label>{t("Desde")}<input name="since" type="date" /></label>
      <label>{t("Antes de")}<input name="until" type="date" /></label>
      <label>{t("ID del actor")}<input name="actor_id" type="number" min={1} /></label>
      <label>{t("Sucursal")}<input name="branch_id" type="number" min={1} /></label>
      <label>{t("Entidad")}<input name="entity_kind" pattern="[a-z_]+" maxLength={64} /></label>
      <label>{t("Expediente")}<input name="entity_id" pattern="[A-Za-z0-9\-]+" maxLength={40} /></label>
      <label>{t("Perfil")}<select name="actor_kind"><option value="">{t("Todos")}</option><option value="empleado">{t("Empleado")}</option><option value="cliente">{t("Cliente")}</option></select></label>
      <label>{t("Módulo")}<select name="module"><option value="">{t("Todos")}</option>{Object.entries(moduleLabels).map(([key, label]) => <option value={key} key={key}>{t(label)}</option>)}</select></label>
      <label>{t("Acción")}<select name="action"><option value="">{t("Todas")}</option>{Object.entries(actionLabels).map(([key, label]) => <option value={key} key={key}>{t(label)}</option>)}</select></label>
      <label>{t("Resultado")}<select name="result"><option value="">{t("Todos")}</option>{Object.entries(resultLabels).map(([key, label]) => <option value={key} key={key}>{t(label)}</option>)}</select></label>
      <button className="button">{t("Buscar")}</button>
    </form>
    {unavailable ? <div role="alert" className="notice">
      <p>{t(unavailable)}</p><button className="button secondary" onClick={resource.retry}>{t("Reintentar")}</button>
    </div> : !events || resource.failed ? <ResourceState failed={resource.failed} retry={resource.retry} />
      : events.length === 0 ? <p className="notice">{t("No hay registros.")}</p>
      : <div className="record-grid">{events.slice(0, pageSize).map((event) => <article key={event.id} className="panel-card stack">
        <h2>{t(actionLabels[event.action] ?? event.action)}</h2>
        <dl className="breakdown">
          <div><dt>{t("Fecha")}</dt><dd>{new Date(event.occurred_at).toLocaleString(language)}</dd></div>
          <div><dt>{t("Módulo")}</dt><dd>{t(moduleLabels[event.module] ?? event.module)}</dd></div>
          <div><dt>{t("Resultado")}</dt><dd>{t(resultLabels[event.result])}</dd></div>
          <div><dt>{t("Actor")}</dt><dd>{event.actor_kind ? `${t(event.actor_kind === "empleado" ? "Empleado" : "Cliente")} #${event.actor_id}` : "—"}</dd></div>
          {event.entity_kind && <div><dt>{t("Registro")}</dt><dd>{t(entityLabels[event.entity_kind] ?? event.entity_kind)} #{event.entity_id}</dd></div>}
          {event.before && <div><dt>{t("Antes")}</dt><dd>{JSON.stringify(event.before)}</dd></div>}
          {event.after && <div><dt>{t("Después")}</dt><dd>{JSON.stringify(event.after)}</dd></div>}
        </dl>
      </article>)}</div>}
    {(query.offset > 0 || (events?.length ?? 0) > pageSize) && <div className="field-grid">
      <button className="button secondary" disabled={query.offset === 0} onClick={() => setQuery({ ...query, offset: query.offset - pageSize })}>{t("Anterior")}</button>
      <button className="button secondary" disabled={(events?.length ?? 0) <= pageSize} onClick={() => setQuery({ ...query, offset: query.offset + pageSize })}>{t("Siguiente")}</button>
    </div>}
  </div>;
}
