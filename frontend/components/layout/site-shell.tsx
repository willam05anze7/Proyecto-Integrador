"use client";

import Image from "next/image";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { useEffect, useState, type ReactNode } from "react";
import { DEMO_RULES, APP_NAME } from "../../lib/constants";
import { getSession, signOut, type Session } from "../../app/services/session.service";
import { AuthApiError, recordSessionActivity } from "../../app/services/auth.service";
import { USE_MOCKS } from "../../app/services/catalog.service";
import { usePreferences } from "./preferences";
import { NotificationBell } from "./notification-bell";
import { Icon } from "../ui/icon";

export function useSession() {
  const path = usePathname();
  const [state, setState] = useState<{ pending: boolean; session?: Session; failed?: boolean }>({ pending: true });
  useEffect(() => {
    let current = true;
    function refresh() {
      void getSession().then(
        (session) => { if (current) setState({ pending: false, session }); },
        () => { if (current) setState((previous) => ({ ...previous, pending: false, failed: true })); },
      );
    }
    refresh();
    window.addEventListener("auto-card.session-change", refresh);
    return () => { current = false; window.removeEventListener("auto-card.session-change", refresh); };
  }, [path]);
  return state;
}

export function SiteShell({ children }: { children: ReactNode }) {
  const { language, setLanguage, theme, toggleTheme, t, error } = usePreferences();
  const path = usePathname();
  const isLoginPage = path === "/login";
  const { session } = useSession();
  const [message, setMessage] = useState("");
  const router = useRouter();

  useEffect(() => {
    if (USE_MOCKS || !session) return;
    let active = true;
    let requestPending = false;
    function expire() {
      if (!active) return;
      const area = path.split("/")[1];
      if (["panel", "reservar", "mis-reservas", "mi-perfil"].includes(area)) {
        router.replace("/login?expired=1");
      } else {
        window.dispatchEvent(new Event("auto-card.session-change"));
      }
    }
    async function sendActivity(event: Event) {
      if (!event.isTrusted || document.visibilityState !== "visible" || requestPending) return;
      if (event instanceof KeyboardEvent && event.repeat) return;
      requestPending = true;
      try {
        await recordSessionActivity();
      } catch (reason) {
        if (reason instanceof AuthApiError && [401, 403].includes(reason.status)) expire();
      } finally {
        requestPending = false;
      }
    }
    async function checkSession() {
      if (document.visibilityState === "visible") {
        try {
          if (!await getSession()) expire();
        } catch {
          // Network errors and an in-progress rotation can be retried on the next request.
        }
      }
    }
    const timer = window.setInterval(() => void checkSession(), 60_000);
    document.addEventListener("visibilitychange", checkSession);
    window.addEventListener("pointerdown", sendActivity);
    window.addEventListener("keydown", sendActivity);
    return () => {
      active = false;
      window.clearInterval(timer);
      document.removeEventListener("visibilitychange", checkSession);
      window.removeEventListener("pointerdown", sendActivity);
      window.removeEventListener("keydown", sendActivity);
    };
  }, [session, path, router]);

  useEffect(() => {
    if (!USE_MOCKS || !session) return;
    const interval = 15_000;
    let activity = Date.now();
    let refreshed = activity;
    const inactivity = DEMO_RULES.inactivityMinutes * 60_000;
    function recordActivity() { activity = Date.now(); }
    const timer = window.setInterval(() => {
      if (Date.now() - activity >= inactivity) {
        void signOut().then(() => {
          window.dispatchEvent(new Event("auto-card.session-change"));
          router.replace("/login?expired=1");
        }).catch((reason: unknown) => setMessage(error(reason)));
        return;
      }
      if (activity > refreshed) {
        refreshed = activity;
        void getSession().catch(() => undefined);
      }
    }, interval);
    window.addEventListener("pointerdown", recordActivity);
    window.addEventListener("keydown", recordActivity);
    return () => {
      window.clearInterval(timer);
      window.removeEventListener("pointerdown", recordActivity);
      window.removeEventListener("keydown", recordActivity);
    };
  }, [session, router, error]);

  async function leave() {
    try {
      await signOut();
      window.dispatchEvent(new Event("auto-card.session-change"));
      router.replace("/");
    } catch (reason) {
      setMessage(error(reason));
    }
  }

  return <>
    <header className={`site-header${isLoginPage ? " login-site-header" : ""}`}>
      <div className="container header-content">
        <Link href="/" className="brand">
          <Image
            className="brand-logo"
            src={theme === "dark" ? "/images/global-car-logo-dark.jpg" : "/images/global-car-logo-light.jpg"}
            alt=""
            width={76}
            height={76}
          />
          AutoCar
        </Link>
        <nav aria-label={t("Navegación principal")}>
          <Link href="/catalogo" aria-current={path.startsWith("/catalogo") ? "page" : undefined}><Icon name="car" size={18} /> {t("Catálogo")}</Link>
          {session?.role === "customer" && <>
            <Link href="/mis-reservas" aria-current={path.startsWith("/mis-reservas") ? "page" : undefined}><Icon name="calendarCheck" size={18} /> {t("Mis reservas")}</Link>
            <Link href="/mi-perfil" aria-current={path.startsWith("/mi-perfil") ? "page" : undefined}><Icon name="user" size={18} /> {t("Mi perfil")}</Link>
          </>}
          {session && session.role !== "customer" && <Link href="/panel" aria-current={path.startsWith("/panel") ? "page" : undefined}><Icon name="dashboard" size={18} /> {t("Panel")}</Link>}
        </nav>
        <div className="header-actions">
          {!USE_MOCKS && session && <NotificationBell key={`${session.role}:${session.userId}`} />}
          <select aria-label={t("Idioma")} value={language} onChange={(event) => setLanguage(event.target.value === "en" ? "en" : "es")}>
            <option value="es">ES</option><option value="en">EN</option>
          </select>
          <button className="theme-button" aria-label={t("Cambiar tema")} aria-pressed={theme === "dark"} onClick={toggleTheme}><Icon name={theme === "dark" ? "sun" : "moon"} /></button>
          {session ? <button className="button secondary" onClick={() => void leave()}><Icon name="logout" size={18} />{t("Cerrar sesión")}</button>
            : <Link href="/login" className="button secondary"><Icon name="login" size={18} />{t("Iniciar sesión")}</Link>}
        </div>
      </div>
      {message && <p className="container error" role="alert">{message}</p>}
    </header>
    {children}
    <footer className="site-footer"><div className="container footer-content"><strong>{APP_NAME}</strong><Link href="/catalogo">{t("Catálogo")}</Link>
      {USE_MOCKS && <span>{t("Datos y fotos de demostración")}</span>}</div></footer>
  </>;
}
