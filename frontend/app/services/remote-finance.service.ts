export const methods = ["efectivo", "tarjeta", "transferencia", "qr"] as const;
export const paymentKinds = ["adelanto", "parcial", "final", "cargo"] as const;
export type Method = typeof methods[number];
export type PaymentKind = typeof paymentKinds[number];
type Accreditation = "registrado" | "no_verificable" | "acreditado";
type Money = string;
type Intent = { expected_revision: string; idempotency_key: string };
export type MovementIntent = Intent & {
  amount: Money; currency: string; method: Method; effective_at: string; reference?: string;
};
export type PaymentIntent = MovementIntent & { kind: PaymentKind; charge_id?: string };
export type AccreditAdvance = Intent & { evidence_pdf?: string };
type AccreditationReceipt = {
  payment_id: number; receipt_number: string; amount: Money; currency: string;
  reservation_confirmed: true;
};
type Receipt = {
  receipt_number: string; amount: Money; currency: string; method: Method;
  effective_at: string; registered_at: string;
};
export type PaymentReceipt = Receipt & {
  payment_id: number; reservation_id: number; accreditation: Accreditation; kind: PaymentKind;
};
export type GuaranteeMovement = Receipt & {
  movement_id: string; accreditation: Accreditation; nature: "aporte" | "deduccion" | "devolucion" | "reverso";
};
type GuaranteeBalance = { currency: string; required: Money; in_custody: Money; outstanding: Money };
type ReservationSummary = {
  reservation_id: number; revision: string; currency: string; state: string;
  agreed_price: Money; advance_required: Money; advance_accredited: Money; advance_pending: Money;
  advance_deadline: string | null;
  writes_enabled: boolean;
};
type RefundReceipt = Receipt & { refund_id: string; policy: string; authorizer_id: number | null };
type RefundEntitlement = {
  policy: string; amount: Money; pending: Money; returned: Money; currency: string; method: Method;
  authorization_id: string | null; reason: string | null;
};
type Settlement = {
  rental_id: number; revision: string; currency: string; agreed_price: Money; due: Money; accredited: Money;
  covered_by_guarantee: Money; balance: Money; authorized_credit: Money; custody: Money;
  pending_charge_ids: string[]; open_obligations: string[]; ready: boolean;
  determined_charges: { charge_id: string; line: { concept: string; amount: Money; currency: string } }[];
};
type Invoice = {
  invoice_id: number; customer_id: number; request_id: string; issued_at: string;
  kind: "individual" | "empresarial"; document: "interno" | "fiscal"; total: Money;
  currency: string; fiscal_reference: string | null;
};
type InvoiceDetail = Invoice & {
  legal_name: string | null; tax_id: string | null; fiscal_data_verified: boolean | null;
  period_start: string | null; period_end: string | null;
  lines: {
  source_id: string; reservation_id: number; vehicle_id: number; starts_on: string; ends_on: string;
  concept: string; subtotal: Money; discount: Money; currency: string;
}[] };
type Receivable = {
  obligation_id: string; customer_id: number; due_on: string; age_days: number;
  amount: Money; applied: Money; balance: Money; currency: string;
  status: "vigente" | "en_mora" | "saldada";
  credit_position: { limit: Money; used: Money; available: Money; overdue: boolean } | null;
};
type Closing = {
  closing_id: string; actor_id: number; branch_id: number; responsible_id: number;
  starts_at: string; ends_at: string; currency: string; receipt_number: string;
  counted_cash: Money | null; cash_difference: Money | null;
  included_movement_ids: string[]; observations: string | null;
  totals: { method: Method; collections: Money; deposits: Money; refunds: Money;
    guarantee_returns: Money; deductions: Money; reversals: Money; expected_flow: Money }[];
};

export class FinancialRequestError extends Error {
  constructor(readonly status: number) { super(`Finance HTTP ${status}`); }
}

const decimal = /^-?(?:0|[1-9]\d{0,17})(?:\.\d{1,10})?$/;
const moneyFields = new Set([
  "amount", "applied", "total", "subtotal", "discount", "required", "in_custody", "outstanding", "pending", "returned",
  "agreed_price", "advance_required", "advance_accredited", "advance_pending",
  "due", "accredited", "covered_by_guarantee", "balance", "authorized_credit", "custody",
  "counted_cash", "cash_difference", "collections", "deposits", "refunds", "guarantee_returns",
  "deductions", "reversals", "expected_flow",
  "limit", "used", "available",
]);

