"use client";

import Link from "next/link";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { useEffect, type ReactNode } from "react";
import type { Session } from "../../app/services/session.service";
import { canAccess, canEnterArea, type Module } from "../../lib/permissions";
import { usePreferences } from "./preferences";
import { useSession } from "./site-shell";

export function Access({ area, module, children }: {
  area: "customer" | "staff"; module?: Module; children: (session: Session) => ReactNode;
}) {
  const { pending, session } = useSession();
  const path = usePathname();
  const search = useSearchParams().toString();
  const router = useRouter();
  const { t } = usePreferences();

  useEffect(() => {
    if (pending || session) return;
    const redirect = path + (search ? `?${search}` : "");
    router.replace(`/login?${new URLSearchParams({ redirect })}`);
  }, [pending, session, path, search, router]);

  if (!session || pending) return <main className="container page"><p role="status">{t("Cargando…")}</p></main>;
  const authorized = canEnterArea(session.role, area) && (!module || canAccess(session.role, module));
  return authorized ? children(session) : <Denied />;
}

export function Denied() {
  const { t } = usePreferences();
  return <main className="container page"><h1>{t("Acceso denegado")}</h1><Link href="/catalogo">{t("Ver catálogo")}</Link></main>;
}
