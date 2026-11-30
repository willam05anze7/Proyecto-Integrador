import { DEMO_RULES } from "./constants";
import { readLocalDateTime, TIME_ZONE } from "./format";

export function validateDates(start: string, end: string, now = Date.now()) {
  const pickup = readLocalDateTime(start).getTime();
  const dropoff = readLocalDateTime(end).getTime();
  if (!Number.isFinite(pickup) || !Number.isFinite(dropoff)) return "missingDates";
  if (pickup < now) return "pastDates";
  if (dropoff <= pickup) return "dateOrder";
}

export function isOfAge(birthDate: string, now = new Date()) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(birthDate)) return false;
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone: TIME_ZONE, year: "numeric", month: "2-digit", day: "2-digit",
  }).formatToParts(now);
  const today = Object.fromEntries(parts.map(({ type, value }) => [type, value]));
  const anniversary = `${Number(birthDate.slice(0, 4)) + DEMO_RULES.minimumAge}${birthDate.slice(4)}`;
  return anniversary <= `${today.year}-${today.month}-${today.day}`;
}
