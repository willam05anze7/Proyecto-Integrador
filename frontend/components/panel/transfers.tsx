"use client";

import { useCallback, useState, type FormEvent } from "react";
import { getDemoFleet } from "../../app/services/catalog.service";
import { getConfiguration } from "../../app/services/configuration.service";
import { completeTransfer, createTransfer, getTransfers } from "../../app/services/transfer.service";
import { canAccess, type Role } from "../../lib/permissions";
import { formatDateTime, readLocalDateTime } from "../../lib/format";
import { usePreferences } from "../layout/preferences";
import { ResourceState } from "../ui/resource-state";
import { useResource } from "../ui/use-resource";

export function Transfers({ role, userId }: { role: Role; userId: number }) {
  const { t, error } = usePreferences();
  const load = useCallback(async () => ({
    transfers: getTransfers(), vehicles: getDemoFleet(), branches: getConfiguration("branches"),
  }), []);
  const resource = useResource(load);
  const [message, setMessage] = useState("");
  const [failed, setFailed] = useState(false);
  const manages = canAccess(role, "fleet", "transfer");

  function save(action: () => void, form?: HTMLFormElement) {
    try {
      action();
      form?.reset();
      setFailed(false);
      setMessage(t("Datos guardados."));
      resource.retry();
    } catch (reason) {
      setFailed(true);
      setMessage(error(reason));
    }
  }

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = event.currentTarget;
    const data = new FormData(form);
    save(() => createTransfer({
      id_vehiculo: Number(data.get("vehicle")),
      id_sucursal_origen: Number(data.get("origin")),
      id_sucursal_destino: Number(data.get("destination")),
      id_usuario: userId,
      fecha_salida: String(data.get("departure")),
    }), form);
  }

  if (!resource.value || resource.failed) return <ResourceState {...resource} />;
  const { transfers, vehicles, branches } = resource.value;
  const plateOf = (id: number) => vehicles.find(({ id_vehiculo }) => id_vehiculo === id)?.placa ?? `#${id}`;
  const branchOf = (id: number) => branches.find(({ id_sucursal }) => id_sucursal === id)?.nombre ?? `#${id}`;

  return <div className="stack">
    {manages && <section className="panel-card stack">
      <h2>{t("Registrar traslado")}</h2>
      <form className="field-grid" onSubmit={submit}>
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
        <button className="button" type="submit">{t("Registrar traslado")}</button>
      </form>
    </section>}
    <section className="panel-card stack">
      <h2>{t("Traslados")}</h2>
      {transfers.length ? <ul className="records">{transfers.map((transfer) => <li key={transfer.id_traslado}>
        <div>
          <strong>{plateOf(transfer.id_vehiculo)} · {branchOf(transfer.id_sucursal_origen)} → {branchOf(transfer.id_sucursal_destino)}</strong>
          <p>{formatDateTime(readLocalDateTime(transfer.fecha_salida))}
            {transfer.fecha_llegada ? ` – ${formatDateTime(readLocalDateTime(transfer.fecha_llegada))}` : ""} · {t(transfer.estado)}</p>
        </div>
        {manages && transfer.estado === "en_traslado" && <button className="button secondary" type="button"
          onClick={() => save(() => completeTransfer(transfer.id_traslado))}>{t("Registrar llegada")}</button>}
      </li>)}</ul> : <p className="notice">{t("Sin traslados registrados.")}</p>}
    </section>
    {message && <p role={failed ? "alert" : "status"} className={failed ? "error" : "status"}>{message}</p>}
  </div>;
}
