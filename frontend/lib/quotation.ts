import { calculateAdvance } from "./advance";
import { DAY_IN_MILLISECONDS } from "./constants";
import { readLocalDateTime } from "./format";

const DAYS_PER_WEEK = 7;
const DAYS_PER_MONTH = 30;

type QuotationInput = {
  pickup: string;
  dropoff: string;
  day: number;
  week?: number;
  month?: number;
  extras: number;
  guarantee: number;
  season?: number;
  seasonPercent?: number;
  charges?: number;
  discount?: number;
};

export function quoteRental(input: QuotationInput) {
  const days = Math.ceil((readLocalDateTime(input.dropoff).getTime() - readLocalDateTime(input.pickup).getTime()) / DAY_IN_MILLISECONDS);
  if (!Number.isSafeInteger(days) || days < 1 || input.day <= 0) throw new Error("invalidQuotation");
  const rates = [0];
  for (let day = 1; day <= days; day++) {
    const candidates = [rates[day - 1] + input.day];
    if (input.week && day >= DAYS_PER_WEEK) candidates.push(rates[day - DAYS_PER_WEEK] + input.week);
    if (input.month && day >= DAYS_PER_MONTH) candidates.push(rates[day - DAYS_PER_MONTH] + input.month);
    rates.push(Math.min(...candidates));
  }
  const base = rates[days];
  const season = (input.season ?? 0) + (input.seasonPercent ? Math.round(base * input.seasonPercent) / 100 : 0);
  const charges = input.charges ?? 0;
  const discount = input.discount ?? 0;
  const total = Math.max(0, base + season + input.extras + charges - discount);
  const advance = calculateAdvance(total);
  return { days, base, season, extras: input.extras, charges, discount, total, guarantee: input.guarantee, advance };
}
