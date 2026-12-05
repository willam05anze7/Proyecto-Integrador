"use client";

import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { useState, type FormEvent } from "react";
import { USE_MOCKS } from "../../app/services/catalog.service";
import { createAccount, signIn } from "../../app/services/session.service";
import { DemoAccess } from "./demo-access";
import { safeRedirect } from "../../lib/navigation";

import { usePreferences } from "./preferences";

export function AuthForm({ mode }: { mode: "login" | "register" }) {
  const registration = mode === "register";
  const { t, error } = usePreferences();
  const router = useRouter();
  const params = useSearchParams();
  const redirect = safeRedirect(params.get("redirect") ?? undefined);
  const suffix = redirect ? `?${new URLSearchParams({ redirect })}` : "";
  const [passwordVisible, setPasswordVisible] = useState(false);
  const [recovery, showRecovery] = useState(false);
  const [message, setMessage] = useState("");
  const [busy, setBusy] = useState(false);

  function finish(path: string) {
    window.dispatchEvent(new Event("auto-card.session-change"));
    router.replace(path);
  }

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const data = new FormData(event.currentTarget);
    const username = String(data.get("username") ?? "").trim();
    const password = String(data.get("password") ?? "");
    setBusy(true);
    setMessage("");
    try {
      if (registration) {
        if (password !== data.get("confirmation")) throw new Error("passwordsDiffer");
        await createAccount({ username, password, name: String(data.get("name") ?? "").trim() });
      } else await signIn({ username, password, remember: data.has("remember") });
      finish(redirect ?? (registration || USE_MOCKS ? "/catalogo" : "/panel"));
    } catch (reason) {
      setMessage(error(reason));
      setBusy(false);
    }
  }

  return <main className={`container auth-layout${registration ? "" : " login-layout"}`}>
    <section className="auth-art" aria-hidden="true" />
    <div className={`panel-card auth-card${registration ? "" : " login-card"}`}>
      <h1>{t(registration ? "Crear cuenta" : "Iniciar sesión")}</h1>
      {params.has("expired") && <p role="status">{t("La sesión expiró por inactividad.")}</p>}
      <form onSubmit={(event) => void submit(event)} className={`stack${registration ? "" : " login-form"}`}>
        {registration && <label>{t("Nombre completo")}<input name="name" autoComplete="name" required minLength={2} maxLength={100} /></label>}
        <label>{t("Usuario")}<input name="username" autoComplete="username" required minLength={registration ? 3 : 1} maxLength={64} /></label>
        <label>{t("Contraseña")}<input type={passwordVisible ? "text" : "password"} name="password" autoComplete={registration ? "new-password" : "current-password"} required minLength={registration ? 8 : 1} maxLength={128} /></label>
        <button type="button" className="text-button" aria-pressed={passwordVisible} onClick={() => setPasswordVisible(!passwordVisible)}>{t(passwordVisible ? "Ocultar contraseña" : "Mostrar contraseña")}</button>
        {registration ? <label>{t("Confirmar contraseña")}<input name="confirmation" type={passwordVisible ? "text" : "password"} required autoComplete="new-password" minLength={8} maxLength={128} /></label>
          : <div className="section-heading"><label className="check"><input type="checkbox" name="remember" />{t("Recordar sesión")}</label>
            <button type="button" className="text-button" onClick={() => showRecovery(!recovery)} aria-expanded={recovery}>{t("Olvidé mi contraseña")}</button></div>}
        {recovery && <p className="notice" role="status">{t("La recuperación de contraseña requiere el servicio de envío.")}</p>}
        {message && <p className="error" role="alert">{message}</p>}
        <button className={`button${registration ? "" : " login-submit"}`} disabled={busy}>{t(registration ? "Crear cuenta" : "Iniciar sesión")}</button>
      </form>
      <Link href={registration ? `/login${suffix}` : `/registro${suffix}`}>{t(registration ? "Iniciar sesión" : "Crear cuenta")}</Link>
      {USE_MOCKS && !registration && <DemoAccess redirect={redirect} finish={finish} />}
    </div>
  </main>;
}
