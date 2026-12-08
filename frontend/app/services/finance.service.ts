import { readStored, saveStored } from "./browser-storage";
import { getClients, getPayments, getReservations, setPaymentInvoice } from "./rental.service";
import type { Invoice } from "../models/demo";

const invoiceKey = "auto-card.v2.invoices";

export async function getInvoices() {
  const payments = await getPayments();
  const invoices = readStored<Invoice[]>(invoiceKey, []);
  return { invoices, eligible: payments.filter((item) => item.id_factura === null) };
}

export async function issueInvoice(input: { paymentId: number; name: string; nit: string }) {
  const { invoices, eligible } = await getInvoices();
  const payment = eligible.find(({ id_pago }) => id_pago === input.paymentId);
  if (!payment || input.name.trim().length < 2 || !/^\d+$/.test(input.nit.trim())) throw new Error("invalidInvoice");
  const id = Math.max(0, ...invoices.map(({ id_factura }) => id_factura)) + 1;
  saveStored(invoiceKey, [...invoices, {
    id_factura: id, numero_factura: String(id), nit: input.nit.trim(),
    fecha_emision: new Date().toISOString(), total: payment.monto,
  }]);
  await setPaymentInvoice(payment.id_pago, id);
}

export async function getReceivables() {
  const [clients, reservations, payments] = await Promise.all([getClients(), getReservations(), getPayments()]);
  return reservations.filter(({ estado }) => estado === "confirmada").flatMap((reservation) => {
    const amountPaid = payments.filter(({ id_reserva, tipo_pago }) => id_reserva === reservation.id_reserva && tipo_pago !== "garantía")
      .reduce((total, payment) => total + payment.monto, 0);
    const balance = reservation.costo_total - amountPaid;
    if (balance <= 0) return [];
    const client = clients.find(({ id_cliente }) => id_cliente === reservation.id_cliente);
    const credit = client?.tipo_cliente === "empresa";
    return [{
      reference: reservation.id_reserva,
      name: [client?.nombre, client?.apellido].filter(Boolean).join(" "),
      limit: credit ? client?.limite_credito ?? undefined : undefined,
      term: credit ? client?.plazo_credito ?? undefined : undefined,
      balance,
    }];
  });
}
