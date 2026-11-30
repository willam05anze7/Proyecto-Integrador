import { companies } from "../mocks/operations";
import { readStored, saveStored } from "./browser-storage";
import { getClients, getPayments, getReservations } from "./rental.service";
import { TIME_ZONE } from "../../lib/format";

type Invoice = { id_factura: number; numero_factura: string; fecha_emision: string; nit?: string; total: number; id_pago: number };
const invoiceKey = "auto-card.invoices";

export async function getInvoices() {
  const payments = await getPayments();
  const invoices = readStored<Invoice[]>(invoiceKey, []);
  return { invoices, eligible: payments.filter((item) => item.tipo_pago !== "garantía" && !invoices.some(({ id_pago }) => id_pago === item.id_pago)) };
}

export async function issueInvoice(input: { paymentId: number; name: string; nit: string }) {
  const { invoices, eligible } = await getInvoices();
  const payment = eligible.find(({ id_pago }) => id_pago === input.paymentId);
  if (!payment || input.name.trim().length < 2 || !/^\d+$/.test(input.nit.trim())) throw new Error("invalidInvoice");
  const id = Math.max(0, ...invoices.map(({ id_factura }) => id_factura)) + 1;
  saveStored(invoiceKey, [...invoices, {
    id_factura: id, numero_factura: String(id), fecha_emision: new Date().toLocaleDateString("sv-SE", { timeZone: TIME_ZONE }),
    nit: input.nit.trim(), total: payment.monto, id_pago: payment.id_pago,
  }]);
}

export async function getReceivables() {
  const [clients, reservations, payments] = await Promise.all([getClients(), getReservations(), getPayments()]);
  return reservations.filter(({ estado }) => estado === "confirmada").flatMap((reservation) => {
    const amountPaid = payments.filter(({ id_reserva, tipo_pago }) => id_reserva === reservation.id_reserva && tipo_pago !== "garantía")
      .reduce((total, payment) => total + payment.monto, 0);
    const balance = reservation.costo_total - amountPaid;
    if (balance <= 0) return [];
    const client = clients.find(({ id_cliente }) => id_cliente === reservation.id_cliente);
    const company = companies.find(({ id_empresa }) => id_empresa === client?.id_empresa);
    return [{ reference: reservation.id_reserva, name: company?.razon_social ?? [client?.nombres, client?.apellido_paterno].filter(Boolean).join(" "),
      limit: company?.limite_credito, term: company?.plazo_credito, balance }];
  });
}
