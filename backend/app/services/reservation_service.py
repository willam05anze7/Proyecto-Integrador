from datetime import datetime
from decimal import Decimal

from app.models.reservation import ReservationConflict
from app.models.user import UserProfile
from app.repositories.reservation_repository import ReservationRepository
from app.schemas.pricing import QuoteInput
from app.schemas.reservation import ReservationChange, ReservationCreate, ReservationPeriod, ReservationQuote
from app.services.customer_service import CustomerService
from app.services.pricing_service import LA_PAZ, PricingService


class ReservationAvailability:
    def __init__(self, repository: ReservationRepository) -> None:
        self.repository = repository

    def available(self, period: ReservationPeriod, vehicle: int | None, branch: int | None,
                  offset: int, limit: int, category: int | None = None) -> list[int]:
        return self.repository.availability(
            p_start=period.fecha_inicio.isoformat(), p_end=period.fecha_fin.isoformat(),
            p_vehicle=vehicle, p_branch=branch, p_offset=offset, p_limit=limit, p_category=category,
        )


class ReservationService:
    def __init__(self, repository: ReservationRepository, customers: CustomerService,
                 pricing: PricingService) -> None:
        self.repository = repository
        self.customers = customers
        self.pricing = pricing

    def list(self, profile: UserProfile, **filters) -> list[dict]:
        return self.repository.lookup(profile, "list", **filters)

    def detail(self, profile: UserProfile, reservation: int) -> dict:
        return self.repository.lookup(profile, "detail", id_reserva=reservation)

    def create(self, profile: UserProfile, request: ReservationCreate, mobile: bool) -> dict:
        customer = self._customer(profile, request.id_cliente)
        if profile.tipo_perfil == "empleado":
            channel = request.canal_mostrador or "mostrador"
        else:
            if request.canal_mostrador is not None:
                raise ReservationConflict("El canal de esta reserva se obtiene de tu sesión.")
            channel = "movil" if mobile else "web"
        values = request.model_dump(mode="json", exclude={"id_cliente", "canal_mostrador"})
        values.update(id_cliente=customer, canal=channel)
        previous = self.repository.lookup(profile, "retry", **values)
        if previous is not None:
            return previous
        values.update(self._prepare(profile, values))
        return self.repository.write(profile, "create", **values)

    def change(self, profile: UserProfile, reservation: int, request: ReservationChange) -> dict:
        current = self.detail(profile, reservation)
        terms = current.get("condiciones_reserva")
        if not terms:
            raise ReservationConflict("La reserva requiere revisar sus condiciones originales.")
        values = request.model_dump(mode="json")
        replacement = request.id_vehiculo_reemplazo
        values.update(id_reserva=reservation, id_cliente=current["id_cliente"],
                      id_vehiculo=replacement or current["id_vehiculo"], extras=current["extras"],
                      id_plan_kilometraje=terms.get("id_plan_kilometraje"),
                      kilometros_estimados=terms["kilometros_estimados"])
        extending = current["estado"] == "en curso"
        values.update(self._prepare(profile, values, extending=extending))
        return self.repository.write(profile, "change", **values)

    def confirm(self, profile: UserProfile, reservation: int, revision: int) -> dict:
        current = self.detail(profile, reservation)
        evidence = self._eligibility(profile, current["id_cliente"], current["id_vehiculo"],
                                     datetime.fromisoformat(current["fecha_fin"]),
                                     datetime.fromisoformat(current["fecha_inicio"]))
        return self.repository.write(profile, "confirm", id_reserva=reservation,
                                     revision=revision, **evidence)

    def cancel(self, profile: UserProfile, reservation: int, revision: int, excepcion_reembolso: dict | None = None) -> dict:
        return self.repository.write(profile, "cancel", id_reserva=reservation, revision=revision,
                                     excepcion_reembolso=excepcion_reembolso)

    def quote(self, profile: UserProfile, request: ReservationQuote) -> dict:
        values = request.model_dump(mode="json")
        values["id_cliente"] = self._customer(profile, request.id_cliente)
        _, quote = self._customer_quote(profile, values)
        return quote.as_response()

    @staticmethod
    def _customer(profile: UserProfile, entered: int | None) -> int:
        customer = profile.id_perfil if profile.tipo_perfil == "cliente" else entered
        if not customer or (entered is not None and entered != customer):
            raise ReservationConflict("Selecciona un cliente autorizado.")
        return customer

    def _eligibility(self, profile: UserProfile, customer: int, vehicle: int, end: datetime,
                     start: datetime | None = None) -> dict:
        context = self.repository.lookup(profile, "context", id_cliente=customer, id_vehiculo=vehicle,
                                         fecha_inicio=start.isoformat() if start else None)
        result = self.customers.check_eligibility(customer, context["id_categoria"], end.date(),
                                                  rental_start=start.date() if start else None)
        if not result.elegible:
            raise ReservationConflict(result.motivo)
        return context

    def _customer_quote(self, profile: UserProfile, values: dict):
        inputs = QuoteInput(
            id_vehiculo=values["id_vehiculo"], fecha_inicio=values["fecha_inicio"], fecha_fin=values["fecha_fin"],
            id_plan_kilometraje=values.get("id_plan_kilometraje"), kilometros_estimados=values["kilometros_estimados"],
            extras=[{"id_extra": item["id_extra"], "cantidad": item["cantidad"]} for item in values["extras"]],
        )
        evidence = self._eligibility(profile, values["id_cliente"], inputs.id_vehiculo, inputs.fecha_fin, inputs.fecha_inicio)
        charge = Decimal(str(evidence.pop("recargo_diario", "0")))
        quote = self.pricing.quote(inputs, young_driver_daily=charge)
        return evidence, quote

    def _prepare(self, profile: UserProfile, values: dict, extending: bool = False) -> dict:
        if not extending and datetime.fromisoformat(values["fecha_inicio"]) <= datetime.now(LA_PAZ).replace(tzinfo=None):
            raise ReservationConflict("La recogida debe ser futura.")
        evidence, quote = self._customer_quote(profile, values)
        expected = values.get("huella_cotizacion")
        if not quote.reservation_fingerprint or quote.reservation_fingerprint != expected:
            raise ReservationConflict("La cotización cambió. Vuelve a consultar el precio.")
        snapshot = quote.as_response()
        snapshot.pop("lines")
        snapshot.pop("reservation_fingerprint")
        snapshot.update(
            fingerprint=quote.reservation_fingerprint, moneda="BOB", id_plan_kilometraje=values.get("id_plan_kilometraje"),
            kilometros_estimados=values["kilometros_estimados"], kilometros_diarios=quote.daily_km,
            costo_kilometro_adicional=quote.excess_km_rate,
        )
        return {
            **evidence, "id_temporada": quote.season_id,
            "cotizacion": {key: str(value) if isinstance(value, Decimal) else value for key, value in snapshot.items()},
            "extras_cotizados": [
                {"id_extra": line.extra_id, "cantidad": line.quantity, "precio_cobrado": str(line.unit_price)}
                for line in quote.lines if line.extra_id is not None
            ],
        }
