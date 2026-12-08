from typing import Annotated

from fastapi import APIRouter, Depends, Query, Response

from app.api.configuration_dependencies import (
    Identifier, configuration_errors, get_branch_service, require_configuration_writes,
)
from app.api.dependencies import require_permission
from app.models.user import UserProfile
from app.schemas.branch import BranchInput, BranchPatch, BranchResponse, PhoneInput, PhoneResponse
from app.schemas.schedule import ScheduleReplacement, ScheduleSet
from app.services.branch_service import BranchService

router = APIRouter(prefix="/branches", tags=["Sucursales"])
Service = Annotated[BranchService, Depends(get_branch_service)]
read = require_permission("branches", "read")
edit = require_permission("branches", "edit")
Read = Annotated[UserProfile, Depends(read)]
Edit = Annotated[UserProfile, Depends(edit)]
writes = [Depends(edit), Depends(require_configuration_writes)]


@router.get("", response_model=list[BranchResponse])
def list_branches(
    _: Read, service: Service, q: str = Query("", max_length=100, pattern=r"^[\w .,'&()/+-]*$"),
    offset: int = Query(0, ge=0, le=2147483647), limit: int = Query(100, ge=1, le=100),
):
    with configuration_errors():
        return service.list_branches(q, offset, limit)


@router.get("/{branch_id}", response_model=BranchResponse)
def get_branch(branch_id: Identifier, _: Read, service: Service):
    with configuration_errors():
        return service.get(branch_id)


@router.post("", response_model=BranchResponse, status_code=201, dependencies=writes)
def create_branch(values: BranchInput, actor: Edit, service: Service):
    with configuration_errors():
        return service.create(actor.id_perfil, values)


@router.patch("/{branch_id}", response_model=BranchResponse, dependencies=writes)
def update_branch(branch_id: Identifier, values: BranchPatch, actor: Edit, service: Service):
    with configuration_errors():
        return service.update(actor.id_perfil, branch_id, values)


@router.get("/{branch_id}/phones", response_model=list[PhoneResponse])
def list_phones(branch_id: Identifier, _: Read, service: Service):
    with configuration_errors():
        return service.phones(branch_id)


@router.post("/{branch_id}/phones", response_model=PhoneResponse, status_code=201, dependencies=writes)
def add_phone(branch_id: Identifier, values: PhoneInput, actor: Edit, service: Service):
    with configuration_errors():
        return service.save_phone(actor.id_perfil, branch_id, values)


@router.patch("/{branch_id}/phones/{phone_id}", response_model=PhoneResponse, dependencies=writes)
def edit_phone(branch_id: Identifier, phone_id: Identifier, values: PhoneInput, actor: Edit, service: Service):
    with configuration_errors():
        return service.save_phone(actor.id_perfil, branch_id, values, phone_id)


@router.delete("/{branch_id}/phones/{phone_id}", status_code=204, dependencies=writes)
def remove_phone(branch_id: Identifier, phone_id: Identifier, actor: Edit, service: Service):
    with configuration_errors():
        service.remove_phone(actor.id_perfil, branch_id, phone_id)
    return Response(status_code=204)


@router.get("/{branch_id}/schedules", response_model=ScheduleSet)
def list_schedules(branch_id: Identifier, _: Read, service: Service):
    with configuration_errors():
        return service.schedules(branch_id)


@router.put("/{branch_id}/schedules", response_model=ScheduleSet, dependencies=writes)
def replace_schedules(branch_id: Identifier, values: ScheduleReplacement, actor: Edit, service: Service):
    with configuration_errors():
        return service.replace_schedules(actor.id_perfil, branch_id, values)
