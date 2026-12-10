from datetime import datetime
from typing import Protocol
from uuid import UUID

from pydantic import TypeAdapter
from supabase import Client

from app.models.delivery import ReservationForHandover
from app.schemas.delivery import DeliveryConfirmation, DeliveryPreparation, DeliveryReceipt
from app.schemas.rental_return import (
    CleaningReceipt, CleaningTask, RentalDetail, RentalView, ReturnConfirmation, ReturnPreparation, ReturnReceipt,
)


class DeliveryStore(Protocol):
    def save_preparation(self, actor_id: int, branch_id: int, preparation: DeliveryPreparation) -> None: ...
    def preparation(self, actor_id: int, branch_id: int, preparation_id: UUID) -> DeliveryPreparation | None: ...
    def replay(
        self, actor_id: int, branch_id: int, key: UUID, intent_sha256: str,
    ) -> DeliveryReceipt | None: ...
    def confirm(
        self, actor_id: int, branch_id: int, request: DeliveryConfirmation, intent_sha256: str,
    ) -> DeliveryReceipt: ...


class ReturnStore(Protocol):
    def rentals(
        self, actor: int, branch: int, active: bool, rental_id: int | None, offset: int, limit: int,
    ) -> list[RentalView]: ...
    def rental(self, actor: int, branch: int, rental_id: int) -> RentalDetail | None: ...
    def late_rentals(self, actor: int, branch: int, as_of: datetime, offset: int, limit: int) -> list[RentalView]: ...
    def save_return_preparation(self, actor: int, branch: int, value: ReturnPreparation) -> None: ...
    def return_preparation(self, actor: int, branch: int, rental_id: int, key: UUID) -> ReturnPreparation | None: ...
    def replay_return(self, actor: int, branch: int, rental_id: int, key: UUID, intent: str) -> ReturnReceipt | None: ...
    def confirm_return(
        self, actor: int, branch: int, rental_id: int, request: ReturnConfirmation, intent: str, policy_version: str | None,
    ) -> ReturnReceipt: ...


class CleaningStore(Protocol):
    def cleaning_tasks(self, actor: int, branch: int, offset: int, limit: int) -> list[CleaningTask]: ...
    def cleaning_task(self, actor: int, branch: int, task_id: UUID) -> CleaningTask | None: ...
    def replay_cleaning(self, actor: int, branch: int, task_id: UUID, key: UUID) -> CleaningReceipt | None: ...
    def complete_cleaning(
        self, actor: int, branch: int, task_id: UUID, key: UUID, release_candidate: bool,
    ) -> CleaningReceipt: ...


