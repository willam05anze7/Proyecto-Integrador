"use client";

import Link from "next/link";
import { useCallback, useState, type ReactNode } from "react";
import type { VehicleRecord } from "../../app/models/demo";
import { USE_MOCKS } from "../../app/services/catalog.service";
import { getPanelData, storeVehicle } from "../../app/services/panel.service";
import type { Session } from "../../app/services/session.service";
import { formatDateTime, readLocalDateTime } from "../../lib/format";
import { canAccess, modules, puedeGestionar, roles, type Module } from "../../lib/permissions";
import { Access } from "../layout/access";
import { usePreferences } from "../layout/preferences";
import { ResourceState } from "../ui/resource-state";
import { useResource } from "../ui/use-resource";
import { Icon } from "../ui/icon";
import { moduleMeta, panelSections, roleGuide, roleIcon } from "../../lib/module-meta";
import { Tabs } from "../ui/tabs";
import { ChargeSettings } from "./charge-settings";
import { ConfigurationPanel } from "./configuration";
import { InvoicePanel, ReceivablesPanel } from "./finance";
import { LateReturns } from "./late-returns";
import { StaffAvailability, StaffReservations } from "./reservations";
import { Incidents } from "./incidents";
import { Workshop } from "./workshop";
import { RemoteParts } from "./remote-workshop";
import { ClientDirectory } from "./client-directory";
import { Decisions } from "./decisions";
import { EmployeeForm } from "./employee-form";
import { EmployeeDirectory } from "./employee-directory";
import { AuditEvents } from "./audit-events";
import { FleetForm } from "./fleet-form";
import { FleetDetails } from "./fleet-details";
import { FleetModels } from "./fleet-models";
import { FleetHistory } from "./fleet-history";
import { FleetCompliance } from "./fleet-compliance";
import { Transfers } from "./transfers";
import { HandoverHistory } from "./handover-history";
import { RemoteCleaning, RemoteHistory, RemoteLate, RemoteOperationForm } from "./remote-operations";
import { RemoteClosings } from "./remote-finance";
import { OperationsDraft } from "./operations-draft";
import { PaymentForm } from "./payment-form";
import { PricingWorkspace } from "./pricing";

const moduleNames = Object.keys(modules) as Module[];

export function PanelPage({ module }: { module?: Module }) {
  return <Access area="staff" module={module}>{(session) => <StaffPanel module={module} session={session} />}</Access>;
}

function StaffPanel({ session, module }: { session: Session; module?: Module }) {
  const { t } = usePreferences();
  const allowed = moduleNames.filter((name) => canAccess(session.role, name));
  const sections = panelSections
    .map((section) => ({ ...section, modules: section.modules.filter((name) => allowed.includes(name)) }))
    .filter((section) => section.modules.length);
  return <main className="container page">
    <div className="panel-layout">
      <aside className="panel-nav" aria-label={t("Panel")}>
        <Link className="panel-home" href="/panel" aria-current={module ? undefined : "page"}>
          <Icon name="dashboard" /> {t("Inicio del panel")}
        </Link>
        <div className="panel-user">
          <span className="panel-avatar"><Icon name={roleIcon[session.role]} size={18} /></span>
          <span><strong>{session.name}</strong><small>{t(roles[session.role])}</small></span>
        </div>
        <nav aria-label={t("Módulos")}>{sections.map((section) => <div key={section.title} className="nav-section">
          <p className="nav-title">{t(section.title)}</p>
          {section.modules.map((name) => (
            <Link key={name} href={`/panel/${name}`} aria-current={name === module ? "page" : undefined}>
              <Icon name={moduleMeta[name].icon} size={18} /> {t(modules[name])}
            </Link>
          ))}
        </div>)}</nav>
      </aside>
      <section className="stack panel-main">
        <header className="panel-header">
          <div className="panel-title">
            <span className="panel-title-icon"><Icon name={module ? moduleMeta[module].icon : roleIcon[session.role]} size={26} /></span>
            <div className="section-copy">
              <p className="eyebrow">{t(module ? "Panel de gestión" : "Bienvenido")}</p>
              <h1>{module ? t(modules[module]) : session.name}</h1>
              {module && <p className="muted">{t(moduleMeta[module].description)}</p>}
            </div>
          </div>
          <span className="role-pill"><Icon name={roleIcon[session.role]} size={16} /> {t(roles[session.role])}</span>
        </header>
        {module ? <ModuleContent key={module} module={module} session={session} /> : <div className="stack">
          {roleGuide[session.role] && <p className="notice role-guide"><Icon name="info" size={18} /> {t(roleGuide[session.role])}</p>}
          {sections.map((section) => <section key={section.title} className="stack">
            <h2 className="dashboard-section">{t(section.title)}</h2>
            <div className="module-grid">{section.modules.map((name) => (
              <Link key={name} href={`/panel/${name}`} className="module-card">
                <span className="module-icon"><Icon name={moduleMeta[name].icon} size={24} /></span>
                <span className="module-text"><strong>{t(modules[name])}</strong><small>{t(moduleMeta[name].description)}</small></span>
                <Icon name="arrowRight" size={18} className="icon module-arrow" />
              </Link>
            ))}</div>
          </section>)}
        </div>}
      </section>
    </div>
  </main>;
}

