import re
from typing import Annotated

from pydantic import BaseModel, ConfigDict, Field, field_validator, model_validator


ConfigurationId = Annotated[int, Field(strict=True, gt=0, le=2147483647)]


class ConfigurationInput(BaseModel):
    model_config = ConfigDict(extra="forbid", str_strip_whitespace=True)


class BranchInput(ConfigurationInput):
    nombre: str = Field(min_length=1)
    direccion: str = Field(min_length=1)


class ConfigurationPatch(ConfigurationInput):
    @model_validator(mode="after")
    def require_changes(self):
        values = self.model_dump(exclude_unset=True)
        if not values or any(value is None for value in values.values()):
            raise ValueError("Indica al menos un cambio válido.")
        return self


class BranchPatch(ConfigurationPatch):
    nombre: str | None = Field(default=None, min_length=1)
    direccion: str | None = Field(default=None, min_length=1)


class PhoneInput(ConfigurationInput):
    telefono: str

    @field_validator("telefono")
    @classmethod
    def validate_phone(cls, value: str) -> str:
        digits = re.sub(r"[^0-9]", "", value)
        if not re.fullmatch(r"\+?[0-9 .()\-]+", value) or not 3 <= len(digits) <= 20:
            raise ValueError("Ingresa un número de contacto válido.")
        return value


class PhoneResponse(BaseModel):
    id_telefono: int
    id_sucursal: int
    telefono: str


class ScheduleResponse(BaseModel):
    id_horario: int
    id_sucursal: int
    dia_semana: int
    hora_apertura: str | None
    hora_cierre: str | None
    cerrado: bool


class BranchResponse(BaseModel):
    id_sucursal: int
    nombre: str
    direccion: str
    horario_atencion: str | None
    telefonos: list[PhoneResponse]
    horarios: list[ScheduleResponse]
