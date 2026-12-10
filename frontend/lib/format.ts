export const TIME_ZONE = "America/La_Paz";
export const LOCAL_OFFSET = "-04:00";

export function formatMoney(amount: number | string) {
  const formatter = new Intl.NumberFormat("es-BO", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  if (typeof amount === "number") return `Bs. ${formatter.format(amount)}`;
  if (!/^\d+(\.\d{1,2})?$/.test(amount)) return "Bs. —";
  const [whole, fraction = ""] = amount.split(".");
  const parts = formatter.formatToParts(BigInt(whole));
  return `Bs. ${parts.map((part) => part.type === "fraction" ? fraction.padEnd(2, "0") : part.value).join("")}`;
}

export function formatDateTime(date: Date) {
  return new Intl.DateTimeFormat("es-BO", {
    timeZone: TIME_ZONE, day: "2-digit", month: "2-digit", year: "numeric",
    hour: "2-digit", minute: "2-digit", hourCycle: "h23",
  }).format(date).replace(",", "");
}

export function readLocalDateTime(value: string) {
  return new Date(`${value}${LOCAL_OFFSET}`);
}
