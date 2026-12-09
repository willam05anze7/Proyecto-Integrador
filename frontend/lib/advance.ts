import { DEMO_RULES, HOUR_IN_MILLISECONDS } from "./constants";

const CENTS_PER_UNIT = 100;

export function calculateAdvance(total: number) {
  if (!Number.isFinite(total) || total < 0 || total > Number.MAX_SAFE_INTEGER / CENTS_PER_UNIT) return NaN;
  const cents = BigInt(total.toFixed(2).replace(".", ""));
  return Number((cents * BigInt(30) + BigInt(99)) / BigInt(100)) / CENTS_PER_UNIT;
}

export function demoBookingAdvance(booking: { costo_total: number; anticipo_requerido?: number }) {
  return booking.anticipo_requerido ??
    Math.round(booking.costo_total * DEMO_RULES.advanceRate * CENTS_PER_UNIT) / CENTS_PER_UNIT;
}

export function advanceExpiresAt(now = Date.now()) {
  return now + DEMO_RULES.advanceDeadlineHours * HOUR_IN_MILLISECONDS;
}

export function advanceIsExpired(deadline: number | undefined, now = Date.now()) {
  return deadline !== undefined && now >= deadline;
}
