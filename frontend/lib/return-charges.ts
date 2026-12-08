import { DAY_IN_MILLISECONDS, HOUR_IN_MILLISECONDS } from "./constants";

export const demoChargeRates = {
  hoursGrace: 1, lateHour: 35, includedKmPerDay: 200, extraKm: 1.5, fuelPoint: 5, cleaning: 80,
};

export type ReturnRates = typeof demoChargeRates;
type ReturnInput = {
  deliveryTime: number; scheduledReturn: number; actualReturn: number;
  deliveryMileage: number; returnMileage: number; deliveryFuel: number; returnFuel: number;
  cleanliness: "clean" | "needsCleaning"; damage: number;
};

const round = (value: number) => Number(value.toFixed(2));

export function calculateReturnCharges(input: ReturnInput, rates: ReturnRates) {
  const hoursLate = Math.max(0, (input.actualReturn - input.scheduledReturn) / HOUR_IN_MILLISECONDS - rates.hoursGrace);
  const rentalDays = Math.max(1, Math.ceil((input.scheduledReturn - input.deliveryTime) / DAY_IN_MILLISECONDS));
  const distance = Math.max(0, input.returnMileage - input.deliveryMileage - rates.includedKmPerDay * rentalDays);
  const fuelMissing = Math.max(0, input.deliveryFuel - input.returnFuel);
  return {
    cargo_retraso: round(Math.ceil(hoursLate) * rates.lateHour),
    cargo_km_extra: round(distance * rates.extraKm),
    cargo_combustible: round(fuelMissing * rates.fuelPoint),
    cargo_limpieza: input.cleanliness === "needsCleaning" ? rates.cleaning : 0,
    cargo_danos: round(Math.max(0, input.damage)),
  };
}

export type ReturnCharges = ReturnType<typeof calculateReturnCharges>;

export function readFuel(value: string) {
  if (value.toLowerCase() === "lleno") return 100;
  const percent = Number(value.replace("%", ""));
  if (!value.trim() || !Number.isFinite(percent) || percent < 0 || percent > 100) throw new Error("invalidFuel");
  return percent;
}
