from dataclasses import dataclass
from decimal import Decimal
from uuid import UUID


class PricingNotFoundError(Exception):
    """A requested pricing resource does not exist."""


class PricingConflictError(Exception):
    """A pricing resource conflicts with current persisted data."""


class PricingRuleError(Exception):
    """A requested price or discount violates the business rules."""


@dataclass(frozen=True)
class QuoteLine:
    name: str
    quantity: int
    unit_price: Decimal
    total: Decimal
    extra_id: int | None = None


@dataclass(frozen=True)
class RentalQuote:
    days: int
    base: Decimal
    season: Decimal
    extras: Decimal
    mileage_plan: Decimal
    excess_kilometers: Decimal
    discount: Decimal
    subtotal: Decimal
    total: Decimal
    guarantee: Decimal
    advance: Decimal
    season_name: str | None
    mileage_plan_name: str | None
    lines: tuple[QuoteLine, ...]
    fingerprint: str
    discount_request_id: UUID | None = None
    season_id: int | None = None
    daily_km: int | None = None
    excess_km_rate: Decimal | None = None
    reservation_fingerprint: str | None = None
    charges: Decimal = Decimal("0")

    def as_response(self) -> dict:
        return {
            "days": self.days,
            "base": self.base,
            "season": self.season,
            "extras": self.extras,
            "mileage_plan": self.mileage_plan,
            "excess_kilometers": self.excess_kilometers,
            "discount": self.discount,
            "subtotal": self.subtotal,
            "total": self.total,
            "guarantee": self.guarantee,
            "advance": self.advance,
            "charges": self.charges,
            "season_name": self.season_name,
            "mileage_plan_name": self.mileage_plan_name,
            "lines": [
                {
                    "name": line.name,
                    "quantity": line.quantity,
                    "unit_price": line.unit_price,
                    "total": line.total,
                }
                for line in self.lines
            ],
            "fingerprint": self.fingerprint,
            "reservation_fingerprint": self.reservation_fingerprint,
            "discount_request_id": str(self.discount_request_id) if self.discount_request_id else None,
        }
