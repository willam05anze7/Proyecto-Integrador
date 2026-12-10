"use client";

import { useState } from "react";
import type { Client } from "../../app/models/demo";
import { getClients } from "../../app/services/rental.service";
import { USE_MOCKS } from "../../app/services/catalog.service";
import type { Session } from "../../app/services/session.service";
import { puedeGestionar } from "../../lib/permissions";
import { usePreferences } from "../layout/preferences";
import { ClientForm } from "../reservation/profile";
import { RemoteCustomerDirectory } from "../reservation/remote-customers";
import { ResourceState } from "../ui/resource-state";
import { useResource } from "../ui/use-resource";

const emptyClient: Client = {
  id_cliente: 0, tipo_documento: "CI", numero_documento: "", nombre: "", apellido: "", telefono: "",
  email: "", password: "", fecha_nacimiento: "", tipo_cliente: "persona", numero_licencia: "",
  vencimiento_licencia: "", estado: "activo", limite_credito: null, plazo_credito: null, auth_user_id: null,
};

export function ClientDirectory({ session }: { session: Session }) {
  return USE_MOCKS ? <DemoClientDirectory session={session} /> : <RemoteCustomerDirectory canRegisterCompany={session.role === "owner"}
    canEditLicense={session.role === "owner" || session.role === "counter"} />;
}

function DemoClientDirectory({ session }: { session: Session }) {
  const { t } = usePreferences();
  const resource = useResource(getClients);
  const [search, setSearch] = useState("");
  const [editing, setEditing] = useState<Client>();
  if (!resource.value || resource.failed) return <ResourceState {...resource} />;
  const clients = resource.value.filter((item) => `${item.nombre} ${item.apellido} ${item.numero_documento}`.toLowerCase().includes(search.toLowerCase().trim()));

  return <div className="stack">
    <div className="panel-card stack">
      <label>{t("Buscar cliente")}<input type="search" value={search} onChange={(event) => setSearch(event.target.value)} /></label>
      {puedeGestionar(session.role, "clients") && <button className="button secondary" onClick={() => setEditing(emptyClient)}>{t("Registrar cliente")}</button>}
      {clients.length ? <ul className="records">{clients.map((item) => <li key={item.id_cliente}>
        <span>{item.nombre} {item.apellido} · {item.numero_documento}</span>
        {puedeGestionar(session.role, "clients") && <button className="button secondary" onClick={() => setEditing(item)}>{t("Modificar")}</button>}
      </li>)}</ul> : <p>{t("No hay registros.")}</p>}
    </div>
    {editing && <ClientForm key={editing.id_cliente} client={editing} afterSave={() => { setEditing(undefined); resource.retry(); }} />}
  </div>;
}