class RentalRepository:
    """RPC adapter for delivery, returns and cleaning."""

    def __init__(self, client: Client) -> None:
        self.client = client

    def save_preparation(self, actor_id: int, branch_id: int, preparation: DeliveryPreparation) -> None:
        self.client.rpc("autoruta_prepare_delivery", {
            "p_actor": actor_id, "p_branch": branch_id, "p_preparation": preparation.model_dump(mode="json"),
        }).execute()

    def preparation(self, actor_id: int, branch_id: int, preparation_id: UUID) -> DeliveryPreparation | None:
        result = self.client.rpc("autoruta_delivery_preparation", {
            "p_actor": actor_id, "p_branch": branch_id, "p_id": str(preparation_id),
        }).execute().data
        return DeliveryPreparation.model_validate(result) if result is not None else None

    def replay(self, actor_id: int, branch_id: int, key: UUID, intent_sha256: str) -> DeliveryReceipt | None:
        result = self.client.rpc("autoruta_delivery_receipt", {
            "p_actor": actor_id, "p_branch": branch_id, "p_key": str(key), "p_intent_sha256": intent_sha256,
        }).execute().data
        return DeliveryReceipt.model_validate(result) if result is not None else None

    def confirm(
        self, actor_id: int, branch_id: int, request: DeliveryConfirmation, intent_sha256: str,
    ) -> DeliveryReceipt:
        result = self.client.rpc("autoruta_confirm_delivery", {
            "p_actor": actor_id, "p_branch": branch_id, "p_request": request.model_dump(mode="json"),
            "p_intent_sha256": intent_sha256,
        }).execute().data
        return DeliveryReceipt.model_validate(result)

    def rentals(self, actor: int, branch: int, active: bool, rental_id: int | None, offset: int, limit: int) -> list[RentalView]:
        result = self.client.rpc("autoruta_read_rentals", {
            "p_actor": actor, "p_branch": branch, "p_active": active, "p_rental": rental_id,
            "p_offset": offset, "p_limit": limit,
        }).execute().data
        return TypeAdapter(list[RentalView]).validate_python(result)

    def rental(self, actor: int, branch: int, rental_id: int) -> RentalDetail | None:
        result = self.client.rpc("autoruta_read_rental", {
            "p_actor": actor, "p_branch": branch, "p_rental": rental_id,
        }).execute().data
        return RentalDetail.model_validate(result) if result is not None else None

    def late_rentals(self, actor: int, branch: int, as_of: datetime, offset: int, limit: int) -> list[RentalView]:
        result = self.client.rpc("autoruta_late_rentals", {
            "p_actor": actor, "p_branch": branch, "p_as_of": as_of.isoformat(), "p_offset": offset, "p_limit": limit,
        }).execute().data
        return TypeAdapter(list[RentalView]).validate_python(result)

    def save_return_preparation(self, actor: int, branch: int, value: ReturnPreparation) -> None:
        self.client.rpc("autoruta_prepare_return", {
            "p_actor": actor, "p_branch": branch, "p_preparation": value.model_dump(mode="json"),
        }).execute()

    def return_preparation(self, actor: int, branch: int, rental_id: int, key: UUID) -> ReturnPreparation | None:
        result = self.client.rpc("autoruta_return_preparation", {
            "p_actor": actor, "p_branch": branch, "p_rental": rental_id, "p_id": str(key),
        }).execute().data
        return ReturnPreparation.model_validate(result) if result is not None else None

    def replay_return(self, actor: int, branch: int, rental_id: int, key: UUID, intent: str) -> ReturnReceipt | None:
        result = self.client.rpc("autoruta_return_receipt", {
            "p_actor": actor, "p_branch": branch, "p_rental": rental_id, "p_key": str(key), "p_intent_sha256": intent,
        }).execute().data
        return ReturnReceipt.model_validate(result) if result is not None else None

    def confirm_return(
        self, actor: int, branch: int, rental_id: int, request: ReturnConfirmation, intent: str, policy_version: str | None,
    ) -> ReturnReceipt:
        result = self.client.rpc("autoruta_confirm_return", {
            "p_actor": actor, "p_branch": branch, "p_rental": rental_id, "p_request": request.model_dump(mode="json"),
            "p_intent_sha256": intent, "p_policy_version": policy_version,
        }).execute().data
        return ReturnReceipt.model_validate(result)

    def cleaning_tasks(self, actor: int, branch: int, offset: int, limit: int) -> list[CleaningTask]:
        result = self.client.rpc("autoruta_cleaning_tasks", {
            "p_actor": actor, "p_branch": branch, "p_offset": offset, "p_limit": limit,
        }).execute().data
        return TypeAdapter(list[CleaningTask]).validate_python(result)

    def cleaning_task(self, actor: int, branch: int, task_id: UUID) -> CleaningTask | None:
        result = self.client.rpc("autoruta_cleaning_task", {
            "p_actor": actor, "p_branch": branch, "p_task": str(task_id),
        }).execute().data
        return CleaningTask.model_validate(result) if result is not None else None

    def replay_cleaning(self, actor: int, branch: int, task_id: UUID, key: UUID) -> CleaningReceipt | None:
        result = self.client.rpc("autoruta_cleaning_receipt", {
            "p_actor": actor, "p_branch": branch, "p_task": str(task_id), "p_key": str(key),
        }).execute().data
        return CleaningReceipt.model_validate(result) if result is not None else None

    def complete_cleaning(
        self, actor: int, branch: int, task_id: UUID, key: UUID, release_candidate: bool,
    ) -> CleaningReceipt:
        result = self.client.rpc("autoruta_complete_cleaning", {
            "p_actor": actor, "p_branch": branch, "p_task": str(task_id), "p_key": str(key),
            "p_release_candidate": release_candidate,
        }).execute().data
        return CleaningReceipt.model_validate(result)


class DeliveryReservations:
    def __init__(self, client: Client, actor: int) -> None:
        self.client = client
        self.actor = actor

    def candidates(self, branch_id: int, offset: int, limit: int) -> list[ReservationForHandover]:
        return self._read(branch_id, None, offset, limit)

    def get(self, branch_id: int, reservation_id: int) -> ReservationForHandover | None:
        rows = self._read(branch_id, reservation_id, 0, 1)
        return rows[0] if rows else None

    def _read(self, branch: int, reservation: int | None, offset: int, limit: int) -> list[ReservationForHandover]:
        result = self.client.rpc("autoruta_delivery_candidates", {
            "p_actor": self.actor, "p_branch": branch, "p_reservation": reservation,
            "p_offset": offset, "p_limit": limit,
        }).execute().data
        return TypeAdapter(list[ReservationForHandover]).validate_python(result)
