"use client";

import Link from "next/link";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { useEffect, type ReactNode } from "react";
import type { Session } from "../../app/services/session.service";
import { USE_MOCKS } from "../../app/services/catalog.service";
import { canAccess, canEnterArea, type Module } from "../../lib/permissions";
import { usePreferences } from "./preferences";
import { useSession } from "./site-shell";

export function Access({ area, module, availableInRealMode = false, children }: {
  area: "customer" | "staff"; module?: Module; availableInRealMode?: boolean; children: (session: Session) => ReactNode;
}) {
  const { pending, session, failed } = useSession();
  const path = usePathname();
  const search = useSearchParams().toString();
  const router = useRouter();
  const { t } = usePreferences();

  useEffect(() => {
    if (pending || session || failed) return;
    const redirect = path + (search ? `?${search}` : "");
    router.replace(`/login?${new URLSearchParams({ redirect })}`);
  }, [pending, session, failed, path, search, router]);

  if (failed) return <main className="container page">
    <p role="alert">{t("No se pudo verificar la sesión. Intenta más tarde.")}</p>
    <button className="button secondary" onClick={() => window.dispatchEvent(new Event("auto-card.session-change"))}>{t("Reintentar")}</button>
  </main>;
  if (!session || pending) return <main className="container page"><p role="status">{t("Cargando…")}</p></main>;
  const authorized = canEnterArea(session.role, area) && (!module || canAccess(session.role, module));
  if (!authorized) return <Denied />;
  if (!USE_MOCKS && area === "customer" && !availableInRealMode) {
    return <main className="container page">
      <h1>{session.name}</h1>
      <p className="notice" role="status">{t("Pendientes de integración")}</p>
    </main>;
  }
  return children(session);
}

export function Denied() {
  const { t } = usePreferences();
  return <main className="container page"><h1>{t("Acceso denegado")}</h1><Link href="/catalogo">{t("Ver catálogo")}</Link></main>;
}
