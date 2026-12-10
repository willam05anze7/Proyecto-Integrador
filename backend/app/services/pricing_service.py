import hashlib
import json
from datetime import datetime, timedelta, timezone
from decimal import Decimal, ROUND_CEILING, ROUND_HALF_UP
from uuid import UUID
from zoneinfo import ZoneInfo, ZoneInfoNotFoundError

from app.models.finance import advance_required

from app.models.pricing import (
    PricingConflictError,
    PricingNotFoundError,
    PricingRuleError,
    QuoteLine,
    RentalQuote,
)
from app.repositories.pricing_repository import PricingRepository
from app.schemas.pricing import QuoteInput

CENT = Decimal("0.01")
ZERO = Decimal("0.00")
try:
    LA_PAZ = ZoneInfo("America/La_Paz")
except ZoneInfoNotFoundError:
    # Current rental quotes follow the same UTC−4 convention as Delivery.
    LA_PAZ = timezone(timedelta(hours=-4))
WEEK_DAYS = 7
MONTH_DAYS = 30
ADVANCE_RATE = Decimal("0.30")


def money(value: Decimal) -> Decimal:
    return value.quantize(CENT, rounding=ROUND_HALF_UP)


def decimal_value(value: object) -> Decimal:
    return Decimal(str(value))


