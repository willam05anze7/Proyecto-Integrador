"use client";

import { useReducer, useState, type FormEvent } from "react";
import { createConfiguration, deleteConfiguration, getConfiguration, recordIds, updateConfiguration, type Configuration } from "../../app/services/configuration.service";
import { usePreferences } from "../layout/preferences";

type Field = readonly [key: string, label: string, type?: "number" | "time" | "date"];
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

export function ConfigurationPanel({ section, readOnly = false }: { section: "branches" | "pricing"; readOnly?: boolean }) {
  const { t } = usePreferences();
  const [, refresh] = useReducer((value: number) => value + 1, 0);
  const groups: Configuration[] = section === "branches" ? ["branches", "phones", "hours", "categories"] : ["seasons", "extras"];
  return <div className="stack">{groups.map((key) => <section key={key} className="stack">
    <h2>{t(groupNames[key])}</h2>
    {key === "hours" && <p className="muted">{t("Cada fila representa un día de la semana (1 = lunes, 7 = domingo).")}</p>}
    <div className="category-list">
      {!readOnly && <ConfigurationForm table={key} readOnly={readOnly} onChange={refresh} />}
      {getConfiguration(key).map((row) => {
        const id = Number(Reflect.get(row, recordIds[key]));
        return <ConfigurationForm key={id} table={key} id={id} row={row} readOnly={readOnly} onChange={refresh} />;
      })}
    </div>
  </section>)}</div>;
}

function ConfigurationForm({ table, id, row, readOnly, onChange }: {
  table: Configuration; id?: number; row?: object; readOnly: boolean; onChange: () => void;
}) {
  const { t, error } = usePreferences();
  const [message, setMessage] = useState("");
  const [failed, setFailed] = useState(false);
  const branches = table === "phones" ? getConfiguration("branches") : [];

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = event.currentTarget;
    const data = new FormData(form);
    const values = Object.fromEntries(fields[table].map(([key, , type]) => {
      const value = String(data.get(key) ?? "").trim();
      return [key, value ? (type === "number" ? Number(value) : value) : undefined];
    }));
    try {
      if (id === undefined) {
        createConfiguration(table, values as never);
        form.reset();
      } else updateConfiguration(table, id, values as never);
      setFailed(false);
      setMessage(t("Datos guardados."));
      onChange();
    } catch (reason) { setFailed(true); setMessage(error(reason)); }
  }

  function remove() {
    if (id === undefined || !window.confirm(t("¿Eliminar este registro?"))) return;
    try {
      deleteConfiguration(table, id);
      setFailed(false);
      setMessage(t("Registro eliminado."));
      onChange();
    } catch (reason) { setFailed(true); setMessage(error(reason)); }
  }

  const name = row ? Reflect.get(row, "nombre") ?? Reflect.get(row, "telefono") ?? Reflect.get(row, "dia_semana") ?? id : undefined;
  return <form onSubmit={submit} className="panel-card stack">
    <h3>{id === undefined ? `${t("Agregar")} · ${t(groupNames[table])}` : String(name)}</h3>
    {fields[table].map(([key, label, type]) => key === "id_sucursal" ? <label key={key}>{t(label)}
      <select name={key} defaultValue={row && Reflect.get(row, key)} disabled={readOnly} required>
        {branches.map((branch) => <option key={branch.id_sucursal} value={branch.id_sucursal}>{branch.nombre}</option>)}
      </select>
    </label> : <label key={key}>{t(label)}
      <input name={key} type={type ?? "text"} defaultValue={row ? Reflect.get(row, key) : undefined}
        min={type === "number" ? (key === "dia_semana" ? 1 : 0) : undefined}
        max={key === "dia_semana" ? 7 : undefined}
        step={type === "number" ? (key === "dia_semana" ? "1" : "0.01") : undefined} disabled={readOnly}
        required={!readOnly && requiredFields[table].includes(key)} />
    </label>)}
    {!readOnly && message && <p role={failed ? "alert" : "status"} className={failed ? "error" : "status"}>{message}</p>}
    {!readOnly && <div className="button-row">
      <button className="button" type="submit">{t(failed ? "Reintentar" : "Guardar")}</button>
      {id !== undefined && removable.includes(table) && <button className="button secondary" type="button" onClick={remove}>{t("Eliminar")}</button>}
    </div>}
  </form>;
}
