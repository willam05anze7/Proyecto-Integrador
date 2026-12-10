"use client";

import { useCallback, useReducer, useState, type FormEvent } from "react";
import { createConfiguration, deleteConfiguration, getConfiguration, recordIds, updateConfiguration, type Configuration } from "../../app/services/configuration.service";
import { AuthApiError } from "../../app/services/auth.service";
import { USE_MOCKS } from "../../app/services/catalog.service";
import {
  isRealConfiguration, loadConfiguration, removeRemoteConfiguration, saveRemoteConfiguration, type ConfigurationValues,
} from "../../app/services/remote-configuration.service";
import type { Sucursal } from "../../app/models/schema";
import { formatMoney } from "../../lib/format";
import { usePreferences } from "../layout/preferences";
import { ResourceState } from "../ui/resource-state";
import { useResource } from "../ui/use-resource";

type Field = readonly [key: string, label: string, type?: "number" | "time" | "date" | "checkbox"];
type BranchOption = Pick<Sucursal, "id_sucursal" | "nombre">;

const fields: Record<Configuration, readonly Field[]> = {
  branches: [["nombre", "Nombre"], ["direccion", "Dirección"], ["horario_atencion", "Horario de atención"]],
  categories: [["nombre", "Nombre"], ["experiencia_minima_anos", "Experiencia mínima (años)", "number"]],
  hours: [["dia_semana", "Día (1–7)", "number"], ["hora_apertura", "Apertura", "time"], ["hora_cierre", "Cierre", "time"]],
  extras: [["nombre", "Nombre"], ["costo_unitario", "Costo unitario", "number"]],
  seasons: [["nombre", "Nombre"], ["fecha_inicio", "Vigencia desde", "date"], ["fecha_fin", "Vigencia hasta", "date"], ["porcentaje_incremento", "Incremento (%)", "number"]],
  phones: [["id_sucursal", "Sucursal", "number"], ["telefono", "Teléfono"]],
};

const realHours: readonly Field[] = [
  ["id_sucursal", "Sucursal", "number"], ["dia_semana", "Día (1–7)", "number"],
  ["cerrado", "Día cerrado", "checkbox"], ["hora_apertura", "Apertura"], ["hora_cierre", "Cierre"],
];
const requiredFields: Record<Configuration, readonly string[]> = {
  branches: ["nombre", "direccion"], categories: ["nombre", "experiencia_minima_anos"],
  hours: ["dia_semana", "hora_apertura", "hora_cierre"], extras: ["nombre", "costo_unitario"],
  seasons: ["nombre", "fecha_inicio", "fecha_fin", "porcentaje_incremento"], phones: ["id_sucursal", "telefono"],
};
const removable: readonly Configuration[] = ["extras", "seasons", "phones"];
const groupNames: Record<Configuration, string> = {
  branches: "Sucursales", categories: "Categorías", hours: "Horarios",
  extras: "Extras", seasons: "Temporadas", phones: "Teléfonos de sucursal",
};
const hints: Partial<Record<Configuration, string>> = {
  branches: "Datos generales de cada punto de atención.",
  categories: "Categorías de vehículos y experiencia mínima requerida.",
  hours: "Cada fila representa un día de la semana (1 = lunes, 7 = domingo).",
  extras: "Servicios adicionales que se pueden sumar a una reserva.",
  seasons: "Recargos por fecha; la reserva los aplica automáticamente.",
  phones: "Números de contacto adicionales por sucursal.",
};
const dayNames = ["", "Lunes", "Martes", "Miércoles", "Jueves", "Viernes", "Sábado", "Domingo"];

