import type { Client, Payment, Reservation } from "../models/demo";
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

export const clients: Client[] = [
  { id_cliente: 1, nombres: "Camila", apellido_paterno: "Rojas", numero_documento: "DEMO-01", tipo_cliente: "persona", fecha_nacimiento: "1993-05-10", numero_licencia: "DEMO-L01", vencimiento_licencia: "2030-05-10" },
  { id_cliente: 2, nombres: "Rodrigo", apellido_paterno: "Molina", numero_documento: "DEMO-02", tipo_cliente: "empresa", fecha_nacimiento: "1988-03-21", numero_licencia: "DEMO-L02", vencimiento_licencia: "2030-03-21", id_empresa: 1 },
  { id_cliente: 3, nombres: "Ana", apellido_paterno: "Pérez", numero_documento: "DEMO-03", tipo_cliente: "persona", fecha_nacimiento: "1998-07-20" },
];
export const reservations: Reservation[] = [
  { id_reserva: 1, fecha_reserva: previousPickup, fecha_fin: previousDropoff, canal: "web", estado: "confirmada", terminos_aceptados: true, precio_aplicado: 720, costo_total: 760, id_cliente: 1, id_categoria: 1, placa: "4821ABC" },
  { id_reserva: 2, fecha_reserva: currentPickup, fecha_fin: currentDropoff, canal: "mostrador", estado: "confirmada", terminos_aceptados: true, precio_aplicado: 1560, costo_total: 1595, id_cliente: 2, id_categoria: 2, placa: "5290DEF" },
  { id_reserva: 3, fecha_reserva: nextPickup, fecha_fin: nextDropoff, canal: "telefono", estado: "confirmada", terminos_aceptados: true, precio_aplicado: 720, costo_total: 720, id_cliente: 3, id_categoria: 1, placa: "4821ABC" },
];
export const reservationDates = {
  1: { pickup: `${previousPickup}T09:00`, dropoff: `${previousDropoff}T09:00` },
  2: { pickup: `${currentPickup}T10:00`, dropoff: `${currentDropoff}T10:00` },
  3: { pickup: `${nextPickup}T11:00`, dropoff: `${nextDropoff}T11:00` },
};
export const payments: Payment[] = [
  { id_pago: 1, tipo_pago: "final", fecha_pago: `${previousDropoff}T09:01:00-04:00`, metodo_pago: "QR", concepto: "Final", monto: 760, id_reserva: 1, id_usuario: 2 },
  { id_pago: 2, tipo_pago: "adelanto", fecha_pago: `${currentPickup}T09:00:00-04:00`, metodo_pago: "Tarjeta", concepto: "Adelanto", monto: 398.75, id_reserva: 2, id_usuario: 2 },
  { id_pago: 3, tipo_pago: "garantía", fecha_pago: `${currentPickup}T09:55:00-04:00`, metodo_pago: "Tarjeta", concepto: "Garantía", monto: 1300, id_reserva: 2, id_usuario: 2 },
];
export const companies = [
  { id_empresa: 1, nit: "0000000001", razon_social: "Empresa de demostración", limite_credito: 4500, plazo_credito: 30 },
];
export const rentals = [
  { id_alquiler: 1, fecha_alquiler: `${previousPickup}T09:00:00`, id_reserva: 1, id_usuario: 4, id_sucursal: 1, kilometraje_entrega: 23800, combustible_entrega: "Lleno" },
  { id_alquiler: 2, fecha_alquiler: `${currentPickup}T10:00:00`, id_reserva: 2, id_usuario: 4, id_sucursal: 1, kilometraje_entrega: 14700, combustible_entrega: "Lleno" },
];
export const returns = [
  { id_devolucion: 1, id_alquiler: 1, fecha_devolucion: `${previousDropoff}T09:00:00`, kilometraje_devolucion: 24500, combustible_devolucion: "Lleno", garantia_devuelta: true },
];
export const workshops = [{ id_taller: 1, nombre: "Taller de demostración" }];
export const incidents: { id_incidente: number; tipo: string; fecha: string; descripcion: string; ubicacion: string; placa: string }[] = [];
