"use client";

import Link from "next/link";
import { useState, type FormEvent } from "react";
import { USE_MOCKS } from "../../app/services/catalog.service";
import { requestPasswordRecovery } from "../../app/services/session.service";
import { usePreferences } from "./preferences";

export function RecoverForm() {
  const { t, error } = usePreferences();
  const [message, setMessage] = useState("");
  const [failed, setFailed] = useState(false);
  const [sent, setSent] = useState(false);
  const [busy, setBusy] = useState(false);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const data = new FormData(event.currentTarget);
    setBusy(true);
    setMessage("");
    setFailed(false);
    try {
      await requestPasswordRecovery(String(data.get("identifier") ?? ""));
      setSent(true);
    } catch (reason) {
      setFailed(true);
      setMessage(error(reason));
    } finally {
      setBusy(false);
    }
  }

  return <main className="container auth-layout login-layout">
    <section className="auth-art" aria-hidden="true" />
    <div className="panel-card auth-card login-card">
      <h1>{t("Recuperación de contraseña")}</h1>
      <p className="muted">{t("Ingresa tu usuario o correo y te enviaremos las instrucciones.")}</p>
      {sent ? <div className="stack">
        <p className="status" role="status">{t("Enlace enviado. Revisa tu correo.")}</p>
        {USE_MOCKS && <p className="notice">{t("En modo demostración no se envía un correo real.")}</p>}
        <Link href="/login">{t("Volver a iniciar sesión")}</Link>
      </div> : <form onSubmit={(event) => void submit(event)} className="stack">
        <label>{t("Correo o usuario")}<input name="identifier" autoComplete="username" required maxLength={128} /></label>
        {message && <p className={failed ? "error" : "status"} role={failed ? "alert" : "status"}>{message}</p>}
        <button className="button login-submit" disabled={busy}>{t("Enviar enlace")}</button>
        <Link href="/login">{t("Volver a iniciar sesión")}</Link>
      </form>}
      {USE_MOCKS && !sent && <p className="notice">{t("En modo demostración no se envía un correo real.")}</p>}
    </div>
  </main>;
}