export function ConfigurationPanel({ group, readOnly = false }: { group: Configuration; readOnly?: boolean }) {
  const { t, error } = usePreferences();
  const [, refreshDemo] = useReducer((value: number) => value + 1, 0);
  const [adding, setAdding] = useState(false);
  const [editing, setEditing] = useState<number>();
  const [message, setMessage] = useState("");
  const [failed, setFailed] = useState(false);
  const [removing, setRemoving] = useState(false);
  const [search, setSearch] = useState("");
  const remote = !USE_MOCKS && isRealConfiguration(group) ? group : undefined;
  const load = useCallback(async () => remote ? { search, ...await loadConfiguration(remote, search) } : undefined, [remote, search]);
  const resource = useResource(load);
  const collection = resource.value?.search === search ? resource.value : undefined;
  const ready = !remote || (!resource.failed && collection !== undefined);
  const rows = remote ? collection?.rows ?? [] : getConfiguration(group);
  const branches: BranchOption[] = remote ? collection?.branches ?? [] : group === "phones" ? getConfiguration("branches") : [];
  const visibleFields = remote === "hours" ? realHours : fields[group];
  const editableFields = remote === "branches" ? fields.branches.filter(([key]) => key !== "horario_atencion") : visibleFields;
  const canRemove = removable.includes(group) || remote === "hours";

  function reload() {
    if (remote) resource.retry();
    else refreshDemo();
  }

  async function save(values: ConfigurationValues, id?: number) {
    if (remote) {
      if (!collection) throw new Error("servicePending");
      await saveRemoteConfiguration(remote, collection, values, id);
    } else if (id === undefined) createConfiguration(group, values as never);
    else updateConfiguration(group, id, values as never);
    setFailed(false);
    setMessage(t("Datos guardados."));
    reload();
  }

  async function remove(row: object, id: number) {
    if (!window.confirm(t("¿Eliminar este registro?"))) return;
    setRemoving(true);
    try {
      if (remote) {
        if (!collection) throw new Error("servicePending");
        await removeRemoteConfiguration(remote, collection, row, id);
      } else deleteConfiguration(group, id);
      setEditing(undefined);
      setFailed(false);
      setMessage(t("Registro eliminado."));
      reload();
    } catch (reason) {
      setFailed(true);
      setMessage(reason instanceof AuthApiError ? t(reason.message) : error(reason));
      if (reason instanceof AuthApiError && reason.status === 409) reload();
    } finally {
      setRemoving(false);
    }
  }

  function find(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const query = String(new FormData(event.currentTarget).get("search") ?? "").trim();
    setSearch(query);
    setAdding(false);
    setEditing(undefined);
    setMessage("");
    if (query === search) resource.retry();
  }

  return <section className="panel-card stack config-section">
    <div className="section-heading">
      <div className="section-copy">
        <h2>{t(groupNames[group])}</h2>
        {hints[group] && <p className="muted">{t(hints[group])}</p>}
        {remote === "hours" && <p className="muted">{t("Usa HH:MM. El cierre anterior a la apertura indica el día siguiente.")}</p>}
      </div>
      {!readOnly && ready && <button className="button" type="button" onClick={() => setAdding((value) => !value)}
        disabled={(group === "phones" || remote === "hours") && branches.length === 0}>
        {t(adding ? "Cancelar" : "Agregar")}
      </button>}
    </div>
    {remote === "branches" && <form className="field-grid" onSubmit={find}>
      <label>{t("Buscar sucursales")}<input type="search" name="search" maxLength={100} /></label>
      <button className="button secondary">{t("Buscar")}</button>
    </form>}

    {!readOnly && ready && adding && <div className="row-editor">
      <h3>{t("Nuevo registro")}</h3>
      <ConfigurationForm group={group} fields={editableFields} remote={Boolean(remote)} branches={branches}
        onSave={(values) => save(values)} onDone={() => setAdding(false)} onConflict={reload} />
    </div>}

    {!ready ? <ResourceState failed={resource.failed} retry={resource.retry} />
      : rows.length ? <div className="config-table">{rows.map((row) => {
        const id = Number(Reflect.get(row, recordIds[group]));
        return <article className="config-row" key={id}>
          <div className="config-cells">{visibleFields.map(([key, label]) => <div className="config-cell" key={key}>
            <small>{t(label)}</small>
            <span>{formatCell(group, row, key, branches, t)}</span>
          </div>)}</div>
          {!readOnly && <div className="button-row config-actions">
            <button className="button secondary" type="button"
              onClick={() => { setEditing(editing === id ? undefined : id); setMessage(""); }}>
              {t(editing === id ? "Cerrar" : "Editar")}
            </button>
            {canRemove && <button className="text-button danger" type="button" disabled={removing}
              onClick={() => void remove(row, id)}>{t("Eliminar")}</button>}
          </div>}
          {!readOnly && editing === id && <div className="row-editor">
            <ConfigurationForm group={group} id={id} row={row} fields={editableFields} remote={Boolean(remote)} branches={branches}
              onSave={(values) => save(values, id)} onDone={() => setEditing(undefined)} onConflict={reload} />
          </div>}
        </article>;
      })}</div> : <p className="empty-state">{t("No hay registros.")}</p>}

    {message && <p role={failed ? "alert" : "status"} className={failed ? "error" : "status"}>{message}</p>}
  </section>;
}

