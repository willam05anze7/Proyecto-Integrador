import type { UserProfile } from "../app/models/auth";
import { identifyRole, type Role } from "./permissions";

export const WEB_SESSION_COOKIE = "autoruta_session";

export function isUserProfile(value: unknown): value is UserProfile {
  if (typeof value !== "object" || value === null) return false;
  const profile = value as Record<string, unknown>;
  return (
    typeof profile.id_perfil === "number" &&
    typeof profile.nombre === "string" &&
    typeof profile.email === "string" &&
    typeof profile.estado === "string" &&
    (
      (profile.tipo_perfil === "cliente" && profile.rol === null && profile.sucursal === null) ||
      (profile.tipo_perfil === "empleado" && typeof profile.rol === "string" && typeof profile.sucursal === "string")
    )
  );
}

export function profileRole(profile: UserProfile): Role | undefined {
  if (profile.tipo_perfil === "cliente") return "customer";
  const role = identifyRole(profile.rol ?? "");
  return role === "customer" ? undefined : role;
}
