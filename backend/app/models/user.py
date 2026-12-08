from dataclasses import dataclass
from datetime import datetime
from typing import Literal


@dataclass(frozen=True)
class EmployeeProfile:
    id_usuario: int
    nombre: str
    estado: str
    bloqueado_hasta: datetime | None
    rol: str | None
    sucursal: str | None
    id_sucursal: int | None = None


@dataclass(frozen=True)
class CustomerProfile:
    id_cliente: int
    nombre: str
    estado: str


@dataclass(frozen=True)
class UserProfile:
    id_perfil: int
    nombre: str
    email: str
    tipo_perfil: Literal["empleado", "cliente"]
    estado: str
    rol: str | None = None
    sucursal: str | None = None
    id_sucursal: int | None = None
