from uuid import UUID

from app.models.rental_return import CleaningFitnessReader
from app.models.user import UserProfile
from app.repositories.rental_repository import CleaningStore
from app.schemas.rental_return import CleaningReceipt, CleaningTask
from app.services.delivery_service import DeliveryConflict, DeliveryNotFound, DeliveryService, DeliveryUnavailable


class CleaningService:
    def __init__(self, store: CleaningStore | None = None, fitness: CleaningFitnessReader | None = None) -> None:
        self.store = store
        self.fitness = fitness

    def queue(self, actor: UserProfile, offset: int, limit: int) -> list[CleaningTask]:
        if self.store is None:
            raise DeliveryUnavailable()
        branch = DeliveryService.branch(actor)
        # The repository orders the entire queue before pagination, using the approved departure criterion.
        return [
            task for task in self.store.cleaning_tasks(actor.id_perfil, branch, offset, limit)
            if task.branch_id == branch and task.state == "pendiente"
        ]

    def complete(self, actor: UserProfile, task_id: UUID, key: UUID) -> CleaningReceipt:
        if self.store is None or self.fitness is None:
            raise DeliveryUnavailable()
        branch = DeliveryService.branch(actor)
        if (receipt := self.store.replay_cleaning(actor.id_perfil, branch, task_id, key)) is not None:
            return receipt
        task = self.store.cleaning_task(actor.id_perfil, branch, task_id)
        if task is None or task.id != task_id or task.branch_id != branch:
            raise DeliveryNotFound()
        if task.state != "pendiente":
            raise DeliveryConflict("limpieza_ya_completada")
        fitness = self.fitness.release_conditions(task)
        release = fitness is not None and fitness.may_release(task.vehicle_id)
        return self.store.complete_cleaning(actor.id_perfil, branch, task_id, key, release)
