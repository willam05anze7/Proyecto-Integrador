"use client";

import { useCallback, useState, type FormEvent } from "react";
import type { Client } from "../../app/models/demo";
import { getClients, saveClient } from "../../app/services/rental.service";
import { TIME_ZONE } from "../../lib/format";
import { USE_MOCKS } from "../../app/services/catalog.service";
import { Access } from "../layout/access";
import { usePreferences } from "../layout/preferences";
import { ResourceState } from "../ui/resource-state";
import { useResource } from "../ui/use-resource";
import { RemoteCustomerProfile } from "./remote-customers";

export function ProfilePage() {
  return <Access area="customer">{(session) => USE_MOCKS ? <Profile clientId={session.clientId} /> : <RemoteCustomerProfile />}</Access>;
}

const fields = [
  ["nombre", "Nombre", "text"], ["apellido", "Apellido", "text"],
  ["numero_documento", "Documento", "text"], ["telefono", "Teléfono", "tel"],
  ["email", "Correo", "email"], ["fecha_nacimiento", "Fecha de nacimiento", "date"],
  ["numero_licencia", "Licencia de conducir", "text"], ["vencimiento_licencia", "Vencimiento de licencia", "date"],
] as const;

export function ClientForm({ client, afterSave }: { client: Client; afterSave?: () => void }) {
  const { t, error } = usePreferences();
  const [message, setMessage] = useState<{ text: string; kind: "error" | "success" }>();
  const [busy, setBusy] = useState(false);
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const data = new FormData(event.currentTarget);
    const values = Object.fromEntries(fields.map(([key]) => [key, String(data.get(key) ?? "").trim()]));
    setBusy(true);
    try {
      await saveClient({ ...client, ...values, tipo_cliente: data.get("tipo_cliente") === "empresa" ? "empresa" : client.tipo_cliente });
      setMessage({ text: t("Datos guardados."), kind: "success" });
      afterSave?.();
    } catch (reason) { setMessage({ text: error(reason), kind: "error" }); }
    finally { setBusy(false); }
  }
  return <form className="panel-card stack" onSubmit={(event) => void submit(event)}>
    <h2>{t("Datos personales")}</h2>
    <div className="field-grid">{fields.map(([key, label, type]) => (
      <label key={key}>{t(label)}<input name={key} type={type} defaultValue={client[key]} required={key === "nombre" || key === "apellido"} /></label>
    ))}</div>
    {message && <p className={message.kind === "error" ? "error" : "status"} role={message.kind === "error" ? "alert" : "status"}>{message.text}</p>}
    <button className="button" disabled={busy}>{t("Guardar")}</button>
  </form>;
}

function Profile({ clientId }: { clientId?: number }) {
  const { t } = usePreferences();
  const load = useCallback(async () => ({ client: (await getClients()).find(({ id_cliente }) => id_cliente === clientId) }), [clientId]);
  const resource = useResource(load);
  if (!resource.value || resource.failed) return <main className="container page"><ResourceState {...resource} /></main>;
  const { client } = resource.value;
  if (!client) return <main className="container page"><p className="notice">{t("Pendientes de integración")}</p></main>;
  const today = new Date().toLocaleDateString("sv-SE", { timeZone: TIME_ZONE });
  const valid = Boolean(client.numero_licencia && client.vencimiento_licencia && client.vencimiento_licencia >= today);
  return <main className="container page narrow">
    <h1>{t("Mi perfil")}</h1>
    <p className="status">{t(valid ? "Licencia vigente" : "Licencia vencida o sin registrar")}</p>
    <ClientForm client={client} afterSave={resource.retry} />
  </main>;
}
