from datetime import date, timedelta, timezone

from app.models.delivery import CustomerEligibility, PaymentVerification, RentalTerms, ReservationForHandover, VehicleFitness
from app.models.finance import advance_required
from app.schemas.delivery import DeliveryCheck


# Same UTC−4 convention used by the fleet service for La Paz.
LOCAL = timezone(timedelta(hours=-4))


def check(code: str, value: bool | None) -> DeliveryCheck:
    if value is None:
        return DeliveryCheck(code=code, status="no_verificable")
    return DeliveryCheck(code=code, status="verificado" if value else "incumplido")


def years_between(start: date, end: date) -> int:
    return end.year - start.year - ((end.month, end.day) < (start.month, start.day))


def all_verified(values: list[bool | None]) -> bool | None:
    if False in values:
        return False
    return True if values and None not in values else None


def customer_checks(reservation: ReservationForHandover, customer: CustomerEligibility | None) -> list[DeliveryCheck]:
    if customer is None:
        return [check(code, None) for code in (
            "cliente_habilitado", "documentos", "edad", "vigencia_licencia", "antiguedad_licencia", "experiencia",
        )]
    starts = reservation.starts_at.astimezone(LOCAL).date()
    ends = reservation.ends_at.astimezone(LOCAL).date()
    drivers = customer.drivers
    return [
        check("cliente_habilitado", customer.unblocked),
        check("documentos", all_verified([
            customer.identity_verified, customer.roster_verified, bool(drivers),
            *[value for driver in drivers for value in (driver.identity_verified, driver.authorized)],
        ])),
        check("edad", all_verified([
            years_between(driver.birth_date, starts) >= 21 if driver.birth_date else None for driver in drivers
        ])),
        check("vigencia_licencia", all_verified([
            driver.license_valid_until >= ends if driver.license_valid_until else None for driver in drivers
        ])),
        check("antiguedad_licencia", all_verified([
            years_between(driver.license_issued_on, starts) >= 1 if driver.license_issued_on else None
            for driver in drivers
        ])),
        check("experiencia", all_verified([driver.category_experience_met for driver in drivers])),
    ]


def payment_checks(terms: RentalTerms | None, payment: PaymentVerification | None) -> list[DeliveryCheck]:
    if terms is None or payment is None:
        return [check("adelanto", None), check("garantia", None)]
    currency_matches = payment.currency == terms.currency
    required_advance = payment.advance_required
    if required_advance is None:
        required_advance = advance_required(terms.confirmed_price)
    return [
        check("adelanto", all_verified([
            payment.advance_accredited,
            currency_matches and required_advance.is_finite() and required_advance >= 0
            and payment.advance_amount >= required_advance
            if payment.advance_references else None,
        ])),
        check("garantia", all_verified([
            payment.deposit_accredited,
            currency_matches and payment.deposit_amount >= terms.deposit_required
            and (payment.deposit_required is None or payment.deposit_required == terms.deposit_required)
            if payment.deposit_references else None,
        ])),
    ]


def fitness_checks(fitness: VehicleFitness | None) -> list[DeliveryCheck]:
    return [
        check("estado_vehiculo", fitness.operating_status == "disponible" if fitness else None),
        check("disponibilidad", fitness.available_for_reservation if fitness else None),
        check("rastreador", fitness.tracker_active if fitness else None),
        check("seguro_obligatorio", fitness.mandatory_insurance_valid if fitness else None),
        check("revision_tecnica", fitness.technical_inspection_valid if fitness else None),
        check("mantenimiento_urgente", fitness.no_urgent_maintenance if fitness else None),
        check("alquiler_incompatible", fitness.no_active_rental if fitness else None),
        check("traslado_incompatible", fitness.no_incompatible_transfer if fitness else None),
    ]
