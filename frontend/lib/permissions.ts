export const roles = {
  owner: "Administrador",
  counter: "Vendedor",
  handover: "Entrega y recepción",
  maintenance: "Mantenimiento",
  billing: "Cajero",
  customer: "Cliente",
} as const;

export type Role = keyof typeof roles;

export const demoRoleIds: Record<Role, number> = {
  owner: 1, billing: 2, counter: 3, handover: 4, maintenance: 5, customer: 6,
};

export const modules = {
  decisions: "Indicadores", employees: "Empleados", branches: "Sucursales y categorías",
  fleet: "Flota", pricing: "Tarifas y extras", clients: "Clientes",
  availability: "Disponibilidad", reservations: "Reservas", handover: "Entrega",
  returns: "Devolución", late: "Alertas de devolución", cleaning: "Limpieza",
  workshop: "Taller", parts: "Repuestos", incidents: "Incidentes",
  billing: "Pagos y garantías", invoices: "Facturas", receivables: "Cuentas por cobrar",
  register: "Cierre de caja", reports: "Reportes", audit: "Bitácora",
} as const;

export type Module = keyof typeof modules;
type Matrix = Partial<Record<Module, readonly string[]>>;

const read = ["read"] as const;
const owner: Matrix = {
  decisions: read, employees: ["read", "create", "assign"], branches: ["read", "edit"],
  fleet: ["read", "create", "edit", "documents", "transfer", "history"],
  pricing: ["read", "edit", "discount"], clients: ["read", "create", "edit", "block", "credit", "license"],
  availability: read, reservations: ["read", "create", "edit", "extend", "cancel", "replace", "notify"],
  handover: ["read", "record", "payment"], returns: ["read", "record"], late: read,
  cleaning: ["read", "complete"], workshop: ["read", "schedule", "record", "review", "history"],
  parts: ["read", "edit"], incidents: ["read", "report", "follow", "fine", "alerts"],
  billing: ["read", "payment", "guarantee", "refund", "discount", "fine"],
  invoices: ["read", "issue"], receivables: ["read", "block"], register: ["read", "close"],
  reports: ["read", "export"], audit: read,
};

export const permissions: Record<Role, Matrix> = {
  owner,
  counter: {
    clients: ["read", "create", "edit", "license"], availability: read,
    reservations: ["read", "create", "edit", "extend", "cancel", "replace", "notify"],
    billing: ["read", "payment", "guarantee"], incidents: ["read", "report"],
  },
  handover: { handover: ["read", "record", "payment"], returns: ["read", "record"], late: read },
  maintenance: { cleaning: ["read", "complete"], workshop: ["read", "schedule", "record", "review", "history", "alerts"], parts: ["read", "edit"] },
  billing: {
    billing: ["read", "payment", "guarantee", "refund", "discount", "fine"],
    invoices: ["read", "issue"], receivables: ["read", "block"], register: ["read", "close"],
  },
  customer: {},
};

const roleAliases: Record<string, Role> = {
  administrador: "owner", dueno: "owner", vendedor: "counter", mostrador: "counter",
  "entrega y recepcion": "handover", mantenimiento: "maintenance",
  cajero: "billing", cobros: "billing", cliente: "customer",
};

export function identifyRole(name: string): Role | undefined {
  const key = name.trim().normalize("NFD").replace(/\p{Diacritic}/gu, "").toLowerCase();
  return Object.hasOwn(roleAliases, key) ? roleAliases[key] : undefined;
}

export function canAccess(role: Role, module: Module, action = "read") {
  return permissions[role][module]?.includes(action) ?? false;
}

export function canEnterArea(role: Role, area: "customer" | "staff") {
  return area === "customer" ? role === "customer" : Object.keys(permissions[role]).length > 0;
}

export function isModule(value: string): value is Module {
  return Object.hasOwn(modules, value);
}
