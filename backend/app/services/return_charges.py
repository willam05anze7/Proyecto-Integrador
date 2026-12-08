from datetime import datetime
from decimal import Decimal, ROUND_CEILING, ROUND_FLOOR

from app.models.rental_return import ReturnChargePolicy
from app.schemas.delivery import ContractDocument
from app.schemas.rental_return import ChargeConcept, ChargeLine, OriginalInspection, ReturnFacts, ReturnInspection

LineParts = tuple[Decimal | None, str, Decimal | None, str]


def late_seconds(due_at: datetime, actual_at: datetime) -> Decimal:
    difference = actual_at - due_at
    seconds = Decimal(difference.days * 86400 + difference.seconds)
    return max(Decimal(0), seconds + Decimal(difference.microseconds).scaleb(-6))


class InspectionComparator:
    def compare(
        self, original: OriginalInspection, returned: ReturnInspection, due_at: datetime, received_at: datetime,
    ) -> ReturnFacts:
        original_by_id = {item.id: item.condition for item in original.accessories}
        return ReturnFacts(
            driven_km=returned.mileage - original.mileage,
            missing_fuel_points=max(0, original.fuel_percent - returned.fuel_percent),
            missing_accessory_ids=tuple(sorted(item.id for item in returned.accessories if not item.present)),
            changed_accessory_ids=tuple(sorted(
                item.id for item in returned.accessories
                if item.present and item.condition is not None and item.condition != original_by_id.get(item.id)
            )),
            condition_changed=returned.physical_condition != original.physical_condition,
            damages=returned.damages, cleaning=returned.cleaning, late_seconds=late_seconds(due_at, received_at),
        )


class ReturnChargeCalculator:
    def calculate(
        self, facts: ReturnFacts, terms: ContractDocument, policy: ReturnChargePolicy | None,
    ) -> tuple[ChargeLine, ...]:
        if policy is not None and (
            policy.currency != terms.currency or policy.reference != terms.return_policy_reference
            or not policy.version.strip()
        ):
            policy = None
        fuel_amount = Decimal(facts.missing_fuel_points)
        fuel, refill = self._fuel(fuel_amount, policy)
        km = self._mileage(facts.driven_km, terms, policy)
        late = self._late(facts.late_seconds, policy)
        clean = Decimal(1) if facts.cleaning == "especial" else Decimal(0)
        return (
            self._line("combustible", *fuel, terms=terms, policy=policy),
            self._line("llenado", *refill, terms=terms, policy=policy),
            self._line("kilometraje", *km, terms=terms, policy=policy),
            self._line("retraso", *late, terms=terms, policy=policy),
            self._line("limpieza", clean, "servicio", policy.special_cleaning_amount if policy else None,
                       "politica_limpieza_especial", terms=terms, policy=policy),
            self._line("danos", Decimal(len(facts.damages)), "observacion", None,
                       "requiere_determinacion_autorizada", terms=terms, policy=None),
            self._line("accesorios", Decimal(len(facts.missing_accessory_ids) + len(facts.changed_accessory_ids)), "accesorio", None,
                       "requiere_determinacion_autorizada", terms=terms, policy=None),
        )

    @staticmethod
    def _valid(value: Decimal | None) -> bool:
        return value is not None and value.is_finite() and value >= 0

    def _fuel(self, missing: Decimal, policy: ReturnChargePolicy | None) -> tuple[LineParts, LineParts]:
        if not missing:
            return (Decimal(0), "litro", None, "sin_faltante"), (Decimal(0), "servicio", None, "sin_faltante")
        if policy and self._valid(policy.liters_per_point) and policy.liters_per_point > 0:
            fuel = (missing * policy.liters_per_point, "litro", policy.fuel_per_liter, "precio_combustible")
        else:
            fuel = (missing, "punto_porcentual", None, "conversion_no_acreditada")
        return fuel, (Decimal(1), "servicio", policy.refill_fee if policy else None, "cargo_fijo_llenado")

    @staticmethod
    def _mileage(driven: int, terms: ContractDocument, policy: ReturnChargePolicy | None) -> LineParts:
        if terms.mileage_plan == "unlimited":
            return Decimal(0), "km", None, "plan_libre"
        if policy is None or policy.agreed_km_allowance is None or policy.agreed_km_allowance < 0:
            return None, "km", None, "limite_pactado_no_acreditado"
        excess = Decimal(max(0, driven - policy.agreed_km_allowance))
        return excess, "km", policy.per_extra_km, "exceso_sobre_limite_pactado"

    def _late(self, seconds: Decimal, policy: ReturnChargePolicy | None) -> LineParts:
        if seconds <= 3600:
            return Decimal(0), "hora", None, "dentro_de_tolerancia"
        if not policy or not self._valid(policy.late_day_threshold_hours) or policy.late_day_threshold_hours < 1:
            return None, "hora", None, "umbral_diario_no_configurado"
        if seconds > policy.late_day_threshold_hours * 3600:
            return Decimal(1), "dia", policy.late_daily, "umbral_diario_superado"
        if policy.hourly_rounding is None:
            return None, "hora", None, "redondeo_no_autorizado"
        hours = (seconds - 3600) / Decimal(3600)
        if policy.hourly_rounding == "up":
            hours = hours.to_integral_value(rounding=ROUND_CEILING)
        elif policy.hourly_rounding == "down":
            hours = hours.to_integral_value(rounding=ROUND_FLOOR)
        return hours, "hora", policy.late_hourly, "retraso_fuera_de_tolerancia"

    def _line(
        self, concept: ChargeConcept, quantity: Decimal | None, unit: str, rate: Decimal | None, reason: str,
        *, terms: ContractDocument, policy: ReturnChargePolicy | None,
    ) -> ChargeLine:
        if quantity == 0:
            status, amount = "no_aplicable", None
        elif quantity is None or not self._valid(rate):
            status, amount = "pendiente", None
        else:
            status, amount = "calculado", quantity * rate
        return ChargeLine(
            concept=concept, quantity=quantity, unit=unit, rate=rate if self._valid(rate) else None,
            reason=reason, status=status, amount=amount, currency=terms.currency,
            policy_reference=policy.reference if policy else None, policy_version=policy.version if policy else None,
        )
