from typing import Literal

from pydantic import BaseModel, ConfigDict, Field, model_validator

from app.schemas.auth import EmailAddress


class CatalogOptionResponse(BaseModel):
    id: int
    nombre: str


class ManagedUserResponse(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id_usuario: int
    nombre: str
    usuario: str
    email: str | None
    rol: str
    sucursal: str
    id_rol: int
    id_sucursal: int
    estado: str


class UserManagementOptionsResponse(BaseModel):
    roles: list[CatalogOptionResponse]
    sucursales: list[CatalogOptionResponse]


class EmployeeInput(BaseModel):
    model_config = ConfigDict(extra="forbid", str_strip_whitespace=True)


class CreateManagedUserRequest(EmployeeInput):
    nombre: str = Field(min_length=1, max_length=150)
    usuario: str = Field(min_length=1, max_length=100)
    email: EmailAddress
    id_rol: int = Field(gt=0)
    id_sucursal: int = Field(gt=0)


class UpdateManagedUserRequest(EmployeeInput):
    nombre: str | None = Field(default=None, min_length=1, max_length=150)
    usuario: str | None = Field(default=None, min_length=1, max_length=100)
    id_rol: int | None = Field(default=None, gt=0)
    id_sucursal: int | None = Field(default=None, gt=0)

    @model_validator(mode="after")
    def validate_changes(self):
        changes = self.model_dump(exclude_unset=True)
        if not changes or None in changes.values():
            raise ValueError("Indica al menos un cambio válido.")
        return self


class UpdateEmployeeStatus(EmployeeInput):
    estado: Literal["activo", "inactivo"]
