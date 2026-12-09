"use client";

import { useCallback, useState } from "react";
import { getCatalogOptions, getVehicles, USE_MOCKS, type CatalogVehicle } from "../../app/services/catalog.service";
import { AuthApiError } from "../../app/services/auth.service";
import { availableVehicles, findReservationCustomers, publishReservationTerms, reservationScope } from "../../app/services/reservations.service";
import { getClients, getReservationDates, getReservations } from "../../app/services/rental.service";
import { puedeGestionar, type Role } from "../../lib/permissions";
import { formatMoney } from "../../lib/format";
import { validateDates } from "../../lib/validations";
import { usePreferences } from "../layout/preferences";
import { Booking } from "../reservation/booking";
import { BookingRecord } from "../reservation/my-bookings";
import { LiveReservations } from "../reservation/live-reservations";
import { ResourceState } from "../ui/resource-state";
import { useResource } from "../ui/use-resource";

async function loadReservations() {
  const [clients, vehicles, list] = await Promise.all([getClients(), getVehicles(), getReservations()]);
  const reservations = await Promise.all(list.map(async (reservation) => ({ reservation, dates: await getReservationDates(reservation.id_reserva) })));
  return { clients, vehicles, reservations };
}

export function StaffReservations({ role }: { role: Role }) {
  return USE_MOCKS ? <DemoReservations role={role} /> : <RemoteReservations role={role} />;
}

function RemoteReservations({ role }: { role: Role }) {
  const [generation, setGeneration] = useState(0);
  return <div className="stack">
    {puedeGestionar(role, "reservations") && <CounterBooking refresh={() => setGeneration((value) => value + 1)} />}
    {role === "owner" && <ReservationTermsSettings />}
    <LiveReservations key={generation} staffRole={role} />
  </div>;
}

function ReservationTermsSettings() {
  const { t, error } = usePreferences();
  const [busy, setBusy] = useState(false);
  const [published, setPublished] = useState("");
  const [message, setMessage] = useState("");
  return <details className="panel-card">
    <summary>{t("Términos del alquiler")}</summary>
    <form className="stack" onSubmit={async (event) => {
      event.preventDefault();
      const form = event.currentTarget;
      const values = new FormData(form);
      setBusy(true);
      setMessage("");
      setPublished("");
      try {
        const terms = await publishReservationTerms({
          version: String(values.get("version")).trim(),
          text: String(values.get("text")).trim(),
          recargo_diario_joven: String(values.get("daily")) || undefined,
        });
        setPublished(terms.version);
        form.reset();
      } catch (reason) {
        setMessage(reason instanceof AuthApiError ? reason.message : error(reason));
      } finally {
        setBusy(false);
      }
    }}>
      <fieldset className="stack" disabled={busy}>
        <label>{t("Versión")}<input name="version" required maxLength={100} /></label>
        <label>{t("Texto aprobado de los términos")}<textarea name="text" required maxLength={20000} /></label>
        <label>{t("Recargo diario autorizado para conductores de 21 a 24 años (BOB)")}
          <input name="daily" type="number" min="0" max="9999999999.99" step="0.01" />
        </label>
        <p>{t("Si dejas el recargo vacío, se conserva el importe vigente. La versión se aplica a las reservas nuevas al publicarla.")}</p>
        <button className="button">{t(busy ? "Publicando…" : "Publicar términos")}</button>
      </fieldset>
      {published && <p role="status">{t("Términos publicados")} · {published}</p>}
      {message && <p className="error" role="alert">{message}</p>}
    </form>
  </details>;
}

async function branchVehicles() {
  const { id_sucursal } = await reservationScope();
  if (!id_sucursal) return [];
  return getVehicles(new URLSearchParams({ id_sucursal: String(id_sucursal) }));
}

