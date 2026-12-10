from collections.abc import Iterator
from contextlib import contextmanager
from typing import Annotated

from fastapi import APIRouter, Depends, HTTPException, Path, Query

from app.api.account_errors import ACCOUNT_ERRORS, account_error
from app.api.dependencies import (
    get_account_provisioning, get_identity_provider, require_account_writes, require_permission,
)
from app.core.config import get_settings
from app.core.database import get_supabase_client
from app.core.supabase_auth import SupabaseAuth
from app.models.user import UserProfile
from app.repositories.user_management_repository import UserManagementRepository
from app.repositories.user_repository import UserRelationNotFoundError
from app.schemas.managed_user import (
    CreateManagedUserRequest, ManagedUserResponse, UpdateEmployeeStatus,
    UpdateManagedUserRequest, UserManagementOptionsResponse,
)
from app.services.account_provisioning import AccountProvisioning
from app.services.authorization import allows
from app.services.user_management_service import (
    EmployeeNotFoundError, InvalidUserAssignmentError, UserManagementService,
)

router = APIRouter(prefix="/users", tags=["Usuarios"])
EmployeeId = Annotated[int, Path(gt=0, le=2147483647)]
ReadEmployees = Annotated[UserProfile, Depends(require_permission("employees", "read"))]


def get_user_management_service() -> UserManagementService:
    return UserManagementService(UserManagementRepository(get_supabase_client()))


@contextmanager
def handle_user_errors() -> Iterator[None]:
    try:
        yield
    except EmployeeNotFoundError as error:
        raise HTTPException(404, "Empleado no encontrado.") from error
    except InvalidUserAssignmentError as error:
        raise HTTPException(422, "Selecciona un rol y una sucursal vigentes.") from error
    except UserRelationNotFoundError as error:
        raise HTTPException(409, "El empleado tiene una asignación inconsistente.") from error
    except ACCOUNT_ERRORS as error:
        raise account_error(error) from error


@router.get("/options", response_model=UserManagementOptionsResponse)
def get_user_options(
    _: ReadEmployees, service: UserManagementService = Depends(get_user_management_service),
):
    with handle_user_errors():
        roles, branches = service.get_options()
        return {"roles": roles, "sucursales": branches}


@router.get("", response_model=list[ManagedUserResponse])
def list_users(
    _: ReadEmployees,
    service: UserManagementService = Depends(get_user_management_service),
    q: str = Query("", max_length=100, pattern=r"^[\w @.+-]*$"),
    offset: int = Query(0, ge=0),
    limit: int = Query(100, ge=1, le=100),
):
    with handle_user_errors():
        return service.list_users(q.strip(), offset, limit)


@router.get("/{user_id}", response_model=ManagedUserResponse)
def get_user(
    user_id: EmployeeId, _: ReadEmployees,
    service: UserManagementService = Depends(get_user_management_service),
):
    with handle_user_errors():
        return service.get_user(user_id)


@router.post("", response_model=ManagedUserResponse, status_code=201)
def create_user(
    data: CreateManagedUserRequest,
    actor: UserProfile = Depends(require_permission("employees", "create")),
    provisioning: AccountProvisioning = Depends(get_account_provisioning),
    identity: SupabaseAuth = Depends(get_identity_provider),
    service: UserManagementService = Depends(get_user_management_service),
):
    with handle_user_errors():
        return service.create_user(
            actor.id_perfil, data.model_dump(), provisioning, identity, get_settings().supabase_service_role_key,
        )


@router.patch("/{user_id}", response_model=ManagedUserResponse)
def update_user(
    user_id: EmployeeId, data: UpdateManagedUserRequest,
    actor: UserProfile = Depends(require_permission("employees", "edit")),
    _: None = Depends(require_account_writes),
    service: UserManagementService = Depends(get_user_management_service),
):
    changes = data.model_dump(exclude_unset=True)
    if {"id_rol", "id_sucursal"}.intersection(changes) and not allows(actor, "employees", "assign"):
        raise HTTPException(403, "No tienes permiso para cambiar asignaciones.")
    with handle_user_errors():
        return service.update_user(actor.id_perfil, user_id, changes)


@router.patch("/{user_id}/status", response_model=ManagedUserResponse)
def update_status(
    user_id: EmployeeId, data: UpdateEmployeeStatus,
    actor: UserProfile = Depends(require_permission("employees", "status")),
    _: None = Depends(require_account_writes),
    service: UserManagementService = Depends(get_user_management_service),
):
    with handle_user_errors():
        return service.update_user(actor.id_perfil, user_id, data.model_dump())
