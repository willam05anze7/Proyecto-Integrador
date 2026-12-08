"use client";

import { useCallback, useState, type FormEvent } from "react";
import type { ManagedUser } from "../../app/models/auth";
import {
  getManagedUser, getUserManagementOptions, listManagedUsers, updateEmployeeStatus,
} from "../../app/services/auth.service";
import { canAccess, type Role } from "../../lib/permissions";
import { usePreferences } from "../layout/preferences";
import { ResourceState } from "../ui/resource-state";
import { useResource } from "../ui/use-resource";
import { EmployeeForm } from "./employee-form";

const pageSize = 25;

export function EmployeeDirectory({ role }: { role: Role }) {
  const { t, error } = usePreferences();
  const [filter, setFilter] = useState({ search: "", page: 0 });
  const [editor, setEditor] = useState<ManagedUser>();
  const [busy, setBusy] = useState(false);
  const [feedback, setFeedback] = useState<{ text: string; failed: boolean }>();
  const load = useCallback(async () => ({
    filter, employees: await listManagedUsers(filter.search, filter.page * pageSize, pageSize + 1),
  }), [filter]);
  const page = useResource(load);
  const records = { ...page, value: page.value?.filter === filter ? page.value.employees : undefined };
  const options = useResource(getUserManagementOptions);

  function search(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const data = new FormData(event.currentTarget);
    setFilter({ search: String(data.get("search") ?? "").trim(), page: 0 });
  }

  async function change(employee: ManagedUser, action: "edit" | "status") {
    setBusy(true);
    setFeedback(undefined);
    try {
      if (action === "edit") {
        setEditor(await getManagedUser(employee.id_usuario));
      } else {
        const active = employee.estado.trim().toLowerCase() === "activo";
        const updated = await updateEmployeeStatus(employee.id_usuario, active ? "inactivo" : "activo");
        if (editor?.id_usuario === updated.id_usuario) setEditor(updated);
        setFeedback({ text: t("Estado actualizado."), failed: false });
        records.retry();
      }
    } catch (reason) {
      setFeedback({ text: error(reason), failed: true });
    } finally {
      setBusy(false);
    }
  }

  return <div className="stack">
    {canAccess(role, "employees", "create") && (
      options.value && !options.failed
        ? <EmployeeForm saved={records.retry} options={options.value} />
        : <ResourceState {...options} />
    )}
    {editor && options.value && <section className="stack">
      <EmployeeForm key={editor.id_usuario} saved={records.retry} employee={editor} options={options.value} />
      <button type="button" className="button secondary" onClick={() => setEditor(undefined)}>{t("Cerrar edición")}</button>
    </section>}
    <form className="panel-card field-grid" onSubmit={search}>
      <label>{t("Buscar empleados")}<input name="search" type="search" maxLength={100} /></label>
      <button className="button secondary">{t("Buscar")}</button>
    </form>
    {feedback && <p className={feedback.failed ? "error" : "status"} role={feedback.failed ? "alert" : "status"}>{feedback.text}</p>}
    <EmployeeRecords records={records} role={role} busy={busy} change={change} />
    {(filter.page > 0 || (records.value?.length ?? 0) > pageSize) && <div className="field-grid">
      <button className="button secondary" disabled={filter.page === 0} onClick={() => setFilter({ ...filter, page: filter.page - 1 })}>{t("Anterior")}</button>
      <button className="button secondary" disabled={(records.value?.length ?? 0) <= pageSize} onClick={() => setFilter({ ...filter, page: filter.page + 1 })}>{t("Siguiente")}</button>
    </div>}
  </div>;
}

function EmployeeRecords({ records, role, busy, change }: {
  records: ReturnType<typeof useResource<ManagedUser[]>>;
  role: Role;
  busy: boolean;
  change: (employee: ManagedUser, action: "edit" | "status") => Promise<void>;
}) {
  const { t } = usePreferences();
  if (!records.value || records.failed) return <ResourceState {...records} />;
  if (!records.value.length) return <p className="notice">{t("No hay registros.")}</p>;
  return <div className="record-grid">
    {records.value.slice(0, pageSize).map((employee) => <article className="panel-card stack" key={employee.id_usuario}>
      <h2>{employee.nombre}</h2>
      <dl className="breakdown">
        <div><dt>{t("Usuario")}</dt><dd>{employee.usuario}</dd></div>
        {employee.email && <div><dt>{t("Correo electrónico")}</dt><dd>{employee.email}</dd></div>}
        <div><dt>{t("Rol")}</dt><dd>{employee.rol}</dd></div>
        <div><dt>{t("Sucursal")}</dt><dd>{employee.sucursal}</dd></div>
        <div><dt>{t("Estado")}</dt><dd>{employee.estado}</dd></div>
      </dl>
      {canAccess(role, "employees", "edit") && <button className="button secondary" disabled={busy} onClick={() => void change(employee, "edit")}>{t("Modificar")}</button>}
      {canAccess(role, "employees", "status") && <button className="button secondary" disabled={busy} onClick={() => void change(employee, "status")}>{t(employee.estado.trim().toLowerCase() === "activo" ? "Desactivar" : "Activar")}</button>}
    </article>)}
  </div>;
}
