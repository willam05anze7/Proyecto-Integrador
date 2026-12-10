import type { IconName } from "../components/ui/icon";
import type { Module, Role } from "./permissions";

/** Presentación del panel: ícono, descripción corta y sección de cada módulo. */
export const moduleMeta: Record<Module, { icon: IconName; description: string }> = {
  decisions: { icon: "chart", description: "Ocupación, ingresos y alertas del negocio." },
  employees: { icon: "users", description: "Cuentas del personal, roles y sucursales." },
  branches: { icon: "building", description: "Sucursales, horarios, teléfonos y categorías." },
  fleet: { icon: "car", description: "Vehículos, documentos, seguros y traslados." },
  pricing: { icon: "tag", description: "Tarifas, temporadas, extras y descuentos." },
  clients: { icon: "idCard", description: "Clientes, licencias y crédito empresarial." },
  availability: { icon: "calendar", description: "Vehículos libres por fecha y sucursal." },
  reservations: { icon: "calendarCheck", description: "Crear, modificar y confirmar reservas." },
  handover: { icon: "key", description: "Contrato, fotos y firma al entregar el vehículo." },
  returns: { icon: "undo", description: "Acta de devolución, combustible y daños." },
  late: { icon: "alarm", description: "Alquileres con la devolución vencida." },
  cleaning: { icon: "sparkles", description: "Vehículos pendientes de limpieza." },
  workshop: { icon: "wrench", description: "Mantenimientos programados y del taller." },
  parts: { icon: "box", description: "Repuestos usados en el taller." },
  incidents: { icon: "alert", description: "Choques, multas y otros incidentes." },
  billing: { icon: "wallet", description: "Adelanto, garantía y cierre del alquiler." },
  invoices: { icon: "file", description: "Facturas emitidas a clientes y empresas." },
  receivables: { icon: "receipt", description: "Saldos a crédito de empresas." },
  register: { icon: "register", description: "Cuadre de caja del turno." },
  reports: { icon: "report", description: "Reportes exportables del período." },
  audit: { icon: "history", description: "Registro de todas las operaciones." },
};

export const panelSections: { title: string; modules: Module[] }[] = [
  { title: "Resumen", modules: ["decisions", "reports"] },
  { title: "Reservas y clientes", modules: ["reservations", "availability", "clients"] },
  { title: "Operación", modules: ["handover", "returns", "late", "cleaning"] },
  { title: "Caja", modules: ["billing", "invoices", "receivables", "register"] },
  { title: "Flota y taller", modules: ["fleet", "workshop", "parts", "incidents"] },
  { title: "Administración", modules: ["pricing", "branches", "employees", "audit"] },
];

export const roleIcon: Record<Role, IconName> = {
  owner: "shieldCheck", counter: "calendarCheck", handover: "key", maintenance: "wrench", billing: "wallet", customer: "user",
};

/** Lo que cada rol hace a diario: se muestra como guía en la portada del panel. */
export const roleGuide: Record<Role, string> = {
  owner: "Supervisa indicadores, flota, tarifas y personal, y autoriza excepciones.",
  counter: "Atiende al cliente: consulta disponibilidad y registra reservas.",
  handover: "Entrega y recibe los vehículos con contrato, fotos y firma.",
  maintenance: "Gestiona el taller, los repuestos y la limpieza de los vehículos.",
  billing: "Cobra adelantos y garantías, cierra alquileres y cuadra la caja.",
  customer: "",
};
