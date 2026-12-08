import { AuthApiError, requestJson } from "./auth.service";

type Row = Record<string, unknown>;
export type Requirement = { code: string; status: "verificado" | "incumplido" | "no_verificable" };
export type Candidate = { reservation_id: number; vehicle_id: number; revision: string; starts_at: string; ends_at: string; requirements: Requirement[] };
export type Contract = {
  reservation_id: number; customer_id: number; driver_ids: number[]; vehicle_id: number; starts_at: string; ends_at: string;
  pickup_branch_id: number; return_branch_id: number; currency: string; confirmed_price: string; deposit_required: string;
  mileage_plan: string; daily_km: number | null; extras: { code: string; quantity: number; amount: string }[];
  terms_text: string; terms_version: string; template_version: string; return_policy_reference: string;
};
export type Rental = { rental_id: number; reservation_id: number; vehicle_id: number; revision: string; due_at: string; state: string };
export type RentalDetail = Rental & {
  contract: Contract | null;
  original_inspection: { mileage: number; fuel_percent: number; physical_condition: string; accessories: { id: number; condition: string }[]; evidence_ids: string[] } | null;
};
export type Late = Rental & { late_seconds: string; next_reservation_impact: string; next_pickup_at: string | null; next_reservation_id: number | null };
export type Cleaning = { id: string; vehicle_id: number; state: string; next_pickup_at: string | null };
export type Charge = { concept: string; status: "calculado" | "no_aplicable" | "pendiente"; amount: string | null; currency: string; quantity: string | null; unit: string | null; rate: string | null; reason: string };
export type DeliveryPreparation = { id: string; contract_sha256: string; contract: Contract; accessory_ids: number[] };
export type ReturnPreparation = { id: string; act_sha256: string; requirements: Requirement[]; facts: { driven_km: number; missing_fuel_points: number; missing_accessory_ids: number[]; changed_accessory_ids: number[]; condition_changed: boolean; late_seconds: string }; estimated_charges: Charge[] };
export type ReturnInspection = {
  mileage: number; fuel_percent: number; physical_condition: string; cleaning: string; observations: string | null;
  accessories: { id: number; present: boolean; condition: string | null }[];
  damages: { affected_area: string; description: string; needs_review: boolean; photo_ids: string[] }[];
  photo_ids: string[];
};
type DeliveryInspection = { vehicle_id: number; mileage: number; fuel: "lleno"; physical_condition: string; observations: string | null; accessories: { id: number; condition: string }[]; photo_ids: string[] };
type Confirmation = { preparation_id: string; expected_revision: string; signature_id: string; idempotency_key: string };
type History = { id: number; rental_id: number; vehicle_id: number; occurred_at: string; evidence_ids: string[]; contract: Contract | null; charges: Charge[] };

function row(value: unknown): value is Row { return typeof value === "object" && value !== null && !Array.isArray(value); }
function identifier(value: unknown): value is number {
  return typeof value === "number" && Number.isInteger(value) && value > 0 && value <= 2147483647;
}
function timestamp(value: unknown): value is string {
  return typeof value === "string" && /(?:Z|[+-]\d{2}:\d{2})$/.test(value) && Number.isFinite(Date.parse(value));
}
function decimal(value: unknown): value is string {
  return typeof value === "string" && /^\d+(?:\.\d+)?$/.test(value);
}
function fields(value: unknown, numbers: string[], strings: string[]): value is Row {
  return row(value) && numbers.every((key) => typeof value[key] === "number") && strings.every((key) => typeof value[key] === "string");
}
function requirements(value: unknown): value is Requirement[] {
  return Array.isArray(value) && value.every((item) => fields(item, [], ["code", "status"]) &&
    ["verificado", "incumplido", "no_verificable"].some((status) => status === item.status));
}
function contract(value: unknown): value is Contract {
  return fields(value, ["reservation_id", "vehicle_id", "customer_id", "pickup_branch_id", "return_branch_id"],
    ["starts_at", "ends_at", "currency", "confirmed_price", "deposit_required", "mileage_plan", "terms_text", "terms_version", "template_version", "return_policy_reference"]) &&
    Array.isArray(value.driver_ids) && value.driver_ids.every((item) => typeof item === "number") &&
    Array.isArray(value.extras) && value.extras.every((item) => fields(item, ["quantity"], ["code", "amount"]));
}
function candidate(value: unknown): value is Candidate {
  return fields(value, ["reservation_id", "vehicle_id"], ["revision", "starts_at", "ends_at"]) && requirements(value.requirements);
}
function rental(value: unknown): value is Rental {
  return fields(value, ["rental_id", "reservation_id", "vehicle_id"], ["revision", "due_at", "state"]);
}
function rentalDetail(value: unknown): value is RentalDetail {
  if (!row(value)) return false;
  const { contract: rentalContract, original_inspection: inspection } = value;
  return rental(value) && (rentalContract === null || contract(rentalContract)) &&
    (inspection === null || fields(inspection, ["mileage", "fuel_percent"], ["physical_condition"]) &&
      Array.isArray(inspection.accessories) && inspection.accessories.every((item) => fields(item, ["id"], ["condition"])) &&
      Array.isArray(inspection.evidence_ids) && inspection.evidence_ids.every((item) => typeof item === "string"));
}
function charges(value: unknown): value is Charge[] {
  return Array.isArray(value) && value.every((item) => fields(item, [], ["concept", "status", "currency", "reason"]) &&
    typeof item.currency === "string" && /^[A-Z]{3}$/.test(item.currency) &&
    ["calculado", "no_aplicable", "pendiente"].some((status) => status === item.status) &&
    (item.status === "calculado" ? decimal(item.amount) : item.amount === null) &&
    [item.quantity, item.rate].every((part) => part === null || decimal(part)) &&
    (item.unit === null || typeof item.unit === "string"));
}
function cleaning(value: unknown): value is Cleaning {
  return fields(value, ["vehicle_id"], ["id", "state"]) && identifier(value.vehicle_id) &&
    (value.state === "pendiente" || value.state === "completada") &&
    (value.next_pickup_at === null || timestamp(value.next_pickup_at));
}
function list<T>(check: (value: unknown) => value is T) {
  return (value: unknown): value is T[] => Array.isArray(value) && value.every(check);
}
async function call<T>(path: string, check: (value: unknown) => value is T, body?: object): Promise<T> {
  if (process.env.NEXT_PUBLIC_USE_MOCKS !== "false") throw new AuthApiError("Ruta no disponible.", 404);
  const value = await requestJson("/api/operations" + path, {
    cache: "no-store", ...(body ? { method: "POST", body: body instanceof FormData ? body : JSON.stringify(body) } : {}),
  });
  if (!check(value)) throw new AuthApiError("El backend devolvió una respuesta inválida.", 502);
  return value;
}

