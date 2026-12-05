"use client";

import { formatMoney } from "../../lib/format";
import type { quoteRental } from "../../lib/quotation";
import { usePreferences } from "../layout/preferences";

export function QuoteBreakdown({ quote }: { quote: ReturnType<typeof quoteRental> }) {
  const { t } = usePreferences();
  const rows = [
    ["Tarifa", quote.base], ["Temporada", quote.season], ["Extras", quote.extras],
    ["Cargos", quote.charges], ["Descuentos", -quote.discount], ["Total del alquiler", quote.total],
    ["Garantía", quote.guarantee], ["Adelanto", quote.advance],
  ] as const;
  return <dl className="breakdown">{rows.map(([label, value]) => <div key={label}>
    <dt>{t(label)}</dt><dd>{formatMoney(value)}</dd>
  </div>)}</dl>;
}
