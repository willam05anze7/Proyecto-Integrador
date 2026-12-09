import { requestJson, AuthApiError } from "./auth.service";
import { USE_MOCKS } from "./catalog.service";

export type PricingCategory = {
  id_categoria: number;
  nombre: string;
  tarifa: CategoryRate | null;
};

export type CategoryRate = {
  id_categoria: number;
  categoria: string;
  tarifa_dia: number;
  tarifa_semana: number;
  tarifa_mes: number;
  actualizado_en?: string;
};

export type PricingSeason = {
  id_temporada: number;
  nombre: string;
  fecha_inicio: string;
  fecha_fin: string;
  porcentaje_incremento: number;
};

export type PricingExtra = { id_extra: number; nombre: string; costo_unitario: number };
export type MileagePlan = {
  id: string;
  nombre: string;
  kilometros_diarios: number;
  costo_diario: number;
  costo_kilometro_adicional: number;
  activo: boolean;
};
export type DiscountRule = {
  id: string;
  nombre: string;
  porcentaje: number;
  fecha_inicio: string | null;
  fecha_fin: string | null;
  activo: boolean;
};
export type DiscountRequest = {
  id: string;
  porcentaje: number;
  estado: "pendiente" | "aprobada" | "rechazada";
  motivo: string;
  solicitada_en: string;
  solicitante?: number;
};
export type QuoteInput = {
  id_vehiculo: number;
  fecha_inicio: string;
  fecha_fin: string;
  extras: { id_extra: number; cantidad: number }[];
  id_plan_kilometraje?: string;
  kilometros_estimados?: number;
};
export type RentalQuote = {
  days: number;
  base: number;
  season: number;
  extras: number;
  mileage_plan: number;
  excess_kilometers: number;
  discount: number;
  subtotal: number;
  total: number;
  guarantee: number;
  advance: string;
  season_name: string | null;
  mileage_plan_name: string | null;
  fingerprint: string;
  reservation_fingerprint: string | null;
  charges: number;
  discount_request_id: string | null;
  lines: { name: string; quantity: number; unit_price: number; total: number }[];
};

export type PricingData = {
  categories: PricingCategory[];
  seasons: PricingSeason[];
  extras: PricingExtra[];
  mileagePlans: MileagePlan[];
  discounts: DiscountRule[];
};

type PricingOptions = {
  categories: PricingCategory[];
  seasons: PricingSeason[];
  extras: PricingExtra[];
  mileage_plans: MileagePlan[];
};

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null;
}

function quoteNumber(value: unknown) {
  if (typeof value === "number") return value;
  return typeof value === "string" && /^\d+(\.\d+)?$/.test(value) ? Number(value) : NaN;
}

export function parseQuote(value: unknown): RentalQuote {
  const invalid = () => new AuthApiError("El servicio devolvió una cotización inválida.", 502);
  if (!isRecord(value) || typeof value.fingerprint !== "string" || !/^[a-f0-9]{64}$/.test(value.fingerprint) ||
      !Array.isArray(value.lines)) throw invalid();
  const reservation_fingerprint = typeof value.reservation_fingerprint === "string" &&
    /^[a-f0-9]{64}$/.test(value.reservation_fingerprint) ? value.reservation_fingerprint : null;
  const amounts = Object.fromEntries(["days", "base", "season", "extras", "mileage_plan", "excess_kilometers",
    "discount", "subtotal", "total", "guarantee"].map((key) => [key, quoteNumber(value[key])]));
  const advance = value.advance;
  if (typeof advance !== "string" || !/^\d+(\.\d{1,2})?$/.test(advance)) throw invalid();
  if (Object.values(amounts).some((amount) => !Number.isFinite(amount) || amount < 0)) throw invalid();
  const lines = value.lines.map((line: unknown) => {
    if (!isRecord(line) || typeof line.name !== "string") throw invalid();
    const quantity = quoteNumber(line.quantity), unit_price = quoteNumber(line.unit_price), total = quoteNumber(line.total);
    if (![quantity, unit_price, total].every(Number.isFinite)) throw invalid();
    return { name: line.name, quantity, unit_price, total };
  });
  return { ...value, ...amounts, advance, lines, reservation_fingerprint, charges: quoteNumber(value.charges ?? 0) } as RentalQuote;
}

export async function getPricingOptions(): Promise<PricingOptions> {
  if (USE_MOCKS) {
    const { categories, extras, seasons } = await import("../mocks/catalog");
    return {
      categories: categories.map((category) => ({
        id_categoria: category.id_categoria,
        nombre: category.nombre,
        tarifa: null,
      })),
      seasons,
      extras,
      mileage_plans: [],
    };
  }
  const result = await requestJson("/api/pricing/options", { cache: "no-store" });
  if (!isRecord(result) || !Array.isArray(result.categories) || !Array.isArray(result.extras) ||
      !Array.isArray(result.mileage_plans)) {
    throw new AuthApiError("El servicio devolvió opciones de tarifas inválidas.", 502);
  }
  return {
    categories: result.categories as PricingCategory[],
    seasons: [],
    extras: result.extras as PricingExtra[],
    mileage_plans: result.mileage_plans as MileagePlan[],
  };
}

export async function loadPricingData(): Promise<PricingData> {
  if (USE_MOCKS) {
    const options = await getPricingOptions();
    return {
      categories: options.categories,
      seasons: options.seasons,
      extras: options.extras,
      mileagePlans: [],
      discounts: [],
    };
  }
  const [options, rates, seasons, extras, mileagePlans, discounts] = await Promise.all([
    getPricingOptions(),
    pricingRequest("/rates/categories"),
    pricingRequest("/seasons"),
    pricingRequest("/extras"),
    pricingRequest("/mileage-plans"),
    pricingRequest("/discounts"),
  ]);
  if (![rates, seasons, extras, mileagePlans, discounts].every(Array.isArray)) {
    throw new AuthApiError("El servicio devolvió datos de tarifas inválidos.", 502);
  }
  const ratesByCategory = new Map((rates as CategoryRate[]).map((rate) => [rate.id_categoria, rate]));
  return {
    categories: options.categories.map((category) => ({
      id_categoria: category.id_categoria,
      nombre: category.nombre,
      tarifa: ratesByCategory.get(category.id_categoria) ?? null,
    })),
    seasons: seasons as PricingSeason[],
    extras: extras as PricingExtra[],
    mileagePlans: mileagePlans as MileagePlan[],
    discounts: discounts as DiscountRule[],
  };
}

export async function pricingRequest(path: string, method = "GET", values?: object) {
  return requestJson(`/api/pricing${path}`, {
    method,
    cache: "no-store",
    body: values === undefined ? undefined : JSON.stringify(values),
  });
}

export async function getPricingQuote(values: QuoteInput, staff = false, extra?: {
  descuento_porcentaje?: number;
  id_regla_descuento?: string;
  id_solicitud_descuento?: string;
}) {
  const payload = await pricingRequest(staff ? "/quote/staff" : "/quote", "POST", { ...values, ...extra });
  return parseQuote(payload);
}

export async function submitDiscountRequest(
  values: QuoteInput & { porcentaje: number; motivo: string },
): Promise<DiscountRequest> {
  const payload = await pricingRequest("/discount-requests", "POST", values);
  if (!isRecord(payload) || typeof payload.id !== "string" || payload.estado !== "pendiente") {
    throw new AuthApiError("El servicio devolvió una solicitud de descuento inválida.", 502);
  }
  return payload as unknown as DiscountRequest;
}