function page(path: string, offset?: number) {
  return offset === undefined ? path : `${path}${path.includes("?") ? "&" : "?"}offset=${offset}&limit=26`;
}

export const remoteOperations = {
  candidates: (offset?: number) => call(page("/deliveries/candidates", offset), list(candidate)),
  candidate: (id: number) => call(`/deliveries/candidates/${id}`,
    (v): v is Candidate => candidate(v) && v.reservation_id === id),
  rentals: (offset?: number) => call(page("/rentals?active=true", offset), list(rental)),
  rental: (id: number) => call(`/rentals/${id}`, (v): v is RentalDetail => rentalDetail(v) && v.rental_id === id),
  late: (offset?: number) => call(page("/rentals/late", offset), list((v): v is Late => row(v) && decimal(v.late_seconds) &&
    ["afectada", "sin_impacto", "no_verificable"].some((status) => status === v.next_reservation_impact) &&
    (v.next_pickup_at === null ? v.next_reservation_id === null : timestamp(v.next_pickup_at) && identifier(v.next_reservation_id)) &&
    rental(v))),
  cleaning: (offset?: number) => call(page("/cleaning-tasks", offset), list((v): v is Cleaning => cleaning(v) && v.state === "pendiente")),
  completeCleaning: (id: string, key: string) => call(`/cleaning-tasks/${id}/complete`,
    (v): v is { released: boolean; vehicle_status: string; task: Cleaning } => fields(v, [], ["vehicle_status"]) &&
      typeof v.released === "boolean" && (!v.released || v.vehicle_status === "disponible") &&
      cleaning(v.task) && v.task.state === "completada" && v.task.id === id, { idempotency_key: key }),
  prepareDelivery: (id: number, revision: string) => call("/deliveries/preparations",
    (v): v is DeliveryPreparation => fields(v, [], ["id", "contract_sha256"]) && v.status === "preliminar" &&
      contract(v.contract) && v.contract.reservation_id === id &&
      Array.isArray(v.accessory_ids) && v.accessory_ids.every(identifier),
    { reservation_id: id, expected_revision: revision }),
  prepareReturn: (id: number, revision: string, inspection: ReturnInspection) => call(`/rentals/${id}/return/preparations`,
    (v): v is ReturnPreparation => fields(v, [], ["id", "act_sha256"]) && v.status === "preliminar" &&
      requirements(v.requirements) && charges(v.estimated_charges) &&
      fields(v.facts, ["driven_km", "missing_fuel_points"], ["late_seconds"]) &&
      Array.isArray(v.facts.missing_accessory_ids) && Array.isArray(v.facts.changed_accessory_ids),
    { expected_revision: revision, inspection }),
  confirmDelivery: (body: Confirmation & { reservation_id: number; contract_sha256: string; inspection: DeliveryInspection }) =>
    call("/deliveries", (v): v is { rental_id: number; confirmed_at: string } =>
      row(v) && identifier(v.rental_id) && v.reservation_id === body.reservation_id &&
      v.vehicle_id === body.inspection.vehicle_id && identifier(v.contract_id) && timestamp(v.confirmed_at), body),
  confirmReturn: (id: number, body: Confirmation & { act_sha256: string; inspection: ReturnInspection }) =>
    call(`/rentals/${id}/return`, (v): v is { return_id: number; received_at: string; financial_status: string; charges: Charge[]; vehicle_status: string } =>
      fields(v, ["return_id"], ["vehicle_status"]) && identifier(v.return_id) && v.rental_id === id &&
      timestamp(v.received_at) && v.financial_status === "no_liquidado" && charges(v.charges), body),
  upload: async (body: FormData, id: string) => {
    await call("/operation-evidence", (v): v is { id: string } => fields(v, [], ["id"]) && v.id === id, body);
  },
  access: (id: string) => call(`/operation-evidence/${id}/access`,
    (v): v is { url: string } => row(v) && typeof v.url === "string" && /^https:\/\//.test(v.url)),
  history: (returning: boolean, offset: number) => call(`/${returning ? "rentals" : "deliveries"}/history?offset=${offset}&limit=11`,
    list((v): v is History => fields(v, ["id", "rental_id", "vehicle_id"], ["occurred_at"]) &&
      Array.isArray(v.evidence_ids) && v.evidence_ids.every((id) => typeof id === "string") &&
      (v.contract === null || contract(v.contract)) && charges(v.charges))),
};

export function failedRequirements(error: unknown): Requirement[] {
  const value = error instanceof AuthApiError ? error.payload : undefined;
  return row(value) && row(value.detail) && requirements(value.detail.requirements) ? value.detail.requirements : [];
}
