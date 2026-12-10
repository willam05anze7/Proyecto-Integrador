from dataclasses import dataclass
from datetime import date


@dataclass(frozen=True)
class CustomerRecord:
    id_cliente: int
    tipo_documento: str
    numero_documento: str
    nombre: str
    apellido: str
    telefono: str
    email: str
    fecha_nacimiento: date
    tipo_cliente: str
    numero_licencia: str | None
    vencimiento_licencia: date | None
    estado: str
    limite_credito: float | None
    plazo_credito: int | None
    fecha_expedicion_licencia: date | None = None


class CustomerNotFoundError(Exception):
    """El cliente solicitado no existe."""


class CustomerValidationError(Exception):
    """Los datos del cliente no cumplen una regla de negocio."""

    def __init__(self, message: str) -> None:
        super().__init__(message)
        self.message = message
