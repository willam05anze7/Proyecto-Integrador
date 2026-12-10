from typing import Annotated

from fastapi import APIRouter, Depends, Query

from app.api.configuration_dependencies import (
    Identifier, configuration_errors, get_category_service, require_configuration_writes,
)
from app.api.dependencies import require_permission
from app.models.user import UserProfile
from app.schemas.category import CategoryInput, CategoryPatch, CategoryResponse
from app.services.category_service import CategoryService

router = APIRouter(prefix="/categories", tags=["Categorías"])
Service = Annotated[CategoryService, Depends(get_category_service)]
read = require_permission("categories", "read")
edit = require_permission("categories", "edit")
Read = Annotated[UserProfile, Depends(read)]
Edit = Annotated[UserProfile, Depends(edit)]
writes = [Depends(edit), Depends(require_configuration_writes)]


@router.get("", response_model=list[CategoryResponse])
def list_categories(
    _: Read, service: Service, offset: int = Query(0, ge=0, le=2147483647), limit: int = Query(100, ge=1, le=100),
):
    with configuration_errors():
        return service.list_categories(offset, limit)


@router.get("/{category_id}", response_model=CategoryResponse)
def get_category(category_id: Identifier, _: Read, service: Service):
    with configuration_errors():
        return service.get(category_id)


@router.post("", response_model=CategoryResponse, status_code=201, dependencies=writes)
def create_category(values: CategoryInput, actor: Edit, service: Service):
    with configuration_errors():
        return service.create(actor.id_perfil, values)


@router.patch("/{category_id}", response_model=CategoryResponse, dependencies=writes)
def update_category(category_id: Identifier, values: CategoryPatch, actor: Edit, service: Service):
    with configuration_errors():
        return service.update(actor.id_perfil, category_id, values)
