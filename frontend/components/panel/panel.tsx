"use client";

import Link from "next/link";
import { useCallback, useState } from "react";
import type { VehicleRecord } from "../../app/models/demo";
import { USE_MOCKS } from "../../app/services/catalog.service";
import { getPanelData, storeVehicle } from "../../app/services/panel.service";
import type { Session } from "../../app/services/session.service";
import { formatDateTime, readLocalDateTime } from "../../lib/format";
import { canAccess, modules, roles, type Module } from "../../lib/permissions";
import { Access } from "../layout/access";
import { usePreferences } from "../layout/preferences";
import { ResourceState } from "../ui/resource-state";
import { useResource } from "../ui/use-resource";
import { ChargeSettings } from "./charge-settings";
import { ConfigurationPanel } from "./configuration";
import { InvoicePanel, ReceivablesPanel } from "./finance";
import { LateReturns } from "./late-returns";
import { StaffReservations } from "./reservations";
import { Incidents } from "./incidents";
import { Workshop } from "./workshop";
import { ClientDirectory } from "./client-directory";
import { Decisions } from "./decisions";
import { EmployeeForm } from "./employee-form";
import { FleetForm } from "./fleet-form";
import { HandoverHistory } from "./handover-history";
import { OperationsDraft } from "./operations-draft";
import { PaymentForm } from "./payment-form";

const moduleNames = Object.keys(modules) as Module[];

export function PanelPage({ module }: { module?: Module }) {
  return <Access area="staff" module={module}>{(session) => <StaffPanel module={module} session={session} />}</Access>;
}

function StaffPanel({ session, module }: { session: Session; module?: Module }) {
  const { t } = usePreferences();
  return <main className="container page">
    <div className="panel-layout">
      <aside className="panel-nav">
        <Link className="panel-home" href="/panel">{t("Panel")}</Link>
        <small>{roles[session.role]}</small>
        <nav aria-label={t("Panel")}>{moduleNames.filter((name) => canAccess(session.role, name)).map((name) => (
          <Link key={name} href={`/panel/${name}`} aria-current={name === module ? "page" : undefined}>{t(modules[name])}</Link>
        ))}</nav>
      </aside>
      <section className="stack panel-main">
        <h1>{module ? t(modules[module]) : session.name}</h1>
        {module ? <ModuleContent key={module} module={module} session={session} /> : (
          <div className="category-list">{moduleNames.filter((name) => canAccess(session.role, name)).map((name) => (
            <Link key={name} href={`/panel/${name}`} className="category-link">{t(modules[name])}<span aria-hidden="true">↗</span></Link>
          ))}</div>
        )}
      </section>
    </div>
  </main>;
}

function ModuleContent({ session, module }: { session: Session; module: Module }) {
  const permitted = (action: string) => canAccess(session.role, module, action);
  if (module === "decisions" || module === "reports") return <Decisions mode={module === "reports" && permitted("export") ? "report" : "overview"} />;
  if (!USE_MOCKS) return <ModuleRecords session={session} module={module} />;
  if ((module === "branches" || module === "pricing") && permitted("edit")) return <><ConfigurationPanel section={module} />{module === "pricing" && <ChargeSettings />}</>;
  if (module === "workshop") return <><Workshop role={session.role} /><Incidents role={session.role} context="workshop" /></>;
  if (module === "incidents") return <Incidents role={session.role} context="incidents" />;
  if (module === "reservations") return <StaffReservations role={session.role} />;
  if (module === "invoices") return <InvoicePanel permission={permitted("issue") ? "issue" : "read"} />;
  if (module === "receivables") return <ReceivablesPanel />;
  if (module === "late") return <LateReturns />;
  if (module === "clients") return <ClientDirectory session={session} />;
  return <ModuleRecords session={session} module={module} />;
}