function ModuleContent({ session, module }: { session: Session; module: Module }) {
  const { t } = usePreferences();
  const manages = puedeGestionar(session.role, module);
  if (!USE_MOCKS && module === "employees") return <EmployeeDirectory role={session.role} />;
  if (!USE_MOCKS && module === "audit") return <AuditEvents />;
  if (!USE_MOCKS && (module === "handover" || module === "returns")) {
    return <RemoteHandoverPanel key={module} kind={module} manages={manages} />;
  }
  if (!USE_MOCKS && module === "late") return <RemoteLate />;
  if (!USE_MOCKS && module === "cleaning") return <RemoteCleaning canComplete={manages} />;
  if (!USE_MOCKS && module === "billing") return <PaymentForm session={session} module={module} />;
  if (!USE_MOCKS && module === "invoices") return <InvoicePanel permission={manages ? "issue" : "read"} />;
  if (!USE_MOCKS && module === "receivables") return <ReceivablesPanel approvesCredit={session.role === "owner"} collects={session.role === "billing"} />;
  if (!USE_MOCKS && module === "register") return <RemoteClosings role={session.role} />;
  if (!USE_MOCKS && module === "workshop") return <><Workshop role={session.role} /><Incidents role={session.role} context="workshop" /></>;
  if (!USE_MOCKS && module === "incidents") return <Incidents role={session.role} context="incidents" />;
  if (!USE_MOCKS && module === "parts") return <RemoteParts role={session.role} />;
  if (!USE_MOCKS && (module === "decisions" || module === "reports")) return <Decisions mode={module === "reports" && manages ? "report" : "overview"} />;
  if (!USE_MOCKS && module === "reservations") return <StaffReservations role={session.role} />;
  if (!USE_MOCKS && module === "availability") return <StaffAvailability />;
  if (!USE_MOCKS && module !== "branches" && module !== "fleet" && module !== "pricing" && module !== "clients") return <p className="notice" role="status">{t("Pendientes de integración")}</p>;
  if (pendingDefinition.has(module)) return <PendingDefinition module={module} />;
  if (module === "decisions" || module === "reports") return <Decisions mode={module === "reports" && manages ? "report" : "overview"} />;
  if (module === "branches") return <Tabs label={t("Sucursales y categorías")} tabs={[
    { key: "branches", label: t("Sucursales"), content: <ConfigurationPanel group="branches" readOnly={!manages} /> },
    { key: "phones", label: t("Teléfonos"), content: <ConfigurationPanel group="phones" readOnly={!manages} /> },
    { key: "hours", label: t("Horarios"), content: <ConfigurationPanel group="hours" readOnly={!manages} /> },
    { key: "categories", label: t("Categorías"), content: <ConfigurationPanel group="categories" readOnly={!manages} /> },
  ]} />;
  if (module === "pricing" && !USE_MOCKS) return <PricingWorkspace role={session.role} canManage={manages} />;
  if (module === "pricing") return <Tabs label={t("Tarifas y extras")} tabs={[
    { key: "seasons", label: t("Temporadas"), content: <ConfigurationPanel group="seasons" readOnly={!manages} /> },
    { key: "extras", label: t("Extras"), content: <>
      <ConfigurationPanel group="extras" readOnly={!manages} />
      <p className="notice">{t("Las tarifas por día, semana y mes se editan en cada vehículo desde Flota.")}</p>
    </> },
    { key: "charges", label: t("Cargos de devolución"), content: <ChargeSettings readOnly={!manages} /> },
  ]} />;
  if (module === "workshop") return <><Workshop role={session.role} /><Incidents role={session.role} context="workshop" /></>;
  if (module === "incidents") return <Incidents role={session.role} context="incidents" />;
  if (module === "reservations") return <StaffReservations role={session.role} />;
  if (module === "invoices") return <InvoicePanel permission={manages ? "issue" : "read"} />;
  if (module === "receivables") return <ReceivablesPanel />;
  if (module === "late") return <LateReturns />;
  if (module === "clients") return <ClientDirectory session={session} />;
  if (module === "fleet") return <Tabs label={t("Flota")} tabs={[
    { key: "vehicles", label: t("Vehículos"), content: <ModuleRecords session={session} module={module} /> },
    ...(!USE_MOCKS && manages ? [{ key: "models", label: t("Marca y modelo"), content: <FleetModels /> }] : []),
    ...(USE_MOCKS || canAccess(session.role, "fleet", "transfer") ? [
      { key: "transfers", label: t("Traslados"), content: <Transfers role={session.role} userId={session.userId} /> },
    ] : []),
  ]} />;
  return <ModuleRecords session={session} module={module} />;
}

