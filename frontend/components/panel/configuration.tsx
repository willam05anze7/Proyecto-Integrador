"use client";

import { useState, type FormEvent } from "react";
import { getConfiguration, recordIds, updateConfiguration, type Configuration } from "../../app/services/configuration.service";
import { usePreferences } from "../layout/preferences";

type Field = readonly [key: string, label: string, type?: "number" | "time"];
const fields: Record<Configuration, readonly Field[]> = {
  branches: [["nombre", "Nombre"], ["direccion", "Dirección"], ["telefono", "Teléfono"]],
  categories: [["nombre", "Nombre"], ["experiencia_requerida", "Experiencia requerida"]],
  hours: [["dia_inicio", "Desde"], ["dia_fin", "Hasta"], ["hora_apertura", "Apertura", "time"], ["hora_cierre", "Cierre", "time"]],
  rates: [["precio_dia", "Por día", "number"], ["precio_semana", "Por semana", "number"], ["precio_mes", "Por mes", "number"]],
  extras: [["nombre", "Nombre"], ["precio", "Precio", "number"]],
};
const groupNames: Record<Configuration, string> = { branches: "Sucursales", categories: "Categorías", hours: "Horarios", rates: "Tarifas por vehículo", extras: "Extras" };

export function ConfigurationPanel({ section, readOnly = false }: { section: "branches" | "pricing"; readOnly?: boolean }) {
  const { t } = usePreferences();
  const groups: Configuration[] = section === "branches" ? ["branches", "hours", "categories"] : ["rates", "extras"];
  return <div className="stack">{groups.map((key) => <section key={key} className="stack">
    <h2>{t(groupNames[key])}</h2>
    <div className="category-list">
      {getConfiguration(key).map((row) => {
        const id = Number(Reflect.get(row, recordIds[key]));
        return <ConfigurationForm key={id} table={key} id={id} row={row} readOnly={readOnly} />;
      })}
    </div>
  </section>)}</div>;
}

function ConfigurationForm({ table, id, row, readOnly }: { table: Configuration; id: number; row: object; readOnly: boolean }) {
  const { t, error } = usePreferences();
  const [message, setMessage] = useState("");
  const [failed, setFailed] = useState(false);
  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const data = new FormData(event.currentTarget);
    const values = Object.fromEntries(fields[table].map(([key, , type]) => {
      const value = String(data.get(key) ?? "").trim();
      return [key, value ? (type === "number" ? Number(value) : value) : undefined];
    }));
    try {
      updateConfiguration(table, id, values);
      setFailed(false);
      setMessage(t("Datos guardados."));
    } catch (reason) { setFailed(true); setMessage(error(reason)); }
  }
  const name = Reflect.get(row, "placa") ?? Reflect.get(row, "nombre") ?? Reflect.get(row, "id_sucursal");
  return <form onSubmit={submit} className="panel-card stack">
    <h3>{String(name)}</h3>
    {fields[table].map(([key, label, type]) => <label key={key}>{t(label)}
      <input name={key} type={type ?? "text"} defaultValue={Reflect.get(row, key)} min={type === "number" ? 0.01 : undefined}
        step={type === "number" ? "0.01" : undefined} disabled={readOnly}
        required={!readOnly && ["nombre", "precio", "precio_dia", "dia_inicio", "dia_fin", "hora_apertura", "hora_cierre"].includes(key)} />
    </label>)}
    {!readOnly && message && <p role={failed ? "alert" : "status"} className={failed ? "error" : "status"}>{message}</p>}
    {!readOnly && <button className="button" type="submit">{t(failed ? "Reintentar" : "Guardar")}</button>}
  </form>;
}
