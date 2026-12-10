import logging
from datetime import date

from app.models.customer import CustomerNotFoundError, CustomerRecord, CustomerValidationError
from app.repositories.customer_repository import CustomerRepository
from app.schemas.customer import (
    CustomerEditRequest,
    CustomerHistoryResponse,
    CustomerLicenseRequest,
    CustomerSelfEditRequest,
    CustomerStatusRequest,
    EligibilityResult,
)

logger = logging.getLogger(__name__)

HISTORY_LIMIT = 100


class CustomerService:
    def __init__(self, repository: CustomerRepository) -> None:
        self.repository = repository

    # ------------------------------------------------------------------
    # Lecturas
    # ------------------------------------------------------------------

    def list_customers(
        self, search: str = "", estado: str | None = None,
        offset: int = 0, limit: int = 50,
    ) -> list[CustomerRecord]:
        return self.repository.list(search.strip(), estado, offset, limit)

    def get(self, customer_id: int) -> CustomerRecord:
        customer = self.repository.get(customer_id)
        if customer is None:
            raise CustomerNotFoundError()
        return customer

    def get_by_auth(self, auth_user_id: str) -> CustomerRecord:
        customer = self.repository.get_by_auth(auth_user_id)
        if customer is None:
            raise CustomerNotFoundError()
        return customer

    # ------------------------------------------------------------------
    # Escrituras de empleados (via RPC)
    # ------------------------------------------------------------------

    def edit(self, actor_id: int, customer_id: int, data: CustomerEditRequest) -> CustomerRecord:
        self.get(customer_id)
        self.repository.write("edit", actor_id, customer_id, data.model_dump(exclude_unset=True, mode="json"))
        updated = self.get(customer_id)
        logger.info("Customer edited", extra={"actor_id": actor_id, "customer_id": customer_id})
        return updated

    def update_status(self, actor_id: int, customer_id: int, data: CustomerStatusRequest) -> CustomerRecord:
        self.get(customer_id)
        self.repository.write("update_status", actor_id, customer_id, data.model_dump(mode="json"))
        updated = self.get(customer_id)
        logger.info(
            "Customer status changed",
            extra={"actor_id": actor_id, "customer_id": customer_id, "estado": data.estado},
        )
        return updated

    def register_company(self, actor_id: int, customer_id: int) -> dict:
        return self.repository.register_company(actor_id, customer_id)

    def update_license(self, actor_id: int, customer_id: int, data: CustomerLicenseRequest) -> CustomerRecord:
        self.get(customer_id)
        self.repository.write("update_license", actor_id, customer_id, data.model_dump(mode="json"))
        updated = self.get(customer_id)
        logger.info("Customer license updated", extra={"actor_id": actor_id, "customer_id": customer_id})
        return updated

    # ------------------------------------------------------------------
    # Autoedición del cliente
    # ------------------------------------------------------------------

    def self_edit(self, customer_id: int, data: CustomerSelfEditRequest) -> CustomerRecord:
        self.get(customer_id)
        changes = data.model_dump(exclude_unset=True)
        self.repository.self_update(customer_id, changes)
        return self.get(customer_id)

    # ------------------------------------------------------------------
    # Historial
    # ------------------------------------------------------------------

    def history(self, customer_id: int, branch: int) -> CustomerHistoryResponse:
        self.get(customer_id)
        return CustomerHistoryResponse(
            reservas=None,
            alquileres=self.repository.history_rentals(customer_id, branch, HISTORY_LIMIT),
            pagos=None, garantias=None, incidentes=None, facturas=None,
            no_disponible=["reservas", "pagos", "garantias", "incidentes", "facturas"],
        )

    # ------------------------------------------------------------------
    # Elegibilidad — servicio para el módulo de reservas
    # ------------------------------------------------------------------

    def check_eligibility(
        self,
        customer_id: int,
        category_id: int,
        rental_end: date,
        rental_start: date | None = None,
    ) -> EligibilityResult:
        """
        Verifica si un cliente puede alquilar un vehículo de una categoría dada
        hasta la fecha de fin del alquiler.

        Reglas actuales:
        - El cliente debe existir y estar activo.
        - Debe tener al menos 21 años.
        - Debe tener licencia registrada y vigente hasta rental_end.

        - La licencia debe tener al menos max(1, categoria.experiencia_minima_anos)
          años desde su expedición a la fecha de recogida (rental_start, o hoy).
        """
        try:
            customer = self.get(customer_id)
        except CustomerNotFoundError:
            return EligibilityResult(elegible=False, motivo="El cliente no existe.")

        if customer.estado.strip().lower() != "activo":
            return EligibilityResult(
                elegible=False,
                motivo=f"La cuenta del cliente está {customer.estado.lower()}.",
            )

        # Verificar edad mínima.
        today = date.today()
        birth = customer.fecha_nacimiento
        if isinstance(birth, str):
            birth = date.fromisoformat(birth)
        age = today.year - birth.year - ((today.month, today.day) < (birth.month, birth.day))
        if age < 21:
            return EligibilityResult(elegible=False, motivo="El cliente no tiene la edad mínima requerida (21 años).")

        # Verificar licencia.
        if not customer.numero_licencia:
            return EligibilityResult(elegible=False, motivo="El cliente no tiene licencia de conducir registrada.")

        venc = customer.vencimiento_licencia
        if isinstance(venc, str):
            venc = date.fromisoformat(venc)
        if venc is None or venc < rental_end:
            return EligibilityResult(
                elegible=False,
                motivo="La licencia del cliente vence antes de la fecha de devolución.",
            )

        # Experiencia mínima: la licencia debe tener al menos max(1, experiencia de la categoría)
        # años de antigüedad al momento de la recogida (misma regla que la autoridad 'experience').
        minimum = self.repository.get_category_min_experience(category_id)
        if minimum is None:
            return EligibilityResult(elegible=False, verificable=False, motivo="La categoría no se pudo verificar.")
        issued = getattr(customer, "fecha_expedicion_licencia", None)
        if isinstance(issued, str):
            issued = date.fromisoformat(issued)
        if issued is None:
            return EligibilityResult(
                elegible=False, verificable=False,
                motivo="Falta registrar la fecha de expedición de la licencia para verificar la experiencia.",
            )
        required = max(1, int(minimum))
        reference = rental_start or today
        try:
            threshold = reference.replace(year=reference.year - required)
        except ValueError:  # 29 de febrero
            threshold = reference.replace(year=reference.year - required, day=28)
        if issued > threshold:
            return EligibilityResult(
                elegible=False,
                motivo=f"La licencia necesita al menos {required} año(s) de antigüedad para esta categoría.",
            )
        return EligibilityResult(elegible=True)
