"use client";

import { useState, type FormEvent } from "react";
import type { ManagedUser, UserCatalogOption } from "../../app/models/auth";
import { createManagedUser, updateManagedUser } from "../../app/services/auth.service";
import { USE_MOCKS } from "../../app/services/catalog.service";
import { getFleetOptions, storeEmployee } from "../../app/services/panel.service";
import { demoRoleIds, roles, type Role } from "../../lib/permissions";
import { usePreferences } from "../layout/preferences";

type Options = { roles: UserCatalogOption[]; sucursales: UserCatalogOption[] };

export function EmployeeForm({ saved, options, employee }: {
  saved: () => void; options?: Options; employee?: ManagedUser;
}) {
  const { t, error } = usePreferences();
  const [message, setMessage] = useState("");
  const [failed, setFailed] = useState(false);
  const [busy, setBusy] = useState(false);
  const catalogs = USE_MOCKS ? {
    roles: (Object.keys(roles) as Role[]).filter((role) => role !== "customer")
      .map((role) => ({ id: demoRoleIds[role], nombre: roles[role] })),
    sucursales: getFleetOptions().branches.map(({ id_sucursal, nombre }) => ({ id: id_sucursal, nombre })),
  } : options;

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = event.currentTarget;
    const data = new FormData(form);
    const profile = {
      nombre: String(data.get("name")).trim(), usuario: String(data.get("username")).trim(),
      id_sucursal: Number(data.get("branch")), id_rol: Number(data.get("role")),
    };
    setBusy(true);
    setMessage("");
    try {
      if (USE_MOCKS) await storeEmployee(profile);
      else if (employee) await updateManagedUser(employee.id_usuario, profile);
      else await createManagedUser({ ...profile, email: String(data.get("email")).trim() });
      if (!employee) form.reset();
      setFailed(false);
      setMessage(t(employee ? "Cambios guardados." : USE_MOCKS ? "Registrado." : "Empleado registrado mediante invitación."));
      saved();
    } catch (reason) {
      setFailed(true);
      setMessage(error(reason));
    } finally {
      setBusy(false);
    }
  }

  if (!catalogs) return null;
  const branch = catalogs.sucursales.some(({ id }) => id === employee?.id_sucursal) ? employee?.id_sucursal : "";
  const role = catalogs.roles.some(({ id }) => id === employee?.id_rol) ? employee?.id_rol : "";
  return <form className="panel-card stack" onSubmit={(event) => void submit(event)}>
    <h2>{t(employee ? "Modificar empleado" : "Registrar empleado")}</h2>
    <div className="field-grid">
      <label>{t("Nombre completo")}<input name="name" defaultValue={employee?.nombre} required maxLength={150} /></label>
      <label>{t("Usuario")}<input name="username" defaultValue={employee?.usuario} required maxLength={100} /></label>
      {!USE_MOCKS && !employee && <label>{t("Correo electrónico")}<input name="email" type="email" required maxLength={254} /></label>}
      <label>{t("Sucursal")}<select name="branch" defaultValue={branch} required>
        <option value="" disabled>{t("Selecciona una sucursal")}</option>
        {catalogs.sucursales.map(({ id, nombre }) => <option key={id} value={id}>{nombre}</option>)}
      </select></label>
      <label>{t("Rol")}<select name="role" defaultValue={role} required>
        <option value="" disabled>{t("Selecciona un rol")}</option>
        {catalogs.roles.map(({ id, nombre }) => <option key={id} value={id}>{nombre}</option>)}
      </select></label>
    </div>
    {message && <p role={failed ? "alert" : "status"} className={failed ? "error" : "status"}>{message}</p>}
    <button className="button" disabled={busy || !catalogs.roles.length || !catalogs.sucursales.length}>{t(busy ? "Guardando…" : failed ? "Reintentar" : "Guardar")}</button>
  </form>;
}
