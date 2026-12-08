from typing import Literal

from pydantic import BaseModel, ConfigDict


class UserProfileResponse(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id_perfil: int
    nombre: str
    email: str
    tipo_perfil: Literal["empleado", "cliente"]
    estado: str
    rol: str | None
    sucursal: str | None