function validateMoneyFields(value: unknown): void {
  if (Array.isArray(value)) {
    value.forEach(validateMoneyFields);
  } else if (value && typeof value === "object") {
    for (const [key, field] of Object.entries(value)) {
      if (moneyFields.has(key)) {
        const nullable = field === null && ["counted_cash", "cash_difference"].includes(key);
        const signed = ["cash_difference", "expected_flow"].includes(key);
        if (!nullable && (typeof field !== "string" || !decimal.test(field) || !signed && field.startsWith("-"))) {
          throw new FinancialRequestError(503);
        }
      } else validateMoneyFields(field);
    }
  }
}

async function request<T>(path: string, body?: object, list = false): Promise<T> {
  if (process.env.NEXT_PUBLIC_USE_MOCKS !== "false") throw new FinancialRequestError(404);
  const response = await fetch(`/api/finance/${path}`, {
    cache: "no-store",
    ...(body ? { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) } : {}),
  });
  if (!response.ok) throw new FinancialRequestError(response.status);
  const value: unknown = await response.json();
  if (list ? !Array.isArray(value) : !value || typeof value !== "object" || Array.isArray(value)) {
    throw new FinancialRequestError(503);
  }
  validateMoneyFields(value);
  if (body && path.endsWith("/accreditation")) {
    const receipt = value as Partial<AccreditationReceipt>;
    if (receipt.reservation_confirmed !== true || typeof receipt.payment_id !== "number" ||
        typeof receipt.receipt_number !== "string" || !receipt.receipt_number.startsWith("AC-") ||
        typeof receipt.amount !== "string" || receipt.currency !== "BOB") {
      throw new FinancialRequestError(503);
    }
  }
  if (body && /\/(?:payments|movements)$/.test(path)) {
    const receipt = value as Partial<PaymentReceipt & GuaranteeMovement>;
    if (typeof receipt.receipt_number !== "string" || !receipt.receipt_number ||
        typeof receipt.amount !== "string" || typeof receipt.currency !== "string" ||
        !["registrado", "no_verificable", "acreditado"].includes(receipt.accreditation ?? "")) {
      throw new FinancialRequestError(503);
    }
  }
  return value as T;
}

function page(offset: number, filters?: Record<string, string>) {
  return new URLSearchParams({ offset: String(offset), limit: "25", ...filters });
}

function list<T>(path: string, offset: number, filters?: Record<string, string>) {
  return request<T[]>(`${path}?${page(offset, filters)}`, undefined, true);
}

export const remoteFinance = {
  summary: (id: number) => request<ReservationSummary>(`reservations/${id}/finance-summary`),
  payments: (id: number, offset = 0) => list<PaymentReceipt>(`reservations/${id}/payments`, offset),
  recordPayment: (id: number, body: PaymentIntent) => request<PaymentReceipt>(`reservations/${id}/payments`, body),
  accreditAdvance: (id: number, payment: number, body: AccreditAdvance) =>
    request<AccreditationReceipt>(`reservations/${id}/payments/${payment}/accreditation`, body),
  receipt: (id: number) => request<PaymentReceipt>(`payments/${id}/receipt`),
  guarantee: (id: number) => request<GuaranteeBalance>(`reservations/${id}/guarantee`),
  movements: (id: number, offset = 0) => list<GuaranteeMovement>(`reservations/${id}/guarantee/movements`, offset),
  recordGuarantee: (id: number, body: MovementIntent) => request<GuaranteeMovement>(`reservations/${id}/guarantee/movements`, body),
  deduct: (id: number, body: Intent & {
    contribution_id: string; charge_id: string; charge_revision: string; authorization_id: string;
  }) => request<Receipt>(`reservations/${id}/guarantee/deductions`, body),
  returnGuarantee: (id: number, body: Intent & { contribution_id: string; evidence_id: string }) =>
    request<Receipt>(`reservations/${id}/guarantee/refunds`, body),
  refunds: (id: number, offset = 0) => list<RefundReceipt>(`payments/${id}/refunds`, offset),
  refundEntitlement: (id: number) => request<RefundEntitlement>(`payments/${id}/refund-entitlement`),
  recordRefund: (id: number, body: Intent & { event_id: string; evidence_id: string; authorization_id?: string }) =>
    request<RefundReceipt>(`payments/${id}/refunds`, body),
  settlement: (id: number) => request<Settlement>(`rentals/${id}/settlement`),
  confirmSettlement: (id: number, body: Intent) => request<Settlement>(`rentals/${id}/settlement`, body),
  invoices: (offset = 0) => list<Invoice>("invoices", offset),
  invoice: (id: number) => request<InvoiceDetail>(`invoices/${id}`),
  recordInvoice: (body: Intent & { request_id: string }) => request<Invoice>("invoices", body),
  receivables: (offset = 0, filters?: Record<string, string>) => list<Receivable>("receivables", offset, filters),
  closings: (offset = 0) => list<Closing>("cash-closings", offset),
  close: (body: Intent & { reconciliation_id: string }) => request<Closing>("cash-closings", body),
};
