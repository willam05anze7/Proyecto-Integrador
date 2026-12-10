import logging

from app.core.security import EMPLOYEE_ROLE_KEYS, normalize_role
from app.core.supabase_auth import SupabaseAuth
from app.models.managed_user import CatalogOption, ManagedUser
from app.repositories.user_management_repository import UserManagementRepository
from app.services.account_provisioning import AccountProvisioning

logger = logging.getLogger(__name__)


class InvalidUserAssignmentError(Exception):
    pass


class EmployeeNotFoundError(Exception):
    pass


class UserManagementService:
    def __init__(self, users: UserManagementRepository) -> None:
        self.users = users

    def get_options(self) -> tuple[list[CatalogOption], list[CatalogOption]]:
        roles = [
            role for role in self.users.list_roles()
            if normalize_role(role.nombre) in EMPLOYEE_ROLE_KEYS
        ]
        return roles, self.users.list_branches()

    def list_users(self, search: str = "", offset: int = 0, limit: int = 100) -> list[ManagedUser]:
        return self.users.list_users(search, offset, limit)

    def get_user(self, user_id: int) -> ManagedUser:
        user = self.users.get_user(user_id)
        if user is None:
            raise EmployeeNotFoundError()
        return user

    def create_user(
        self, actor_id: int, profile: dict, provisioning: AccountProvisioning,
        identity: SupabaseAuth, server_key: str,
    ) -> ManagedUser:
        self._validate_assignment(profile)
        email = profile["email"]
        profile_id = provisioning.create(
            "employee", email, profile,
            lambda ticket: identity.invite(email, ticket, server_key), actor_id,
        )
        return self.get_user(profile_id)

    def update_user(self, actor_id: int, user_id: int, changes: dict) -> ManagedUser:
        self._validate_assignment(changes)
        self.users.update(actor_id, user_id, changes)
        logger.info("Employee updated", extra={
            "actor_id": actor_id, "employee_id": user_id, "fields": sorted(changes),
        })
        return self.get_user(user_id)

    def _validate_assignment(self, changes: dict) -> None:
        if not {"id_rol", "id_sucursal"}.intersection(changes):
            return
        roles, branches = self.get_options()
        if ("id_rol" in changes and changes["id_rol"] not in {role.id for role in roles}) or (
            "id_sucursal" in changes and changes["id_sucursal"] not in {branch.id for branch in branches}
        ):
            raise InvalidUserAssignmentError()
