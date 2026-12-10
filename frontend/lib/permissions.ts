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

/** Un grupo equivale a una fila de la matriz. Cada módulo hereda el permiso del grupo. */
export const groups = {
  reservas: ["reservations", "availability"],
  entrega: ["handover", "returns", "late"],
  limpieza: ["cleaning"],
  clientes: ["clients"],
  pagos: ["billing", "invoices"],
  caja: ["receivables", "register"],
  flota: ["fleet"],
  tarifas: ["pricing"],
  taller: ["workshop", "parts"],
  incidentes: ["incidents"],
  reportes: ["reports", "audit", "decisions"],
  empleados: ["employees", "branches"],
} as const satisfies Record<string, readonly Module[]>;

export type Group = keyof typeof groups;
export type Access = "gestiona" | "consulta";

/**
 * Matriz definitiva rol → grupo → gestiona | consulta.
 * Controla la presentación. FastAPI autoriza cada operación real.
 */
export const matrix: Record<Role, Partial<Record<Group, Access>>> = {
  owner: {
    reservas: "gestiona", clientes: "gestiona", flota: "gestiona", tarifas: "gestiona",
    incidentes: "gestiona", reportes: "gestiona", empleados: "gestiona",
    entrega: "consulta", limpieza: "consulta", pagos: "consulta", caja: "consulta", taller: "consulta",
  },
  counter: {
    reservas: "gestiona", clientes: "gestiona", pagos: "gestiona",
    flota: "consulta", tarifas: "consulta",
  },
  handover: {
    entrega: "gestiona", limpieza: "gestiona",
    reservas: "consulta", clientes: "consulta", flota: "consulta",
  },
  maintenance: {
    taller: "gestiona", incidentes: "gestiona", flota: "consulta",
  },
  billing: {
    pagos: "gestiona", caja: "gestiona",
    reservas: "consulta", entrega: "consulta", clientes: "consulta", incidentes: "consulta",
    tarifas: "consulta",
  },
  customer: {},
};

/** Acciones finas que ya usan las pantallas. `gestiona` las habilita todas; `consulta` solo `read`. */
const moduleActions: Record<Module, readonly string[]> = {
  decisions: ["read"],
  employees: ["read", "create", "assign", "edit", "status"],
  branches: ["read", "edit"],
  fleet: ["read", "create", "edit", "documents", "transfer", "history"],
  pricing: ["read", "edit", "discount", "request_discount", "approve_discount"],
  clients: ["read", "create", "edit", "block", "credit", "license"],
  availability: ["read"],
  reservations: ["read", "create", "edit", "extend", "cancel", "replace", "notify"],
  handover: ["read", "record", "payment"],
  returns: ["read", "record"],
  late: ["read"],
  cleaning: ["read", "complete"],
  workshop: ["read", "schedule", "record", "review", "history", "alerts"],
  parts: ["read", "edit"],
  incidents: ["read", "report", "follow", "fine", "alerts"],
  billing: ["read", "payment", "guarantee", "refund", "discount", "fine"],
  invoices: ["read", "issue"],
  receivables: ["read", "block"],
  register: ["read", "close"],
  reports: ["read", "export"],
  audit: ["read"],
};

const groupOf = Object.fromEntries(
  (Object.entries(groups) as [Group, readonly Module[]][]).flatMap(([group, list]) =>
    list.map((module): [Module, Group] => [module, group]),
  ),
) as Record<Module, Group>;

export function accessLevel(role: Role, module: Module): Access | "none" {
  if (process.env.NEXT_PUBLIC_USE_MOCKS === "false") {
    if (module === "incidents") {
      if (role === "maintenance") return "consulta";
      return role === "owner" || role === "counter" || role === "billing" ? "gestiona" : "none";
    }
    if (module === "billing") {
      if (role === "owner") return "consulta";
      return ["billing", "counter", "handover"].includes(role) ? "gestiona" : "none";
    }
    if (module === "invoices" || module === "receivables" || module === "register") {
      return role === "billing" ? "gestiona" : role === "owner" ? "consulta" : "none";
    }
    if (module === "cleaning") return role === "maintenance" ? "gestiona" : role === "owner" ? "consulta" : "none";
    if (module === "handover" || module === "returns" || module === "late") {
      return role === "handover" ? "gestiona" : role === "owner" ? "consulta" : "none";
    }
  }
  return matrix[role][groupOf[module]] ?? "none";
}

export function puedeGestionar(role: Role, module: Module) {
  return accessLevel(role, module) === "gestiona";
}

export function canAccess(role: Role, module: Module, action = "read") {
  if (process.env.NEXT_PUBLIC_USE_MOCKS === "false" && module === "incidents") {
    if (action === "report") return role === "counter";
    if (action === "fine") return role === "owner" || role === "billing";
    if (action === "follow") return role === "owner";
    return action === "read" && accessLevel(role, module) !== "none";
  }
  if (process.env.NEXT_PUBLIC_USE_MOCKS === "false" && module === "billing") {
    if (action === "read") return accessLevel(role, module) !== "none";
    if (action === "payment") return role === "billing" || role === "counter" || role === "handover";
    if (action === "guarantee") return role === "billing" || role === "counter";
    return false;
  }
  if (process.env.NEXT_PUBLIC_USE_MOCKS === "false" && module === "handover" && action === "payment") return false;
  const level = accessLevel(role, module);
  if (level === "none") return false;
  if (module === "pricing") {
    if (role === "owner") return moduleActions.pricing.includes(action);
    if (role === "counter") return action === "read" || action === "request_discount";
    if (role === "billing") return ["read", "discount", "request_discount"].includes(action);
    return action === "read";
  }
  if (level === "consulta") return action === "read";
  return moduleActions[module].includes(action);
}

const roleAliases: Record<string, Role> = {
  administrador: "owner", dueno: "owner", vendedor: "counter", mostrador: "counter",
  "entrega y recepcion": "handover", mantenimiento: "maintenance",
  cajero: "billing", cobros: "billing", cliente: "customer",
};

export function identifyRole(name: string): Role | undefined {
  const key = name.trim().normalize("NFD").replace(/\p{Diacritic}/gu, "").toLowerCase();
  return Object.hasOwn(roleAliases, key) ? roleAliases[key] : undefined;
}

export function canEnterArea(role: Role, area: "customer" | "staff") {
  return area === "customer" ? role === "customer" : Object.keys(matrix[role]).length > 0;
}

export function isModule(value: string): value is Module {
  return Object.hasOwn(modules, value);
}

/** Vista derivada de la matriz, compatible con el código y las pruebas anteriores. */
export const permissions: Record<Role, Partial<Record<Module, readonly string[]>>> = Object.fromEntries(
  (Object.keys(roles) as Role[]).map((role) => [
    role,
    Object.fromEntries(
      (Object.keys(modules) as Module[])
        .filter((module) => accessLevel(role, module) !== "none")
        .map((module) => [module, accessLevel(role, module) === "gestiona" ? moduleActions[module] : ["read"]]),
    ),
  ]),
) as Record<Role, Partial<Record<Module, readonly string[]>>>;
