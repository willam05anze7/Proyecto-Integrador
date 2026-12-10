from datetime import datetime
from decimal import Decimal, localcontext
from typing import Literal, TypedDict

from app.models.user import UserProfile
from app.repositories.workshop_incident_repository import OperationsStore
from app.schemas.workshop_incidents import OperationalInput


class OperationNotFound(Exception):
    pass


class FitnessResult(TypedDict):
    status: Literal["apto", "no_apto", "no_verificable"]
    reasons: list[str]
    missing: list[str]


class VehicleFitnessService:
    @staticmethod
    def evaluate(checks: dict[str, bool | None]) -> FitnessResult:
        failed = [name for name, state in checks.items() if state is False]
        missing = [name for name, state in checks.items() if state is None]
        return {"status": "no_apto" if failed else "no_verificable" if missing else "apto",
                "reasons": failed, "missing": missing}

    @classmethod
    def from_projection(cls, data: object) -> FitnessResult:
        fields = (
            "fuera_de_taller", "sin_mantenimiento_urgente", "seguro_obligatorio", "revision_tecnica",
            "sin_alquiler_abierto", "sin_traslado_incompatible", "sin_limpieza_pendiente",
            "sin_incidente_incompatible",
        )
        source = data if isinstance(data, dict) else {}
        return cls.evaluate({key: source.get(key) if type(source.get(key)) is bool else None for key in fields})


class MaintenancePolicy:
    @staticmethod
    def oil_service_due(last_verified_mileage: int | None, current_mileage: int) -> tuple[int, bool] | None:
        if last_verified_mileage is None or not 0 <= last_verified_mileage <= current_mileage:
            return None
        return last_verified_mileage + 5000, current_mileage - last_verified_mileage >= 4500


class IncidentAssessment:
    @staticmethod
    def responsible_rental(
        occurred_at: datetime, assignments: tuple[tuple[int, datetime, datetime], ...],
    ) -> int | None:
        matches = {rental for rental, start, end in assignments if start <= occurred_at < end}
        return next(iter(matches)) if len(matches) == 1 else None

    @staticmethod
    def attributable(repair: Decimal, coverage: Decimal | None, *,
                     exclusion_verified: bool, lost_income: Decimal | None,
                     responsibility_authorized: bool) -> Decimal | None:
        if not responsibility_authorized or not repair.is_finite() or repair < 0:
            return None
        with localcontext() as precision:
            precision.prec = 40
            if exclusion_verified:
                return repair + lost_income if lost_income is not None and lost_income.is_finite() and lost_income >= 0 else None
            if coverage is None or not coverage.is_finite() or not 0 <= coverage <= repair:
                return None
            return repair - coverage


class WorkshopIncidentService:
    def __init__(self, store: OperationsStore) -> None:
        self.store = store

    def run(self, actor: UserProfile, domain: str, action: str, *, record: int | None = None,
            request: OperationalInput | None = None, filters: dict[str, object] | None = None,
            offset: int = 0, limit: int = 25) -> object:
        customer_report = actor.tipo_perfil == "cliente" and domain == "incident" and action == "create_incident"
        if not customer_report and (actor.tipo_perfil != "empleado" or not actor.id_sucursal):
            raise OperationNotFound()
        result = self.store.execute(f"autoruta_{domain}_operation", {
            "p_actor": actor.id_perfil, "p_branch": None if customer_report else actor.id_sucursal,
            "p_action": "customer_incident" if customer_report else action,
            "p_record": record, "p_offset": offset, "p_limit": limit,
            "p_data": request.model_dump(mode="json") if request else filters or {},
        })
        return VehicleFitnessService.from_projection(result) if action == "fitness" else result
