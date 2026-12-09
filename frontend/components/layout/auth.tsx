"use client";

import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { useState, type FormEvent } from "react";
import { USE_MOCKS } from "../../app/services/catalog.service";
import { registerCustomer } from "../../app/services/auth.service";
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
  const [message, setMessage] = useState("");
  const [busy, setBusy] = useState(false);
  const [registered, setRegistered] = useState(false);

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
        if (USE_MOCKS) {
          await createAccount({ username, password, name: String(data.get("name") ?? "").trim() });
          finish(redirect ?? "/catalogo");
        } else {
          const value = (key: string) => String(data.get(key) ?? "").trim();
          await registerCustomer({
            email: username, password, nombre: value("name"), apellido: value("apellido"),
            telefono: value("telefono"), numero_documento: value("numero_documento"),
            tipo_documento: value("tipo_documento") === "PASAPORTE" ? "PASAPORTE" : "CI",
            fecha_nacimiento: value("fecha_nacimiento"),
            tipo_cliente: value("tipo_cliente") === "turista" ? "turista" : "local",
          });
          setRegistered(true);
          setBusy(false);
        }
      } else {
        const session = await signIn({ username, password, remember: data.has("remember") });
        finish(redirect ?? (session.role === "customer" ? (USE_MOCKS ? "/catalogo" : "/mi-perfil") : "/panel"));
      }
    } catch (reason) {
      setMessage(error(reason));
      setBusy(false);
    }
  }

  return <main className={`container auth-layout${registration ? "" : " login-layout"}`}>
    <section className="auth-art" aria-hidden="true" />
    <div className={`panel-card auth-card${registration ? "" : " login-card"}`}>
      <h1>{t(registration ? "Crear cuenta" : "Iniciar sesión")}</h1>
      {params.has("expired") && <p role="status">{t("La sesión terminó. Vuelve a iniciar sesión.")}</p>}
      {registered ? <p className="notice" role="status">{t("Si la solicitud puede completarse, recibirás un correo de confirmación.")}</p>
        : <form method="post" onSubmit={(event) => void submit(event)} className={`stack${registration ? "" : " login-form"}`}>
        {registration && <label>{t(USE_MOCKS ? "Nombre completo" : "Nombre")}<input name="name" autoComplete={USE_MOCKS ? "name" : "given-name"} required minLength={USE_MOCKS ? 2 : 1} maxLength={100} /></label>}
        {registration && !USE_MOCKS && <>
          <label>{t("Apellido")}<input name="apellido" autoComplete="family-name" required maxLength={100} /></label>
          <label>{t("Teléfono")}<input name="telefono" type="tel" autoComplete="tel" required maxLength={25} /></label>
          <label>{t("Tipo de documento")}<select name="tipo_documento" required><option value="CI">{t("Cédula de identidad")}</option><option value="PASAPORTE">{t("Pasaporte")}</option></select></label>
          <label>{t("Número de documento")}<input name="numero_documento" required maxLength={40} /></label>
          <label>{t("Fecha de nacimiento")}<input name="fecha_nacimiento" type="date" autoComplete="bday" required /></label>
          <label>{t("Tipo de cliente")}<select name="tipo_cliente" required><option value="local">{t("Local")}</option><option value="turista">{t("Turista")}</option></select></label>
        </>}
        <label>{t(USE_MOCKS ? "Usuario" : "Correo electrónico")}<input name="username"
          type={USE_MOCKS ? "text" : "email"} autoComplete="username" required
          minLength={registration ? 3 : 1} maxLength={USE_MOCKS ? 64 : 254} /></label>
        <label>{t("Contraseña")}<input type={passwordVisible ? "text" : "password"} name="password" autoComplete={registration ? "new-password" : "current-password"} required minLength={registration ? 8 : 1} maxLength={128} /></label>
        <button type="button" className="text-button" aria-pressed={passwordVisible} onClick={() => setPasswordVisible(!passwordVisible)}>{t(passwordVisible ? "Ocultar contraseña" : "Mostrar contraseña")}</button>
        {registration ? <label>{t("Confirmar contraseña")}<input name="confirmation" type={passwordVisible ? "text" : "password"} required autoComplete="new-password" minLength={8} maxLength={128} /></label>
          : <div className="section-heading">{USE_MOCKS && <label className="check"><input type="checkbox" name="remember" />{t("Recordar sesión")}</label>}
            <Link className="text-button" href={`/recuperar${suffix}`}>{t("Olvidé mi contraseña")}</Link></div>}
        {message && <p className="error" role="alert">{message}</p>}
        <button className={`button${registration ? "" : " login-submit"}`} disabled={busy}>{t(registration ? "Crear cuenta" : "Iniciar sesión")}</button>
      </form>}
      <Link href={registration ? `/login${suffix}` : `/registro${suffix}`}>{t(registration ? "Iniciar sesión" : "Crear cuenta")}</Link>
      {USE_MOCKS && !registration && <DemoAccess redirect={redirect} finish={finish} />}
    </div>
  </main>;
}
