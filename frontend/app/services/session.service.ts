import { DEMO_RULES, HOUR_IN_MILLISECONDS, ROLE_COOKIE, ROLE_COOKIE_MAX_AGE } from "../../lib/constants";
import { demoRoleIds, roles, type Role } from "../../lib/permissions";
import { profileRole } from "../../lib/web-auth";
import type { UserProfile } from "../models/auth";
import { AuthApiError, getCurrentUser, login, logout, recoverPassword } from "./auth.service";
import { clearStored, readStored, saveStored } from "./browser-storage";
import { USE_MOCKS } from "./catalog.service";
import { saveClient } from "./rental.service";

export type Session = { name: string; role: Role; userId: number; clientId?: number };
type DemoAccount = { usuario: string; nombre: string; password: string; id_cliente: number };
const sessionKey = "auto-card.session";
const accountKey = "auto-card.accounts";
const attemptKey = "auto-card.attempts";
const minute = HOUR_IN_MILLISECONDS / 60;

function writeRoleCookie(role: Role) {
  if (typeof document === "undefined") return;
  document.cookie = `${ROLE_COOKIE}=${role}; Path=/; Max-Age=${ROLE_COOKIE_MAX_AGE}; SameSite=Lax`;
}

function clearRoleCookie() {
  if (typeof document === "undefined") return;
  document.cookie = `${ROLE_COOKIE}=; Path=/; Max-Age=0; SameSite=Lax`;
}

function saveSession(session: Session, remember: boolean) {
  const item = JSON.stringify({ ...session, lastActivity: Date.now() });
  clearStored(sessionKey);
  window.sessionStorage.removeItem(sessionKey);
  const storage = remember ? window.localStorage : window.sessionStorage;
  storage.setItem(sessionKey, item);
  writeRoleCookie(session.role);
  return session;
}

export async function getSession(): Promise<Session | undefined> {
  if (!USE_MOCKS) {
    try {
      return sessionFromProfile(await getCurrentUser());
    } catch (error) {
      if (error instanceof AuthApiError && [401, 403].includes(error.status)) return undefined;
      throw error;
    }
  }
  const temporary = window.sessionStorage.getItem(sessionKey);
  const stored = temporary ?? window.localStorage.getItem(sessionKey);
  if (!stored) { clearRoleCookie(); return undefined; }
  const { lastActivity, ...session } = JSON.parse(stored) as Session & { lastActivity: number };
  if (Date.now() - lastActivity >= DEMO_RULES.inactivityMinutes * minute) {
    await signOut();
    return undefined;
  }
  return saveSession(session, !temporary);
}

function sessionFromProfile(profile: UserProfile): Session {
  const role = profileRole(profile);
  if (!role) throw new Error("profileUnavailable");
  return {
    name: profile.nombre,
    role,
    userId: profile.id_perfil,
    clientId: profile.tipo_perfil === "cliente" ? profile.id_perfil : undefined,
  };
}

export async function signOut() {
  if (!USE_MOCKS) return logout();
  clearStored(sessionKey);
  window.sessionStorage.removeItem(sessionKey);
  clearRoleCookie();
}

export async function enterDemo(role: Role) {
  if (!USE_MOCKS) throw new Error("servicePending");
  return saveSession({ name: roles[role], role, userId: demoRoleIds[role], clientId: role === "customer" ? 1 : undefined }, false);
}

async function passwordDigest(password: string) {
  const bytes = new TextEncoder().encode(password);
  const digest = await crypto.subtle.digest("SHA-256", bytes);
  return Array.from(new Uint8Array(digest)).join(".");
}

export async function createAccount(input: { name: string; username: string; password: string }) {
  if (!USE_MOCKS) throw new Error("servicePending");
  const accounts = readStored<DemoAccount[]>(accountKey, []);
  if (accounts.some(({ usuario }) => usuario === input.username)) throw new Error("duplicateAccount");
  const [first, ...last] = input.name.trim().split(/\s+/);
  const clientId = await saveClient({
    id_cliente: 0, tipo_documento: "CI", numero_documento: `DEMO-${Date.now()}`,
    nombre: first || input.username, apellido: last.join(" "), telefono: "",
    email: `${input.username}@demo.local`, password: "", fecha_nacimiento: "", tipo_cliente: "persona",
    numero_licencia: "", vencimiento_licencia: "", estado: "activo", limite_credito: null,
    plazo_credito: null, auth_user_id: null,
  });
  const password = await passwordDigest(input.password);
  saveStored(accountKey, [...accounts, { usuario: input.username, nombre: input.name, password, id_cliente: clientId }]);
  return saveSession({ name: input.name, userId: clientId + Object.keys(roles).length, clientId, role: "customer" }, false);
}

export async function requestPasswordRecovery(identifier: string) {
  if (!identifier.trim()) throw new Error("missingEmail");
  if (!USE_MOCKS) await recoverPassword(identifier.trim());
}

export async function signIn(input: { username: string; password: string; remember: boolean }) {
  if (!USE_MOCKS) {
    try {
      return sessionFromProfile(await login({ email: input.username, password: input.password }));
    } catch (error) {
      if (!(error instanceof AuthApiError)) throw error;
      if (error.status === 401) throw new Error("invalidEmailCredentials");
      if (error.status === 403) throw new Error("profileUnavailable");
      if (error.status === 422) throw new Error("invalidLoginInput");
      if (error.status === 429) throw new Error("loginRateLimited");
      throw new Error("authUnavailable");
    }
  }
  const attempts = readStored<Record<string, { failures: number; until: number }>>(attemptKey, {});
  const previous = Object.hasOwn(attempts, input.username) ? attempts[input.username] : undefined;
  if (previous && previous.until > Date.now()) throw new Error("accountLocked");
  const digest = await passwordDigest(input.password);
  const account = readStored<DemoAccount[]>(accountKey, []).find(({ usuario, password }) => usuario === input.username && password === digest);
  if (!account) {
    const failures = (previous?.until ? 0 : previous?.failures ?? 0) + 1;
    const locked = failures >= DEMO_RULES.failedAttempts;
    saveStored(attemptKey, { ...attempts, [input.username]: { failures, until: locked ? Date.now() + DEMO_RULES.lockMinutes * minute : 0 } });
    throw new Error(locked ? "accountLocked" : "invalidCredentials");
  }
  delete attempts[input.username];
  saveStored(attemptKey, attempts);
  return saveSession({ name: account.nombre, userId: account.id_cliente + Object.keys(roles).length, clientId: account.id_cliente, role: "customer" }, input.remember);
}
