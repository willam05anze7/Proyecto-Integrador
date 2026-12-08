from app.models.configuration import ConfigurationNotFound
from app.repositories.branch_repository import BranchRepository
from app.schemas.branch import BranchInput, BranchPatch, PhoneInput
from app.schemas.schedule import ScheduleReplacement


class BranchService:
    def __init__(self, repository: BranchRepository) -> None:
        self.repository = repository

    def list_branches(self, search: str, offset: int, limit: int) -> list[dict]:
        return self.repository.list(search.strip(), offset, limit)

    def get(self, branch_id: int) -> dict:
        branch = self.repository.get(branch_id)
        if branch is None:
            raise ConfigurationNotFound()
        return branch

    def create(self, actor_id: int, values: BranchInput) -> dict:
        return self.repository.write("create", actor_id, values=values.model_dump())

    def update(self, actor_id: int, branch_id: int, values: BranchPatch) -> dict:
        return self.repository.write("edit", actor_id, branch_id, values=values.model_dump(exclude_unset=True))

    def phones(self, branch_id: int) -> list[dict]:
        return self.get(branch_id)["telefonos"]

    def save_phone(self, actor_id: int, branch_id: int, values: PhoneInput, phone_id: int | None = None) -> dict:
        action = "add_phone" if phone_id is None else "edit_phone"
        return self.repository.write(action, actor_id, branch_id, phone_id, values.model_dump())

    def remove_phone(self, actor_id: int, branch_id: int, phone_id: int) -> None:
        self.repository.write("remove_phone", actor_id, branch_id, phone_id)

    def schedules(self, branch_id: int) -> dict:
        return self._schedule_set(self.get(branch_id)["horarios"])

    def replace_schedules(self, actor_id: int, branch_id: int, values: ScheduleReplacement) -> dict:
        result = self.repository.write("replace_schedules", actor_id, branch_id, values=values.model_dump())
        return self._schedule_set(result["horarios"])

    @staticmethod
    def _schedule_set(rows: list[dict]) -> dict:
        ordered = sorted(rows, key=lambda row: (row["dia_semana"], row["hora_apertura"] or "", row["id_horario"]))
        return {"revision": sorted(row["id_horario"] for row in rows), "horarios": ordered}
