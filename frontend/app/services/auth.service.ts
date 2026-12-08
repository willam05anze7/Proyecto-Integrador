import type {
  CustomerRegistration,
  EmployeeChanges,
  LoginCredentials,
  ManagedUser,
  NewUser,
  UserCatalogOption,
  UserProfile,
} from "../models/auth";
import { isUserProfile } from "../../lib/web-auth";
import type { AuditEvent } from "../models/audit";

const API_BASE_URL = (process.env.NEXT_PUBLIC_API_URL ?? "http://localhost:8000")
  .replace(/\/+$/, "");

export class AuthApiError extends Error {
  constructor(message: string, readonly status: number, readonly payload?: unknown) {
    super(message);
    this.name = "AuthApiError";
  }
}

function isManagedUser(value: unknown): value is ManagedUser {
  if (typeof value !== "object" || value === null) return false;
  const user = value as Record<string, unknown>;
  return (
    typeof user.id_usuario === "number" &&
    typeof user.nombre === "string" &&
    typeof user.usuario === "string" &&
    (user.email === null || typeof user.email === "string") &&
    typeof user.estado === "string" &&
    typeof user.id_rol === "number" &&
    typeof user.id_sucursal === "number" &&
    typeof user.rol === "string" &&
    typeof user.sucursal === "string"
  );
}

function isCatalogOption(value: unknown): value is UserCatalogOption {
  if (typeof value !== "object" || value === null) return false;
  const option = value as Record<string, unknown>;
  return typeof option.id === "number" && typeof option.nombre === "string";
}

export async function requestApi(path: string, init?: RequestInit): Promise<unknown> {
  return requestJson(`${API_BASE_URL}/api/v1${path}`, init);
}

export async function requestJson(url: string, init?: RequestInit): Promise<unknown> {
  let response: Response;
  const headers = new Headers(init?.headers);
  const isFormData = typeof FormData !== "undefined" && init?.body instanceof FormData;
  if (!isFormData && !headers.has("Content-Type")) {
    headers.set("Content-Type", "application/json");
  }

  try {
    response = await fetch(url, {
      ...init,
      credentials: "include",
      headers,
    });
  } catch (error) {
    if (error instanceof TypeError) {
      throw new AuthApiError(
        "No se pudo conectar con el backend. Comprueba que FastAPI esté iniciado.",
        0,
      );
    }
    throw error;
  }

  let payload: unknown;
  if (response.status === 204) return undefined;
  try {
    payload = await response.json();
  } catch {
    throw new AuthApiError("El backend devolvió una respuesta inválida.", response.status);
  }

  if (!response.ok) {
    const detail =
      typeof payload === "object" &&
      payload !== null &&
      "detail" in payload &&
      typeof payload.detail === "string"
        ? payload.detail
        : "No se pudo completar la solicitud.";
    throw new AuthApiError(detail, response.status, payload);
  }

  return payload;
}

export async function login(credentials: LoginCredentials): Promise<UserProfile> {
  const payload = await requestJson("/api/auth/login", {
    method: "POST",
    body: JSON.stringify(credentials),
  });

  if (typeof payload !== "object" || payload === null || !("user" in payload) || !isUserProfile(payload.user)) {
    throw new AuthApiError("El backend no devolvió un perfil de usuario válido.", 502);
  }

  return payload.user;
}

export async function getCurrentUser(): Promise<UserProfile> {
  const payload = await requestJson("/api/auth/me", { method: "GET", cache: "no-store" });
  if (!isUserProfile(payload)) {
    throw new AuthApiError("El backend no devolvió un perfil de usuario válido.", 502);
  }
  return payload;
}

export async function logout(): Promise<void> {
  await requestJson("/api/auth/logout", { method: "POST" });
}

export async function recoverPassword(email: string): Promise<void> {
  await requestJson("/api/auth/recover", { method: "POST", body: JSON.stringify({ email }) });
}

export async function resetPassword(token_hash: string, password: string): Promise<void> {
  await requestJson("/api/auth/reset-password", { method: "POST", body: JSON.stringify({ token_hash, password }) });
}

export async function recordSessionActivity(): Promise<void> {
  await requestJson("/api/auth/activity", { method: "POST" });
}

export async function listAuditEvents(filters: URLSearchParams): Promise<AuditEvent[]> {
  const payload = await requestJson(`/api/audit-events?${filters}`, { cache: "no-store" });
  if (!Array.isArray(payload) || payload.some((event) => typeof event?.id !== "string")) {
    throw new AuthApiError("La bitácora devolvió una respuesta inválida.", 502);
  }
  return payload as AuditEvent[];
}

export async function getUserManagementOptions(): Promise<{
  roles: UserCatalogOption[];
  sucursales: UserCatalogOption[];
}> {
  const payload = await requestJson("/api/users/options", { cache: "no-store" });
  if (
    typeof payload !== "object" ||
    payload === null ||
    !("roles" in payload) ||
    !("sucursales" in payload) ||
    !Array.isArray(payload.roles) ||
    !payload.roles.every(isCatalogOption) ||
    !Array.isArray(payload.sucursales) ||
    !payload.sucursales.every(isCatalogOption)
  ) {
    throw new AuthApiError("El backend devolvió catálogos de usuarios inválidos.", 502);
  }
  return { roles: payload.roles, sucursales: payload.sucursales };
}

export async function listManagedUsers(search = "", offset = 0, limit = 100): Promise<ManagedUser[]> {
  const params = new URLSearchParams({ q: search, offset: String(offset), limit: String(limit) });
  const payload = await requestJson(`/api/users?${params}`, { cache: "no-store" });
  if (!Array.isArray(payload) || !payload.every(isManagedUser)) {
    throw new AuthApiError("El backend devolvió una lista de usuarios inválida.", 502);
  }
  return payload;
}

export async function registerCustomer(data: CustomerRegistration): Promise<void> {
  await requestJson("/api/auth/register", { method: "POST", body: JSON.stringify(data) });
}

export async function acceptInvitation(token_hash: string, password: string): Promise<void> {
  await requestJson("/api/auth/accept-invitation", {
    method: "POST", body: JSON.stringify({ token_hash, password }),
  });
}

async function employeeRequest(path: string, method: "GET" | "POST" | "PATCH", body?: object) {
  const payload = await requestJson(`/api/users${path}`, {
    method, cache: "no-store", body: body && JSON.stringify(body),
  });
  if (!isManagedUser(payload)) throw new AuthApiError("El backend devolvió un empleado inválido.", 502);
  return payload;
}

export function createManagedUser(user: NewUser) {
  return employeeRequest("", "POST", user);
}

export function getManagedUser(id: number) {
  return employeeRequest(`/${id}`, "GET");
}

export function updateManagedUser(id: number, data: EmployeeChanges) {
  return employeeRequest(`/${id}`, "PATCH", data);
}

export function updateEmployeeStatus(id: number, estado: "activo" | "inactivo") {
  return employeeRequest(`/${id}/status`, "PATCH", { estado });
}