function RemoteHandoverPanel({ kind, manages }: { kind: "handover" | "returns"; manages: boolean }) {
  const [version, setVersion] = useState(0);
  return <div className="stack">
    {manages && <RemoteOperationForm kind={kind} afterSave={() => setVersion((current) => current + 1)} />}
    <RemoteHistory key={version} returning={kind === "returns"} />
  </div>;
}

const labels: Record<string, string> = {
  placa: "Placa", anio: "Año", estado: "Estado", kilometraje_actual: "Kilometraje",
  monto_garantia: "Garantía", nombre: "Nombre", usuario: "Usuario", id_rol: "Rol",
  id_sucursal: "Sucursal", direccion: "Dirección", telefono: "Teléfono",
  tarifa_dia: "Por día", tarifa_semana: "Por semana", tarifa_mes: "Por mes",
  tipo_combustible: "Tipo de combustible", transmision: "Transmisión", costo_unitario: "Costo unitario",
  id_reserva: "Reserva", fecha_reserva: "Fecha de reserva", fecha_inicio: "Recogida", fecha_fin: "Devolución",
  costo_total: "Total del alquiler", descuento: "Descuento",
  concepto: "Concepto", metodo_pago: "Método", monto: "Monto (Bs.)",
  razon_social: "Razón social", nit: "NIT", limite_credito: "Límite de crédito", plazo_credito: "Plazo",
  nextPickup: "Próxima salida", tipo: "Tipo de incidente", descripcion: "Descripción", ubicacion: "Ubicación", fecha_hora: "Fecha",
  dia_semana: "Día", hora_apertura: "Apertura", hora_cierre: "Cierre", horario_atencion: "Horario de atención",
};

const pendingDefinition = new Set<Module>(["parts", "register", "audit"]);

const pending: Partial<Record<Module, string>> = {
  reservations: "Gestión de reservas y reemplazo de vehículo", handover: "Firma y contrato con validez pendientes", late: "Alertas de devolución", workshop: "Registro de taller e historial",
  incidents: "Evidencia, seguimiento y multas", invoices: "Comprobantes y facturación",
  receivables: "Antigüedad de deuda y bloqueo",
};

