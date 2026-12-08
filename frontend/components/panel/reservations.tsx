"use client";

import { useState } from "react";
import { getVehicles } from "../../app/services/catalog.service";
import { getClients, getReservationDates, getReservations } from "../../app/services/rental.service";
import { puedeGestionar, type Role } from "../../lib/permissions";
import { usePreferences } from "../layout/preferences";
import { Booking } from "../reservation/booking";
import { BookingRecord } from "../reservation/my-bookings";
import { ResourceState } from "../ui/resource-state";
import { useResource } from "../ui/use-resource";

async function loadReservations() {
  const [clients, vehicles, list] = await Promise.all([getClients(), getVehicles(), getReservations()]);
  const reservations = await Promise.all(list.map(async (reservation) => ({ reservation, dates: await getReservationDates(reservation.id_reserva) })));
  return { clients, vehicles, reservations };
}

export function StaffReservations({ role }: { role: Role }) {
  const { t } = usePreferences();
  const resource = useResource(loadReservations);
  const [client, setClient] = useState("");
  const [plate, setPlate] = useState("");
  const [creating, setCreating] = useState(false);
  if (!resource.value || resource.failed) return <ResourceState {...resource} />;

  const { clients, vehicles, reservations } = resource.value;
  const bookable = vehicles.filter(({ estado, tarifa_dia }) => estado === "disponible" && tarifa_dia > 0);
  return <div className="stack">
    {puedeGestionar(role, "reservations") && <section className="panel-card stack">
      <h2>{t("Crear reserva")}</h2>
      <div className="field-grid">
        <label>{t("Cliente")}<select value={client} onChange={(event) => { setClient(event.target.value); setCreating(false); }}>
          <option value="">{t("Elegir cliente")}</option>
          {clients.map((item) => <option key={item.id_cliente} value={item.id_cliente}>{item.nombre} {item.apellido}</option>)}
        </select></label>
        <label>{t("Vehículo")}<select value={plate} onChange={(event) => { setPlate(event.target.value); setCreating(false); }}>
          <option value="">{t("Elige un vehículo")}</option>
          {bookable.map((item) => <option key={item.placa} value={item.placa}>{item.model.marca} {item.model.nombre_modelo} · {item.placa}</option>)}
        </select></label>
      </div>
      <button className="button secondary" disabled={!client || !plate} onClick={() => setCreating(!creating)}>{t(creating ? "Volver" : "Siguiente")}</button>
      {creating && <Booking key={`${client}-${plate}`} clientId={Number(client)} plate={plate} channel="mostrador" onSaved={resource.retry} />}
    </section>}
    {reservations.length ? reservations.map(({ reservation, dates }) => <BookingRecord key={reservation.id_reserva}
      reservation={reservation} dates={dates} refresh={resource.retry} staffRole={role} />)
      : <p>{t("Sin reservas registradas.")}</p>}
  </div>;
}
