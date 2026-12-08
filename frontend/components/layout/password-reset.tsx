"use client";

import Link from "next/link";
import { useEffect, useRef, useState, type FormEvent } from "react";
import { AuthApiError, resetPassword } from "../../app/services/auth.service";
import { USE_MOCKS } from "../../app/services/catalog.service";
import { usePreferences } from "./preferences";

export function PasswordResetForm() {
  const { t, error } = usePreferences();
  const proof = useRef("");
  const [ready, setReady] = useState(false);
  const [expired, setExpired] = useState(false);
  const [busy, setBusy] = useState(false);
  const [changed, setChanged] = useState(false);
  const [message, setMessage] = useState("");

  useEffect(() => {
    if (!window.location.hash) return;
    proof.current = new URLSearchParams(window.location.hash.slice(1)).get("token_hash") ?? "";
    window.history.replaceState(window.history.state, "", window.location.pathname);
    setReady(Boolean(proof.current));
  }, []);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    const password = String(form.get("password") ?? "");
    if (password !== form.get("confirmation")) {
      setMessage(error(new Error("passwordsDiffer")));
      return;
    }
    setBusy(true);
    setMessage("");
    try {
      await resetPassword(proof.current, password);
      proof.current = "";
      setChanged(true);
    } catch (reason) {
      if (reason instanceof AuthApiError && [401, 422].includes(reason.status)) setExpired(true);
      setMessage(reason instanceof AuthApiError ? t(reason.message) : error(reason));
    } finally {
      setBusy(false);
    }
  }

  return <main className="container auth-layout login-layout">
    <section className="auth-art" aria-hidden="true" />
    <div className="panel-card auth-card login-card stack">
      <h1>{t("Restablecer contraseña")}</h1>
      {message && <p role="alert" className="error">{message}</p>}
      {changed ? <p role="status" className="status">{t("Contraseña actualizada. Ya puedes iniciar sesión.")}</p>
        : !USE_MOCKS && ready && !expired ? <form className="stack" onSubmit={(event) => void submit(event)}>
          <label>{t("Contraseña nueva")}<input name="password" type="password" required minLength={8} maxLength={128} autoComplete="new-password" /></label>
          <label>{t("Confirmar contraseña")}<input name="confirmation" type="password" required minLength={8} maxLength={128} autoComplete="new-password" /></label>
          <button className="button" disabled={busy}>{t("Guardar")}</button>
        </form> : <Link href="/recuperar">{t("Solicitar un enlace nuevo")}</Link>}
      <Link href="/login">{t("Volver a iniciar sesión")}</Link>
    </div>
  </main>;
}
