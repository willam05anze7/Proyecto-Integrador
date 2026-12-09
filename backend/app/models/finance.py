from decimal import ROUND_CEILING, Decimal, localcontext
from typing import Literal

PaymentKind = Literal["adelanto", "parcial", "final", "cargo"]
PaymentMethod = Literal["efectivo", "tarjeta", "transferencia", "qr"]
Accreditation = Literal["registrado", "acreditado", "no_verificable"]


def advance_required(total: Decimal) -> Decimal:
    with localcontext() as context:
        context.prec = max(28, len(total.as_tuple().digits) + 2, total.adjusted() + 4)
        return (total * Decimal("0.30")).quantize(Decimal("0.01"), rounding=ROUND_CEILING)
