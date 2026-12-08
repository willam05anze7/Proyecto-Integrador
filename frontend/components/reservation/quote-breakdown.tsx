"use client";

import { formatMoney } from "../../lib/format";
import type { quoteRental } from "../../lib/quotation";
import type { RentalQuote } from "../../app/services/pricing.service";
import { usePreferences } from "../layout/preferences";

type DemoQuote = ReturnType<typeof quoteRental>;
type QuoteView = DemoQuote | RentalQuote;

export function QuoteBreakdown({ quote }: { quote: QuoteView }) {
  const { t } = usePreferences();
  const charges = "charges" in quote ? quote.charges : 0;
  const mileage = "mileage_plan" in quote ? quote.mileage_plan : 0;
  const excess = "excess_kilometers" in quote ? quote.excess_kilometers : 0;
  const rows = [
    ["Tarifa", quote.base], ["Temporada", quote.season], ["Extras", quote.extras],
    ["Plan de kilometraje", mileage], ["Kilómetros adicionales", excess],
    ["Cargos", charges], ["Descuentos", -quote.discount], ["Total del alquiler", quote.total],
    ["Garantía", quote.guarantee], ["Adelanto", quote.advance],
  ] as const;
  return <dl className="breakdown">{rows.map(([label, value]) => <div key={label}>
    <dt>{t(label)}</dt><dd>{formatMoney(value)}</dd>
  </div>)}</dl>;
}
