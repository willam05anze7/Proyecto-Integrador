"use client";

import { useState, type FormEvent } from "react";
import { getFleetOptions, storeEmployee } from "../../app/services/panel.service";
import { demoRoleIds, roles, type Role } from "../../lib/permissions";
import { usePreferences } from "../layout/preferences";

export function EmployeeForm({ saved }: { saved: () => void }) {
  const { t, error } = usePreferences();
  const [message, setMessage] = useState("");
  const [failed, setFailed] = useState(false);
  const { branches } = getFleetOptions();
  const employees = (Object.keys(roles) as Role[]).filter((role) => role !== "customer");
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = event.currentTarget;
    const data = new FormData(form);
    try {
      await storeEmployee({ nombre: String(data.get("name")).trim(), usuario: String(data.get("username")).trim(),
        id_sucursal: Number(data.get("branch")), id_rol: Number(data.get("role")) });
      form.reset();
      setFailed(false);
      setMessage(t("Registrado."));
      saved();
    } catch (reason) { setFailed(true); setMessage(error(reason)); }
  }
  return <form className="panel-card stack" onSubmit={(event) => void submit(event)}>
    <h2>{t("Registrar empleado")}</h2>
    <div className="field-grid">
      <label>{t("Nombre completo")}<input name="name" required /></label>
      <label>{t("Usuario")}<input name="username" required /></label>
      <label>{t("Sucursal")}<select name="branch">{branches.map(({ id_sucursal, nombre }) => <option key={id_sucursal} value={id_sucursal}>{nombre}</option>)}</select></label>
      <label>{t("Rol")}<select name="role">{employees.map((role) => <option key={role} value={demoRoleIds[role]}>{roles[role]}</option>)}</select></label>
    </div>
    {message && <p role={failed ? "alert" : "status"} className={failed ? "error" : "status"}>{message}</p>}
    <button className="button">{t(failed ? "Reintentar" : "Guardar")}</button>
  </form>;
}
