"use client";

import { useState, type FormEvent } from "react";
import { enterDemo } from "../../app/services/session.service";
import { DEMO_RULES } from "../../lib/constants";
import { roles, type Role } from "../../lib/permissions";
import { usePreferences } from "./preferences";

const codeDigits = 6;
const maxCode = 10 ** codeDigits;

export function DemoAccess({ redirect, finish }: { redirect?: string; finish: (path: string) => void }) {
  const { t, error } = usePreferences();
  const [role, setRole] = useState<Role>("customer");
  const [verify, setVerify] = useState(false);
  const [code, setCode] = useState<string>();
  const [message, setMessage] = useState("");

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setMessage("");
    if (role === "owner" && verify) {
      if (!code) {
        const values = crypto.getRandomValues(new Uint32Array(1));
        setCode(String(values[0] % maxCode).padStart(codeDigits, "0"));
        return;
      }
      const input = new FormData(event.currentTarget).get("code");
      if (input !== code) { setMessage(t("El código de demostración es incorrecto.")); return; }
    }
    try {
      await enterDemo(role);
      const destination = role === "customer" ? redirect ?? "/catalogo" : redirect?.startsWith("/panel") ? redirect : "/panel";
      finish(destination);
    } catch (reason) { setMessage(error(reason)); }
  }

  return <form className="demo-login stack" onSubmit={(event) => void submit(event)}>
    <h2>{t("Modo demostración")}</h2>
    <label>{t("Rol de demostración")}<select value={role} onChange={(event) => {
      setRole(event.target.value as Role);
      setVerify(false);
      setCode(undefined);
      setMessage("");
    }}>
      {(Object.keys(roles) as Role[]).map((key) => <option key={key} value={key}>{roles[key]}</option>)}
    </select></label>
    {role === "owner" && <label className="check"><input type="checkbox" checked={verify} onChange={(event) => {
      setVerify(event.target.checked); setCode(undefined);
    }} />{t("Simular verificación de dos pasos")}</label>}
    {verify && code && <div className="panel-card stack">
      <p role="status">{t("Código de demostración")} <strong>{code}</strong></p>
      <label>{t("Código de verificación")}<input name="code" type="text" inputMode="numeric" pattern="[0-9]{6}" autoComplete="one-time-code" required /></label>
    </div>}
    <p className="muted">{t("Inactividad / intentos fallidos / duración del bloqueo")} · {DEMO_RULES.inactivityMinutes} min / {DEMO_RULES.failedAttempts} / {DEMO_RULES.lockMinutes} min</p>
    {message && <p className="error" role="alert">{message}</p>}
    <button className="button secondary">{t(verify && code ? "Verificar y entrar" : "Entrar en modo demo")}</button>
  </form>;
}