const labels: Record<string, string> = {
  placa: "Placa", anio: "Año", estado: "Estado", kilometraje_actual: "Kilometraje",
  monto_garantia: "Garantía", nombre: "Nombre", usuario: "Usuario", id_rol: "Rol",
  id_sucursal: "Sucursal", direccion: "Dirección", telefono: "Teléfono",
  precio_dia: "Por día", precio_semana: "Por semana", precio_mes: "Por mes", precio: "Precio",
  id_reserva: "Reserva", fecha_reserva: "Recogida", fecha_fin: "Devolución", costo_total: "Total del alquiler",
  concepto: "Concepto", metodo_pago: "Método", monto: "Monto (Bs.)",
  razon_social: "Razón social", nit: "NIT", limite_credito: "Límite de crédito", plazo_credito: "Plazo",
  nextPickup: "Próxima salida", tipo: "Tipo de incidente", descripcion: "Descripción", ubicacion: "Ubicación", fecha: "Fecha",
  dia_inicio: "Desde", dia_fin: "Hasta", hora_apertura: "Apertura", hora_cierre: "Cierre",
};

const pending: Partial<Record<Module, string>> = {
  reservations: "Gestión de reservas y reemplazo de vehículo", handover: "Firma y contrato con validez pendientes", late: "Alertas de devolución", workshop: "Registro de taller e historial",
  parts: "Inventario de repuestos", incidents: "Evidencia, seguimiento y multas", invoices: "Comprobantes y facturación",
  receivables: "Antigüedad de deuda y bloqueo", register: "Conciliación y cierre de caja", audit: "Registro de auditoría",
};

function ModuleRecords({ session, module }: { session: Session; module: Module }) {
  const { t, error } = usePreferences();
  const load = useCallback(() => getPanelData(session.role, module), [module, session.role]);
  const resource = useResource(load);
  const [editor, setEditor] = useState<{ vehicle?: VehicleRecord }>();
  const [message, setMessage] = useState("");
  const permitted = (action: string) => canAccess(session.role, module, action);

  async function markClean(vehicle: VehicleRecord) {
    try {
      await storeVehicle({ ...vehicle, estado: "disponible" }, "edit");
      setMessage("");
      resource.retry();
    } catch (reason) { setMessage(error(reason)); }
  }

  if (!resource.value || resource.failed) return <ResourceState {...resource} />;
  return <div className="stack">
    {module === "employees" && permitted("create") && <EmployeeForm saved={resource.retry} />}
    {module === "fleet" && permitted("create") && <button className="button" onClick={() => setEditor({})}>{t("Registrar vehículo")}</button>}
    {editor && <FleetForm key={editor.vehicle?.placa ?? "new"} vehicle={editor.vehicle} finish={() => { setEditor(undefined); resource.retry(); }} />}
    {permitted("payment") && <PaymentForm session={session} module={module} refresh={resource.retry} />}
    {(module === "handover" || module === "returns") && permitted("record") && <>
      <OperationsDraft kind={module} userId={session.userId} afterSave={resource.retry} />
      <HandoverHistory kind={module} />
    </>}
    {message && <p role="alert" className="error">{message}</p>}
    {resource.value.length ? <div className="category-list">
      {resource.value.map((record, index) => <article className="panel-card" key={index}>
        <dl className="breakdown">{Object.entries(record).filter(([key, value]) => Object.hasOwn(labels, key) && value !== undefined).map(([key, value]) => <div key={key}><dt>{t(labels[key])}</dt><dd>{key === "nextPickup" ? formatDateTime(readLocalDateTime(String(value))) : t(String(value))}</dd></div>)}</dl>
        {module === "fleet" && permitted("edit") && <button className="button secondary" onClick={() => setEditor({ vehicle: record as VehicleRecord })}>{t("Modificar")}</button>}
        {module === "cleaning" && permitted("complete") && <button className="button" onClick={() => void markClean(record as VehicleRecord)}>{t("Marcar como limpio")}</button>}
      </article>)}
    </div> : <p className="notice">{t("No hay registros.")}</p>}
    {pending[module] && <p className="notice">{t("Pendientes de integración")} · {t(pending[module])}</p>}
  </div>;
}
