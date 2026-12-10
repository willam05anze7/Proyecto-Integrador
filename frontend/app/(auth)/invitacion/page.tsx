"use client";

import Link from "next/link";
import { useEffect, useRef, useState, type FormEvent } from "react";
import { acceptInvitation } from "../../services/auth.service";
import { USE_MOCKS } from "../../services/catalog.service";
import { usePreferences } from "../../../components/layout/preferences";

export default function InvitationPage() {
  const { t, error } = usePreferences();
  const token = useRef("");
  const [ready, setReady] = useState(false);
  const [busy, setBusy] = useState(false);
  const [success, setSuccess] = useState(false);
  const [message, setMessage] = useState("");

  useEffect(() => {
    if (!window.location.hash) return;
    token.current = new URLSearchParams(window.location.hash.slice(1)).get("token_hash") ?? "";
    window.history.replaceState(window.history.state, "", window.location.pathname);
    setReady(Boolean(token.current));
  }, []);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const data = new FormData(event.currentTarget);
    const password = String(data.get("password") ?? "");
    if (password !== data.get("confirmation")) {
      setMessage(error(new Error("passwordsDiffer")));
      return;
    }
    setBusy(true);
    setMessage("");
    try {
      await acceptInvitation(token.current, password);
      token.current = "";
      setSuccess(true);
    } catch (reason) {
      setMessage(error(reason));
    } finally {
      setBusy(false);
    }
  }

  return <main className="container auth-layout">
    <section className="auth-art" aria-hidden="true" />
    <div className="panel-card auth-card">
      <h1>{t("Activar cuenta de empleado")}</h1>
      {success ? <p className="status" role="status">{t("Contraseña guardada. Ya puedes iniciar sesión.")}</p>
        : !USE_MOCKS && ready ? <form className="stack" onSubmit={(event) => void submit(event)}>
          <label>{t("Contraseña")}<input name="password" type="password" autoComplete="new-password" required minLength={8} maxLength={128} /></label>
          <label>{t("Confirmar contraseña")}<input name="confirmation" type="password" autoComplete="new-password" required minLength={8} maxLength={128} /></label>
          {message && <p className="error" role="alert">{message}</p>}
          <button className="button" disabled={busy}>{t(busy ? "Guardando…" : "Guardar")}</button>
        </form> : <p className="notice">{t("Abre el enlace de invitación que recibiste por correo.")}</p>}
      <Link href="/login">{t("Iniciar sesión")}</Link>
    </div>
  </main>;
}
