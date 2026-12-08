"use client";

import { useReducer, useState, type FormEvent } from "react";
import { createConfiguration, deleteConfiguration, getConfiguration, recordIds, updateConfiguration, type Configuration } from "../../app/services/configuration.service";
import type { Sucursal } from "../../app/models/schema";
import { formatMoney } from "../../lib/format";
import { usePreferences } from "../layout/preferences";

type Field = readonly [key: string, label: string, type?: "number" | "time" | "date"];
type BranchOption = Pick<Sucursal, "id_sucursal" | "nombre">;

const fields: Record<Configuration, readonly Field[]> = {
  branches: [["nombre", "Nombre"], ["direccion", "Dirección"], ["horario_atencion", "Horario de atención"]],
  categories: [["nombre", "Nombre"], ["experiencia_minima_anos", "Experiencia mínima (años)", "number"]],
  hours: [["dia_semana", "Día (1–7)", "number"], ["hora_apertura", "Apertura", "time"], ["hora_cierre", "Cierre", "time"]],
  extras: [["nombre", "Nombre"], ["costo_unitario", "Costo unitario", "number"]],
  seasons: [["nombre", "Nombre"], ["fecha_inicio", "Vigencia desde", "date"], ["fecha_fin", "Vigencia hasta", "date"], ["porcentaje_incremento", "Incremento (%)", "number"]],
  phones: [["id_sucursal", "Sucursal", "number"], ["telefono", "Teléfono"]],
};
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
  const [, refresh] = useReducer((value: number) => value + 1, 0);
  const [adding, setAdding] = useState(false);
  const [editing, setEditing] = useState<number>();
  const [message, setMessage] = useState("");
  const [failed, setFailed] = useState(false);
  const rows = getConfiguration(group);
  const branches: BranchOption[] = group === "phones" ? getConfiguration("branches") : [];

  function remove(id: number) {
    if (!window.confirm(t("¿Eliminar este registro?"))) return;
    try {
      deleteConfiguration(group, id);
      setEditing(undefined);
      setFailed(false);
      setMessage(t("Registro eliminado."));
      refresh();
    } catch (reason) { setFailed(true); setMessage(error(reason)); }
  }

  return <section className="panel-card stack config-section">
    <div className="section-heading">
      <div className="section-copy">
        <h2>{t(groupNames[group])}</h2>
        {hints[group] && <p className="muted">{t(hints[group])}</p>}
      </div>
      {!readOnly && <button className="button" type="button" onClick={() => setAdding((value) => !value)}>
        {t(adding ? "Cancelar" : "Agregar")}
      </button>}
    </div>

    {!readOnly && adding && <div className="row-editor">
      <h3>{t("Nuevo registro")}</h3>
      <ConfigurationForm group={group} readOnly={readOnly} branches={branches}
        onDone={() => { setAdding(false); refresh(); }} />
    </div>}

    {rows.length ? <div className="config-table">{rows.map((row) => {
      const id = Number(Reflect.get(row, recordIds[group]));
      return <article className="config-row" key={id}>
        <div className="config-cells">{fields[group].map(([key, label]) => <div className="config-cell" key={key}>
          <small>{t(label)}</small>
          <span>{formatCell(group, row, key, branches, t)}</span>
        </div>)}</div>
        {!readOnly && <div className="button-row config-actions">
          <button className="button secondary" type="button"
            onClick={() => { setEditing(editing === id ? undefined : id); setMessage(""); }}>
            {t(editing === id ? "Cerrar" : "Editar")}
          </button>
          {removable.includes(group) && <button className="text-button danger" type="button" onClick={() => remove(id)}>
            {t("Eliminar")}
          </button>}
        </div>}
        {!readOnly && editing === id && <div className="row-editor">
          <ConfigurationForm group={group} id={id} row={row} readOnly={readOnly} branches={branches}
            onDone={() => { setEditing(undefined); refresh(); }} />
        </div>}
      </article>;
    })}</div> : <p className="empty-state">{t("No hay registros.")}</p>}

    {message && <p role={failed ? "alert" : "status"} className={failed ? "error" : "status"}>{message}</p>}
  </section>;
}

function ConfigurationForm({ group, id, row, readOnly, branches, onDone }: {
  group: Configuration; id?: number; row?: object; readOnly: boolean; branches: readonly BranchOption[]; onDone: () => void;
}) {
  const { t, error } = usePreferences();
  const [message, setMessage] = useState("");
  const [failed, setFailed] = useState(false);

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = event.currentTarget;
    const data = new FormData(form);
    const values = Object.fromEntries(fields[group].map(([key, , type]) => {
      const value = String(data.get(key) ?? "").trim();
      return [key, value ? (type === "number" ? Number(value) : value) : undefined];
    }));
    try {
      if (id === undefined) createConfiguration(group, values as never);
      else updateConfiguration(group, id, values as never);
      setFailed(false);
      setMessage(t("Datos guardados."));
      onDone();
    } catch (reason) { setFailed(true); setMessage(error(reason)); }
  }

  return <form className="stack" onSubmit={submit}>
    <div className="field-grid">{fields[group].map(([key, label, type]) => key === "id_sucursal" ? <label key={key}>{t(label)}
      <select name={key} defaultValue={row && Reflect.get(row, key)} disabled={readOnly} required>
        {branches.map((branch) => <option key={branch.id_sucursal} value={branch.id_sucursal}>{branch.nombre}</option>)}
      </select>
    </label> : <label key={key}>{t(label)}
      <input name={key} type={type ?? "text"} defaultValue={row ? Reflect.get(row, key) : undefined}
        min={type === "number" ? (key === "dia_semana" ? 1 : 0) : undefined}
        max={key === "dia_semana" ? 7 : undefined}
        step={type === "number" ? (key === "dia_semana" ? "1" : "0.01") : undefined} disabled={readOnly}
        required={!readOnly && requiredFields[group].includes(key)} />
    </label>)}</div>
    {message && <p role={failed ? "alert" : "status"} className={failed ? "error" : "status"}>{message}</p>}
    <div className="button-row">
      <button className="button" type="submit">{t(failed ? "Reintentar" : "Guardar")}</button>
      {id !== undefined && <button className="button secondary" type="button" onClick={onDone}>{t("Cancelar")}</button>}
    </div>
  </form>;
}

function formatCell(group: Configuration, row: object, key: string, branches: readonly BranchOption[], t: (value: string) => string) {
  const value = Reflect.get(row, key);
  if (value === undefined || value === null || value === "") return "—";
  if (key === "id_sucursal") return branches.find((branch) => branch.id_sucursal === Number(value))?.nombre ?? `#${value}`;
  if (key === "dia_semana") return t(dayNames[Number(value)] ?? String(value));
  if (key === "porcentaje_incremento") return `${value} %`;
  if (group === "extras" && key === "costo_unitario") return formatMoney(Number(value));
  return String(value);
}
