"use client";

import { useCallback, useState, type FormEvent } from "react";
import { getDemoFleet, USE_MOCKS } from "../../app/services/catalog.service";
import { getConfiguration } from "../../app/services/configuration.service";
import { completeTransfer, createTransfer, getTransfers } from "../../app/services/transfer.service";
import { canAccess, type Role } from "../../lib/permissions";
import { formatDateTime, readLocalDateTime } from "../../lib/format";
import { usePreferences } from "../layout/preferences";
import { ResourceState } from "../ui/resource-state";
import { useResource } from "../ui/use-resource";
import { fleetPages, fleetRequest, getRemoteFleetOptions, getVehicles } from "../../app/services/vehicle.service";
import { AuthApiError } from "../../app/services/auth.service";
import type { Traslado } from "../../app/models/schema";

export function Transfers({ role, userId }: { role: Role; userId: number }) {
  const { t, error } = usePreferences();
  const load = useCallback(async () => USE_MOCKS ? ({
    transfers: getTransfers(), vehicles: getDemoFleet(), branches: getConfiguration("branches"),
  }) : ({
    transfers: await fleetPages<Traslado>("/transfers"), vehicles: await getVehicles(),
    branches: (await getRemoteFleetOptions()).branches,
  }), []);
  const resource = useResource(load);
  const [message, setMessage] = useState("");
  const [failed, setFailed] = useState(false);
  const [adding, setAdding] = useState(false);
  const [busy, setBusy] = useState(false);
  const manages = canAccess(role, "fleet", "transfer");

  async function save(action: () => unknown, form?: HTMLFormElement, done?: () => void) {
    setBusy(true);
    try {
      await action();
      form?.reset();
      setFailed(false);
      setMessage(t("Datos guardados."));
      resource.retry();
      done?.();
    } catch (reason) {
      setFailed(true);
      setMessage(reason instanceof AuthApiError ? t(reason.message) : error(reason));
    } finally { setBusy(false); }
  }

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = event.currentTarget;
    const data = new FormData(form);
    const input = {
      id_vehiculo: Number(data.get("vehicle")),
      id_sucursal_origen: Number(data.get("origin")),
      id_sucursal_destino: Number(data.get("destination")),
      fecha_salida: String(data.get("departure")),
    };
    void save(() => USE_MOCKS ? createTransfer({ ...input, id_usuario: userId })
      : fleetRequest("/transfers", "POST", { ...input, fecha_salida: `${input.fecha_salida}:00-04:00` }), form, () => setAdding(false));
  }

  if (!resource.value || resource.failed) return <ResourceState {...resource} />;
  const { transfers, vehicles, branches } = resource.value;
  const plateOf = (id: number) => vehicles.find(({ id_vehiculo }) => id_vehiculo === id)?.placa ?? `#${id}`;
  const branchOf = (id: number) => branches.find(({ id_sucursal }) => id_sucursal === id)?.nombre ?? `#${id}`;

  return <section className="panel-card stack">
    <div className="section-heading">
      <div className="section-copy">
        <h2>{t("Traslados")}</h2>
        <p className="muted">{t("Movimientos de vehículos entre sucursales.")}</p>
      </div>
      {manages && <button className="button" type="button" onClick={() => setAdding((value) => !value)}>
        {t(adding ? "Cancelar" : "Registrar traslado")}
      </button>}
    </div>

    {manages && adding && <form className="row-editor" onSubmit={submit}>
      <div className="field-grid">
        <label>{t("Vehículo")}<select name="vehicle" required>
          {vehicles.map((vehicle) => <option key={vehicle.id_vehiculo} value={vehicle.id_vehiculo}>{vehicle.placa}</option>)}
        </select></label>
        <label>{t("Origen")}<select name="origin" required>
          {branches.map((branch) => <option key={branch.id_sucursal} value={branch.id_sucursal}>{branch.nombre}</option>)}
        </select></label>
        <label>{t("Destino")}<select name="destination" required>
          {branches.map((branch) => <option key={branch.id_sucursal} value={branch.id_sucursal}>{branch.nombre}</option>)}
        </select></label>
        <label>{t("Salida")}<input name="departure" type="datetime-local" required /></label>
      </div>
      <button className="button" type="submit" disabled={busy}>{t("Registrar traslado")}</button>
    </form>}

    {transfers.length ? <div className="transfer-list">{transfers.map((transfer) => <article className="transfer-row" key={transfer.id_traslado}>
      <div>
        <strong>{plateOf(transfer.id_vehiculo)} · {branchOf(transfer.id_sucursal_origen)} → {branchOf(transfer.id_sucursal_destino)}</strong>
        <p>{formatDateTime(readLocalDateTime(transfer.fecha_salida))}
          {transfer.fecha_llegada ? ` – ${formatDateTime(readLocalDateTime(transfer.fecha_llegada))}` : ""}</p>
      </div>
      <div className="transfer-side">
        <span className="status-pill" data-state={transfer.estado}>{t(transfer.estado)}</span>
        {manages && transfer.estado === "en_traslado" && <button className="button secondary" type="button"
          disabled={busy} onClick={() => void save(() => USE_MOCKS ? completeTransfer(transfer.id_traslado)
            : fleetRequest(`/transfers/${transfer.id_traslado}/complete`, "POST"))}>{t("Registrar llegada")}</button>}
      </div>
    </article>)}</div> : <p className="empty-state">{t("Sin traslados registrados.")}</p>}

    {message && <p role={failed ? "alert" : "status"} className={failed ? "error" : "status"}>{message}</p>}
  </section>;
}
