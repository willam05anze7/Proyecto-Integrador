import { DEMO_RULES, HOUR_IN_MILLISECONDS } from "./constants";

const CENTS_PER_UNIT = 100;

export function calculateAdvance(total: number) {
  return Math.round(total * DEMO_RULES.advanceRate * CENTS_PER_UNIT) / CENTS_PER_UNIT;
}

export function advanceExpiresAt(now = Date.now()) {
  return now + DEMO_RULES.advanceDeadlineHours * HOUR_IN_MILLISECONDS;
}

export function advanceIsExpired(deadline: number | undefined, now = Date.now()) {
  return deadline !== undefined && now >= deadline;
}