function ConfigurationForm({ group, id, row, remote, fields, branches, onSave, onDone, onConflict }: {
  group: Configuration; id?: number; row?: object; remote: boolean; fields: readonly Field[];
  branches: readonly BranchOption[]; onSave: (values: ConfigurationValues) => Promise<void>;
  onDone: () => void; onConflict: () => void;
}) {
  const { t, error } = usePreferences();
  const [message, setMessage] = useState("");
  const [saving, setSaving] = useState(false);
  const [closed, setClosed] = useState(row ? Reflect.get(row, "cerrado") === true : false);
  const lockBranch = remote && id !== undefined;

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const data = new FormData(event.currentTarget);
    const values: ConfigurationValues = Object.fromEntries(fields.map(([key, , type]) => {
      if (type === "checkbox") return [key, data.has(key)];
      if (key === "id_sucursal" && lockBranch && row) return [key, Number(Reflect.get(row, key))];
      const value = String(data.get(key) ?? "").trim();
      return [key, value ? (type === "number" ? Number(value) : value) : undefined];
    }));
    setSaving(true);
    setMessage("");
    try {
      await onSave(values);
      onDone();
    } catch (reason) {
      setMessage(reason instanceof AuthApiError ? t(reason.message) : error(reason));
      if (reason instanceof AuthApiError && reason.status === 409 && group === "hours") onConflict();
    } finally {
      setSaving(false);
    }
  }

  return <form className="stack" onSubmit={(event) => void submit(event)}>
    <div className="field-grid">{fields.map(([key, label, type]) => {
      const defaultValue = row ? Reflect.get(row, key) ?? undefined : undefined;
      if (key === "id_sucursal") return <label key={key}>{t(label)}
        <select name={key} defaultValue={defaultValue} disabled={lockBranch || saving} required>
          {branches.map((branch) => <option key={branch.id_sucursal} value={branch.id_sucursal}>{branch.nombre}</option>)}
        </select>
      </label>;
      if (type === "checkbox") return <label className="check" key={key}>
        <input name={key} type="checkbox" checked={closed} disabled={saving} onChange={(event) => setClosed(event.target.checked)} />{t(label)}
      </label>;
      const time = group === "hours" && key.startsWith("hora_");
      const integral = key === "dia_semana" || key === "experiencia_minima_anos";
      return <label key={key}>{t(label)}
        <input name={key} type={type ?? "text"} defaultValue={defaultValue}
          min={type === "number" ? (key === "dia_semana" ? 1 : 0) : undefined}
          max={key === "dia_semana" ? 7 : undefined} step={type === "number" ? (integral ? "1" : "0.01") : undefined}
          placeholder={remote && time ? "HH:MM" : undefined} disabled={saving || (remote && time && closed)}
          required={!(remote && time && closed) && requiredFields[group].includes(key)} />
      </label>;
    })}</div>
    {message && <p role="alert" className="error">{message}</p>}
    <div className="button-row">
      <button className="button" type="submit" disabled={saving}>{t(saving ? "Guardando…" : message ? "Reintentar" : "Guardar")}</button>
      {id !== undefined && <button className="button secondary" type="button" disabled={saving} onClick={onDone}>{t("Cancelar")}</button>}
    </div>
  </form>;
}

function formatCell(group: Configuration, row: object, key: string, branches: readonly BranchOption[], t: (value: string) => string) {
  if (key === "horario_atencion" && (Reflect.get(row, "horarios")?.length ?? 0) > 0) {
    return t("Consultar horarios estructurados");
  }
  const value = Reflect.get(row, key);
  if (value === undefined || value === null || value === "") return "—";
  if (key === "id_sucursal") return branches.find((branch) => branch.id_sucursal === Number(value))?.nombre ?? `#${value}`;
  if (key === "dia_semana") return t(dayNames[Number(value)] ?? String(value));
  if (key === "cerrado") return t(value ? "Sí" : "No");
  if (key === "porcentaje_incremento") return `${value} %`;
  if (group === "extras" && key === "costo_unitario") return formatMoney(Number(value));
  return String(value);
}