function PendingDefinition({ module }: { module: Module }) {
  const { t } = usePreferences();
  return <section className="panel-card stack" role="status">
    <h2>{t(modules[module])}</h2>
    <p className="status">{t("Pendiente de definición")}</p>
    <p className="muted">{t("Este módulo no tiene una tabla en el esquema actual. Se mostrará cuando el backend defina su estructura.")}</p>
  </section>;
}

function ModuleRecords({ session, module }: { session: Session; module: Module }) {
  const { t, error } = usePreferences();
  const load = useCallback(() => getPanelData(session.role, module), [module, session.role]);
  const resource = useResource(load);
  const [editor, setEditor] = useState<{ vehicle?: VehicleRecord }>();
  const [message, setMessage] = useState("");
  const manages = puedeGestionar(session.role, module);

  async function markClean(vehicle: VehicleRecord) {
    try {
      await storeVehicle({ ...vehicle, estado: "disponible" }, "edit");
      setMessage("");
      resource.retry();
    } catch (reason) { setMessage(error(reason)); }
  }

  if (!resource.value || resource.failed) return <ResourceState {...resource} />;
  return <div className="stack">
    {module === "employees" && manages && <EmployeeForm saved={resource.retry} />}
    {module === "fleet" && manages && <button className="button" onClick={() => setEditor({})}>{t("Registrar vehículo")}</button>}
    {editor && <FleetForm key={editor.vehicle?.placa ?? "new"} vehicle={editor.vehicle} finish={() => { setEditor(undefined); resource.retry(); }} />}
    {canAccess(session.role, module, "payment") && <PaymentForm session={session} module={module} refresh={resource.retry} />}
    {(module === "handover" || module === "returns") && manages && <>
      <OperationsDraft kind={module} userId={session.userId} afterSave={resource.retry} />
      <HandoverHistory kind={module} />
    </>}
    {message && <p role="alert" className="error">{message}</p>}
    {resource.value.length ? <div className="record-grid">
      {resource.value.map((record, index) => <article className="panel-card" key={index}>
        <dl className="breakdown">{Object.entries(record).filter(([key, value]) => Object.hasOwn(labels, key) && value !== undefined).map(([key, value]) => <div key={key}><dt>{t(labels[key])}</dt><dd>{key === "nextPickup" ? formatDateTime(readLocalDateTime(String(value))) : t(String(value))}</dd></div>)}</dl>
        {module === "fleet" && (USE_MOCKS || manages) && <FleetDisclosure label={t("Seguros y accesorios")}>
          <FleetDetails vehicleId={(record as VehicleRecord).id_vehiculo} readOnly={!manages} />
        </FleetDisclosure>}
        {module === "fleet" && !USE_MOCKS && manages && <FleetDisclosure label={t("Historial")}>
          <FleetHistory vehicleId={(record as VehicleRecord).id_vehiculo} />
        </FleetDisclosure>}
        {module === "fleet" && !USE_MOCKS && manages && <FleetDisclosure label={t("Documentación y rastreador")}>
          <FleetCompliance vehicleId={(record as VehicleRecord).id_vehiculo} />
        </FleetDisclosure>}
        {module === "fleet" && manages && <button className="button secondary" onClick={() => setEditor({ vehicle: record as VehicleRecord })}>{t("Modificar")}</button>}
        {module === "cleaning" && manages && <button className="button" onClick={() => void markClean(record as VehicleRecord)}>{t("Marcar como limpio")}</button>}
      </article>)}
    </div> : <p className="notice">{t("No hay registros.")}</p>}
    {pending[module] && <p className="notice">{t("Pendientes de integración")} · {t(pending[module])}</p>}
  </div>;
}

function FleetDisclosure({ label, children }: { label: string; children: ReactNode }) {
  const [open, setOpen] = useState(false);
  return <details className="inline-details" onToggle={(event) => setOpen(event.currentTarget.open)}>
    <summary>{label}</summary>
    {open && children}
  </details>;
}
