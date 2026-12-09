import { requestJson } from "./auth.service";
import { parseQuote, type QuoteInput } from "./pricing.service";

export type ReservationStatus = "pendiente" | "confirmada" | "en curso" | "finalizada" | "cancelada" | "no presentada";
export type ReservationPeriod = { fecha_inicio: string; fecha_fin: string };
export type Reservation = ReservationPeriod & {
  id_reserva: number;
  id_cliente: number;
  id_vehiculo: number;
  id_categoria_reservada: number | null;
  id_sucursal_salida: number | null;
  placa: string;
  canal: string;
  estado: ReservationStatus;
  revision: number;
  costo_total: string;
  anticipo_requerido: string | null;
  reembolso_previsto: string | null;
  garantia_a_devolver: string | null;
  vence_anticipo: string | null;
  motivo_cancelacion: string | null;
  condiciones_reserva: Record<string, unknown> | null;
  extras: { id_extra: number; cantidad: number; precio_cobrado: string }[];
};

type NewReservation = ReservationPeriod & {
  id_cliente?: number;
  id_vehiculo: number;
  extras: { id_extra: number; cantidad: number }[];
  id_plan_kilometraje?: string;
  kilometros_estimados: number;
  huella_cotizacion: string;
  clave: string;
  terminos_aceptados: true;
  version_terminos: string;
  canal_mostrador?: "mostrador" | "telefono" | "whatsapp" | "redes";
};

async function request<T>(path = "", method = "GET", data?: object): Promise<T> {
  return await requestJson(`/api/reservations${path}`, {
    method, cache: "no-store", body: data && JSON.stringify(data),
  }) as T;
}

export async function availableVehicles(period: ReservationPeriod, vehicle?: number, branch?: string, category?: string) {
  const filters = new URLSearchParams(period);
  if (vehicle) filters.set("id_vehiculo", String(vehicle));
  if (branch) filters.set("id_sucursal", branch);
  if (category) filters.set("id_categoria", category);
  const vehicles = new Set<number>();
  for (let offset = 0; ; offset += 100) {
    filters.set("offset", String(offset));
    const page = await request<number[]>(`/availability?${filters}`);
    for (const id of page) vehicles.add(id);
    if (page.length < 100) return vehicles;
  }
}

export const registerReservation = (data: NewReservation) => request<Reservation>("", "POST", data);

export function listReservations(q: string, estado: ReservationStatus | "", offset: number, limit: number,
                                 from?: string, to?: string) {
  const filters = new URLSearchParams({ q, offset: String(offset), limit: String(limit) });
  if (estado) filters.set("estado", estado);
  if (from) filters.set("fecha_desde", from);
  if (to) filters.set("fecha_hasta", to);
  return request<Reservation[]>(`?${filters}`);
}

export const reservationDetail = (id: number) => request<Reservation>(`/${id}`);
export const reservationScope = () => request<{ id_sucursal: number | null }>("/scope");
type ReservationTerms = { version: string; text: string };

export const reservationTerms = () => request<ReservationTerms>("/terms");
export const publishReservationTerms = (terms: ReservationTerms & { recargo_diario_joven?: string }) =>
  request<ReservationTerms>("/terms", "POST", terms);
export const quoteReservation = async (input: QuoteInput & { id_cliente?: number }) =>
  parseQuote(await request("/quote", "POST", input));

export function updateReservation(current: Reservation, period: ReservationPeriod, fingerprint: string, replacement?: number) {
  return request<Reservation>(`/${current.id_reserva}`, "PATCH", {
    ...period, revision: current.revision, huella_cotizacion: fingerprint, id_vehiculo_reemplazo: replacement,
  });
}

export function transitionReservation(current: Reservation, action: "confirm" | "cancel" | "no-show",
                                      exception?: { porcentaje: string; motivo: string }) {
  return request<Reservation>(`/${current.id_reserva}/${action}`, "POST", {
    revision: current.revision, excepcion_reembolso: exception,
  });
}

export function findReservationCustomers(q: string) {
  const filters = new URLSearchParams({ q, estado: "activo", limit: "30" });
  return request<{ id_cliente: number; nombre: string; apellido: string }[]>(`/customers?${filters}`);
}