function CounterBooking({ refresh }: { refresh: () => void }) {
  const { t } = usePreferences();
  const vehicles = useResource(branchVehicles);
  const [query, setQuery] = useState("");
  const [search, setSearch] = useState("");
  const loadCustomers = useCallback(async () => ({
    search, records: await findReservationCustomers(search),
  }), [search]);
  const customers = useResource(loadCustomers);
  const records = customers.value?.search === search && !customers.failed ? customers.value.records : undefined;
  const [client, setClient] = useState(0);
  const [plate, setPlate] = useState("");
  const [creating, setCreating] = useState(false);
  return <section className="panel-card stack">
    <h2>{t("Crear reserva")}</h2>
    <form className="button-row" onSubmit={(event) => {
      event.preventDefault();
      setClient(0);
      setCreating(false);
      const nextSearch = query.trim();
      if (nextSearch === search) customers.retry();
      else setSearch(nextSearch);
    }}>
      <label>{t("Buscar cliente")}<input value={query} maxLength={100} onChange={(event) => setQuery(event.target.value)} /></label>
      <button className="button secondary">{t("Buscar")}</button>
    </form>
    {(!records || customers.failed) && <ResourceState {...customers} />}
    {records?.length === 0 && <p role="status">{t("No se encontraron clientes activos.")}</p>}
    {!vehicles.value || vehicles.failed ? <ResourceState {...vehicles} /> : <>
      <div className="field-grid">
        <label>{t("Cliente")}<select value={client} disabled={!records?.length} onChange={(event) => { setClient(Number(event.target.value)); setCreating(false); }}>
          <option value="0">{t("Elegir cliente")}</option>
          {records?.map((item) => <option key={item.id_cliente} value={item.id_cliente}>{item.nombre} {item.apellido}</option>)}
        </select></label>
        <label>{t("Vehículo")}<select value={plate} onChange={(event) => { setPlate(event.target.value); setCreating(false); }}>
          <option value="">{t("Elige un vehículo")}</option>
          {vehicles.value.map((item) => <option key={item.placa} value={item.placa}>{item.model.marca} {item.model.nombre_modelo} · {item.placa}</option>)}
        </select></label>
      </div>
      <button type="button" className="button secondary" disabled={!records?.some(({ id_cliente }) => id_cliente === client) || !plate}
        onClick={() => setCreating(!creating)}>{t(creating ? "Volver" : "Siguiente")}</button>
      {creating && <Booking key={`${client}-${plate}`} clientId={client} plate={plate} channel="mostrador" onSaved={refresh} />}
    </>}
  </section>;
}

export function StaffAvailability() {
  const { t, error } = usePreferences();
  const options = useResource(getCatalogOptions);
  const [result, setResult] = useState<CatalogVehicle[]>();
  const [message, setMessage] = useState("");
  const [busy, setBusy] = useState(false);
  if (!options.value || options.failed) return <ResourceState {...options} />;
  const { branches, categories } = options.value;
  return <section className="panel-card stack">
    <form className="stack" onChange={() => { setResult(undefined); setMessage(""); }} onSubmit={(event) => {
      event.preventDefault();
      const data = new FormData(event.currentTarget);
      const period = { fecha_inicio: String(data.get("start")), fecha_fin: String(data.get("end")) };
      const invalid = validateDates(period.fecha_inicio, period.fecha_fin);
      setResult(undefined);
      if (invalid) { setMessage(error(new Error(invalid))); return; }
      const branch = String(data.get("branch"));
      const category = String(data.get("category"));
      const filters = new URLSearchParams();
      if (branch) filters.set("id_sucursal", branch);
      if (category) filters.set("id_categoria", category);
      setBusy(true); setMessage("");
      void Promise.all([availableVehicles(period, undefined, branch, category), getVehicles(filters)])
        .then(([ids, vehicles]) => setResult(vehicles.filter(({ id_vehiculo }) => ids.has(id_vehiculo))))
        .catch((reason: unknown) => setMessage(reason instanceof AuthApiError ? reason.message : error(reason)))
        .finally(() => setBusy(false));
    }}>
      <fieldset disabled={busy} className="field-grid">
        <label>{t("Recogida")}<input name="start" type="datetime-local" required /></label>
        <label>{t("Devolución")}<input name="end" type="datetime-local" required /></label>
        <label>{t("Sucursal")}<select name="branch">
          <option value="">{t("Todas")}</option>
          {branches.map(({ id_sucursal, nombre }) => <option key={id_sucursal} value={id_sucursal}>{nombre}</option>)}
        </select></label>
        <label>{t("Categoría")}<select name="category">
          <option value="">{t("Todas")}</option>
          {categories.map(({ id_categoria, nombre }) => <option key={id_categoria} value={id_categoria}>{t(nombre)}</option>)}
        </select></label>
      </fieldset>
      <button className="button" disabled={busy}>{t(busy ? "Consultando…" : "Consultar disponibilidad")}</button>
    </form>
    {message && <p className="error" role="alert">{message}</p>}
    {result && (result.length ? <ul className="stack">{result.map((vehicle) =>
      <li key={vehicle.id_vehiculo}>{vehicle.model.marca} {vehicle.model.nombre_modelo} · {vehicle.placa} · {vehicle.branch.nombre}
        {vehicle.tarifa_dia > 0 && <> · {formatMoney(vehicle.tarifa_dia)} {t("por día")}</>}</li>)}</ul>
      : <p>{t("No hay vehículos para esta búsqueda.")}</p>)}
  </section>;
}

function DemoReservations({ role }: { role: Role }) {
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