class PricingService:
    def __init__(self, repository: PricingRepository) -> None:
        self.repository = repository

    def catalog_options(self) -> dict:
        return {
            "categories": self.repository.categories(),
            "extras": self.repository.extras(),
            "mileage_plans": self.repository.mileage_plans(active_only=True),
        }

    def list_rates(self) -> list[dict]:
        return self.repository.rates()

    def list_seasons(self) -> list[dict]:
        return self.repository.seasons()

    def list_extras(self) -> list[dict]:
        return self.repository.extras()

    def list_mileage_plans(self) -> list[dict]:
        return self.repository.mileage_plans()

    def list_discount_rules(self) -> list[dict]:
        return self.repository.discount_rules()

    def write(self, action: str, actor: int, kind: str, item: int | UUID | None, values: dict) -> dict:
        return self.repository.write(action, actor, kind, item, values)

    def quote(self, values: QuoteInput, actor_id: int | None = None, actor_role: str | None = None,
              discount_percent: Decimal = ZERO, discount_rule_id: UUID | None = None,
              discount_request_id: UUID | None = None, young_driver_daily: Decimal = ZERO) -> RentalQuote:
        selected_discounts = sum((
            discount_percent != ZERO,
            discount_rule_id is not None,
            discount_request_id is not None,
        ))
        if selected_discounts > 1:
            raise PricingRuleError("Usa una sola modalidad de descuento.")
        basis = self._quote_basis(values, young_driver_daily)
        percentage = discount_percent
        if discount_rule_id is not None:
            if actor_id is None:
                raise PricingRuleError("Inicia sesión para aplicar descuentos.")
            rule = self.repository.discount_rule(discount_rule_id)
            if rule is None:
                raise PricingNotFoundError()
            today = self._local_datetime(values.fecha_inicio).date().isoformat()
            if (not rule["activo"] or (rule["fecha_inicio"] and today < rule["fecha_inicio"])
                    or (rule["fecha_fin"] and today > rule["fecha_fin"])):
                raise PricingRuleError("La regla de descuento no está vigente.")
            percentage = decimal_value(rule["porcentaje"])

        approved_request = None
        if discount_request_id is not None:
            if actor_id is None:
                raise PricingRuleError("Inicia sesión para usar una autorización.")
            approved_request = self.repository.discount_request(discount_request_id)
            if approved_request is None:
                raise PricingNotFoundError()
            if approved_request["estado"] != "aprobada" or approved_request["solicitante"] != actor_id:
                raise PricingRuleError("La autorización no está disponible para esta cuenta.")
            if approved_request["huella_cotizacion"] != basis.fingerprint:
                raise PricingConflictError("La cotización cambió; solicita una nueva autorización.")
            if discount_percent and discount_percent != decimal_value(approved_request["porcentaje"]):
                raise PricingRuleError("El porcentaje no coincide con la autorización.")
            percentage = decimal_value(approved_request["porcentaje"])

        self._validate_discount(actor_role, percentage, discount_request_id is not None)
        discount = money(basis.subtotal * percentage / Decimal("100"))
        total = max(ZERO, basis.subtotal - discount)
        return RentalQuote(
            days=basis.days, base=basis.base, season=basis.season, extras=basis.extras,
            mileage_plan=basis.mileage_plan, excess_kilometers=basis.excess_kilometers,
            discount=discount, subtotal=basis.subtotal, total=total,
            guarantee=basis.guarantee, advance=advance_required(total),
            season_name=basis.season_name, mileage_plan_name=basis.mileage_plan_name,
            lines=basis.lines, fingerprint=basis.fingerprint,
            discount_request_id=discount_request_id,
            season_id=basis.season_id,
            daily_km=basis.daily_km, excess_km_rate=basis.excess_km_rate,
            reservation_fingerprint=basis.reservation_fingerprint,
            charges=basis.charges,
        )

    def request_discount(self, actor_id: int, actor_role: str, values: QuoteInput,
                         percentage: Decimal, reason: str) -> dict:
        if actor_role not in {"counter", "billing"}:
            raise PricingRuleError("Este perfil no puede solicitar descuentos.")
        if actor_role == "billing" and percentage <= Decimal("10"):
            raise PricingRuleError("El cajero puede aplicar directamente descuentos de hasta 10%.")
        basis = self._quote_basis(values)
        return self.repository.submit_discount(
            actor_id, str(percentage), str(basis.subtotal), basis.fingerprint, reason,
        )

    def decide_discount(self, actor_id: int, request_id: UUID, approved: bool) -> dict:
        return self.repository.decide_discount(actor_id, request_id, approved)

    def list_discount_requests(self, actor_id: int, actor_role: str, pending_only: bool = True) -> list[dict]:
        return self.repository.discount_requests(
            actor=None if actor_role == "owner" else actor_id,
            pending_only=pending_only,
        )

    def _quote_basis(self, values: QuoteInput, young_driver_daily: Decimal = ZERO) -> RentalQuote:
        vehicle = self.repository.vehicle_pricing(values.id_vehiculo)
        if vehicle is None:
            raise PricingNotFoundError()
        rates = vehicle.get("rates")
        if rates is None:
            raise PricingRuleError("La categoría del vehículo todavía no tiene tarifas configuradas.")

        start = self._local_datetime(values.fecha_inicio)
        end = self._local_datetime(values.fecha_fin)
        seconds = Decimal(str((end - start).total_seconds()))
        if seconds <= 0:
            raise PricingRuleError("La devolución debe ser posterior a la recogida.")
        days = int((seconds / Decimal("86400")).to_integral_value(rounding=ROUND_CEILING))
        if days < 1:
            raise PricingRuleError("La duración mínima del alquiler es un día.")

        base = self._best_rate(
            days,
            decimal_value(rates["tarifa_dia"]),
            decimal_value(rates["tarifa_semana"]),
            decimal_value(rates["tarifa_mes"]),
        )
        season_rows = self.repository.season_for_date(start.date().isoformat())
        if len(season_rows) > 1:
            raise PricingConflictError("Hay temporadas superpuestas; revisa la configuración.")
        season_name = None
        season_id = None
        season_amount = ZERO
        if season_rows:
            season = season_rows[0]
            season_name = season["nombre"]
            season_id = season.get("id_temporada")
            season_amount = money(base * decimal_value(season["porcentaje_incremento"]) / Decimal("100"))

        selected_ids = [item.id_extra for item in values.extras]
        extra_rows = self.repository.extras(selected_ids)
        if len(extra_rows) != len(selected_ids):
            raise PricingNotFoundError()
        lines: list[QuoteLine] = []
        extra_total = ZERO
        for requested in values.extras:
            row = next(item for item in extra_rows if item["id_extra"] == requested.id_extra)
            unit = money(decimal_value(row["costo_unitario"]))
            line_total = money(unit * requested.cantidad)
            extra_total += line_total
            lines.append(QuoteLine(row["nombre"], requested.cantidad, unit, line_total, requested.id_extra))

        mileage_total = ZERO
        excess_kilometers = ZERO
        mileage_name = None
        daily_km = None
        excess_km_rate = None
        if values.id_plan_kilometraje:
            plan = self.repository.mileage_plan(values.id_plan_kilometraje)
            if plan is None:
                raise PricingNotFoundError()
            mileage_name = plan["nombre"]
            mileage_total = money(decimal_value(plan["costo_diario"]) * days)
            daily_km = int(plan["kilometros_diarios"])
            excess_km_rate = decimal_value(plan["costo_kilometro_adicional"])
            included = daily_km * days
            extra_km = max(0, values.kilometros_estimados - included)
            excess_kilometers = money(excess_km_rate * extra_km)
            if extra_km:
                lines.append(QuoteLine(
                    "Kilómetros adicionales", extra_km,
                    money(excess_km_rate), excess_kilometers,
                ))
            lines.append(QuoteLine(
                f"Plan de kilometraje: {mileage_name}", days,
                money(decimal_value(plan["costo_diario"])), mileage_total,
            ))

        driver_charge = money(young_driver_daily * days)
        if driver_charge > 0:
            lines.append(QuoteLine("Conductor joven", days, young_driver_daily, driver_charge))
        subtotal = money(base + season_amount + extra_total + mileage_total + excess_kilometers + driver_charge)
        canonical = {
            "vehiculo": values.id_vehiculo,
            "inicio": start.isoformat(timespec="seconds"),
            "fin": end.isoformat(timespec="seconds"),
            "dias": days,
            "extras": sorted((item.id_extra, item.cantidad) for item in values.extras),
            "plan": str(values.id_plan_kilometraje) if values.id_plan_kilometraje else None,
            "km": values.kilometros_estimados,
            "subtotal": str(subtotal),
        }
        fingerprint = hashlib.sha256(
            json.dumps(canonical, ensure_ascii=True, sort_keys=True, separators=(",", ":")).encode("utf-8")
        ).hexdigest()
        reservation_details = {
            "cotizacion": fingerprint,
            "base": str(money(base)),
            "temporada": season_id,
            "recargo_temporada": str(season_amount),
            "garantia": str(money(decimal_value(vehicle["monto_garantia"]))),
            "km_diarios": daily_km,
            "costo_km_adicional": str(excess_km_rate) if excess_km_rate is not None else None,
            "desglose": [
                (line.extra_id, line.name, str(line.unit_price), str(line.total))
                for line in sorted(lines, key=lambda line: (line.extra_id or 0, line.name))
            ],
        }
        reservation_fingerprint = hashlib.sha256(
            json.dumps(reservation_details, ensure_ascii=True, sort_keys=True, separators=(",", ":")).encode("utf-8")
        ).hexdigest()
        return RentalQuote(
            days=days, base=money(base), season=season_amount, extras=money(extra_total),
            mileage_plan=mileage_total, excess_kilometers=excess_kilometers, discount=ZERO,
            subtotal=subtotal, total=subtotal, guarantee=money(decimal_value(vehicle["monto_garantia"])),
            advance=ZERO, season_name=season_name, mileage_plan_name=mileage_name,
            lines=tuple(lines), fingerprint=fingerprint, season_id=season_id,
            daily_km=daily_km, excess_km_rate=excess_km_rate,
            reservation_fingerprint=reservation_fingerprint,
            charges=driver_charge,
        )

    @staticmethod
    def _best_rate(days: int, daily: Decimal, weekly: Decimal, monthly: Decimal) -> Decimal:
        totals = [ZERO] * (days + 1)
        for length in range(1, days + 1):
            totals[length] = totals[length - 1] + daily
            if weekly > 0 and length >= WEEK_DAYS:
                totals[length] = min(totals[length], totals[length - WEEK_DAYS] + weekly)
            if monthly > 0 and length >= MONTH_DAYS:
                totals[length] = min(totals[length], totals[length - MONTH_DAYS] + monthly)
        return totals[days]

    @staticmethod
    def _local_datetime(value: datetime) -> datetime:
        if value.tzinfo is None:
            return value
        return value.astimezone(LA_PAZ).replace(tzinfo=None)

    @staticmethod
    def _validate_discount(role: str | None, percentage: Decimal, approved: bool) -> None:
        if percentage == 0:
            return
        if role == "owner":
            return
        if approved and role in {"counter", "billing"}:
            return
        if role == "billing" and percentage <= Decimal("10"):
            return
        if role == "counter":
            raise PricingRuleError("El vendedor necesita autorización del administrador para aplicar descuentos.")
        if role == "billing":
            raise PricingRuleError("Los descuentos superiores a 10% requieren autorización del administrador.")
        raise PricingRuleError("Este perfil no puede aplicar descuentos.")
