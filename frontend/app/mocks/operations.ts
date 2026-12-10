import type { Alquiler, Cliente, Devolucion, Incidente, Pago, Reserva, Taller, Traslado } from "../models/schema";
import { DAY_IN_MILLISECONDS } from "../../lib/constants";
import { TIME_ZONE } from "../../lib/format";

function demoDate(offset: number) {
  return new Date(Date.now() + offset * DAY_IN_MILLISECONDS).toLocaleDateString("sv-SE", { timeZone: TIME_ZONE });
}

const previousPickup = demoDate(-15);
const previousDropoff = demoDate(-12);
const currentPickup = demoDate(-2);
const currentDropoff = demoDate(2);
const nextPickup = demoDate(9);
const nextDropoff = demoDate(12);

export const clients: Cliente[] = [
  {
    id_cliente: 1, tipo_documento: "CI", numero_documento: "DEMO-01", nombre: "Camila", apellido: "Rojas",
    telefono: "70000001", email: "camila.demo@example.com", password: "demo", fecha_nacimiento: "1993-05-10",
    tipo_cliente: "persona", numero_licencia: "DEMO-L01", vencimiento_licencia: "2030-05-10", estado: "activo",
    limite_credito: null, plazo_credito: null, auth_user_id: null,
  },
  {
    id_cliente: 2, tipo_documento: "NIT", numero_documento: "DEMO-02", nombre: "Rodrigo", apellido: "Molina",
    telefono: "70000002", email: "rodrigo.demo@example.com", password: "demo", fecha_nacimiento: "1988-03-21",
    tipo_cliente: "empresa", numero_licencia: "DEMO-L02", vencimiento_licencia: "2030-03-21", estado: "activo",
    limite_credito: 4500, plazo_credito: 30, auth_user_id: null,
  },
  {
    id_cliente: 3, tipo_documento: "CI", numero_documento: "DEMO-03", nombre: "Ana", apellido: "Pérez",
    telefono: "70000003", email: "ana.demo@example.com", password: "demo", fecha_nacimiento: "1998-07-20",
    tipo_cliente: "persona", numero_licencia: "DEMO-L03", vencimiento_licencia: "2031-07-20", estado: "activo",
    limite_credito: null, plazo_credito: null, auth_user_id: null,
  },
];

export const reservations: Reserva[] = [
  {
    id_reserva: 1, id_cliente: 1, id_vehiculo: 1, id_temporada: null,
    fecha_reserva: `${previousPickup}T08:00`, fecha_inicio: `${previousPickup}T09:00`, fecha_fin: `${previousDropoff}T09:00`,
    canal: "web", estado: "confirmada", precio_aplicado: 720, descuento: 0, costo_total: 760,
  },
  {
    id_reserva: 2, id_cliente: 2, id_vehiculo: 2, id_temporada: null,
    fecha_reserva: `${currentPickup}T08:00`, fecha_inicio: `${currentPickup}T10:00`, fecha_fin: `${currentDropoff}T10:00`,
    canal: "mostrador", estado: "confirmada", precio_aplicado: 1560, descuento: 0, costo_total: 1595,
  },
  {
    id_reserva: 3, id_cliente: 3, id_vehiculo: 1, id_temporada: null,
    fecha_reserva: `${nextPickup}T08:00`, fecha_inicio: `${nextPickup}T11:00`, fecha_fin: `${nextDropoff}T11:00`,
    canal: "telefono", estado: "confirmada", precio_aplicado: 720, descuento: 0, costo_total: 720,
  },
];

export const payments: Pago[] = [
  { id_pago: 1, id_reserva: 1, id_factura: null, tipo_pago: "final", fecha_pago: `${previousDropoff}T09:01:00-04:00`, metodo_pago: "QR", concepto: "Final", monto: 760 },
  { id_pago: 2, id_reserva: 2, id_factura: null, tipo_pago: "adelanto", fecha_pago: `${currentPickup}T09:00:00-04:00`, metodo_pago: "Tarjeta", concepto: "Adelanto", monto: 398.75 },
  { id_pago: 3, id_reserva: 2, id_factura: null, tipo_pago: "garantía", fecha_pago: `${currentPickup}T09:55:00-04:00`, metodo_pago: "Tarjeta", concepto: "Garantía", monto: 1300 },
];

export const rentals: Alquiler[] = [
  { id_alquiler: 1, fecha_alquiler: `${previousPickup}T09:00:00`, id_reserva: 1, id_usuario: 4, id_sucursal: 1, kilometraje_entrega: 23800, combustible_entrega: "Lleno" },
  { id_alquiler: 2, fecha_alquiler: `${currentPickup}T10:00:00`, id_reserva: 2, id_usuario: 4, id_sucursal: 1, kilometraje_entrega: 14700, combustible_entrega: "Lleno" },
];

export const returns: Devolucion[] = [
  {
    id_devolucion: 1, id_alquiler: 1, fecha_devolucion: `${previousDropoff}T09:00:00`, kilometraje_devolucion: 24500,
    combustible_devolucion: "Lleno", cargos_adicionales: 0, garantia_devuelta: true,
  },
];

export const workshops: Taller[] = [
  { id_taller: 1, nombre: "Taller de demostración", direccion: "Zona Industrial", telefono: "70000010" },
];

export const incidents: Incidente[] = [];

export const transfers: Traslado[] = [
  {
    id_traslado: 1, id_vehiculo: 3, id_sucursal_origen: 1, id_sucursal_destino: 2, id_usuario: 4,
    fecha_salida: `${previousDropoff}T08:00:00`, fecha_llegada: `${previousDropoff}T12:00:00`, estado: "completado",
  },
];
