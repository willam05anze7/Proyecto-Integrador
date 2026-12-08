import re
from datetime import date
from typing import Annotated, Literal

from pydantic import BaseModel, BeforeValidator, ConfigDict, Field, SecretStr, field_validator

from app.schemas.user import UserProfileResponse


def normalize_email(value: object) -> str:
    if not isinstance(value, str) or not re.fullmatch(r"[^\s@]+@[^\s@]+\.[^\s@]+", value.strip()):
        raise ValueError("Ingresa un correo electrónico válido.")
    return value.strip().lower()


EmailAddress = Annotated[str, Field(max_length=254), BeforeValidator(normalize_email)]


class RegisterCustomerRequest(BaseModel):
    model_config = ConfigDict(extra="forbid", str_strip_whitespace=True)

    email: EmailAddress
    password: SecretStr = Field(min_length=8, max_length=128)
    nombre: str = Field(min_length=1, max_length=100)
    apellido: str = Field(min_length=1, max_length=100)
    telefono: str = Field(pattern=r"^\+?[0-9][0-9 ()-]{5,23}$")
    tipo_documento: Literal["CI", "PASAPORTE"]
    numero_documento: str = Field(min_length=1, max_length=40)
    fecha_nacimiento: date
    tipo_cliente: Literal["local", "turista"]

    @field_validator("telefono")
    @classmethod
    def valid_phone(cls, value: str) -> str:
        if not 6 <= sum(character.isdigit() for character in value) <= 15:
            raise ValueError("Ingresa un número de teléfono válido.")
        return value

    @field_validator("fecha_nacimiento")
    @classmethod
    def valid_birth_date(cls, value: date) -> date:
        if value >= date.today():
            raise ValueError("Ingresa una fecha de nacimiento anterior a hoy.")
        return value


class LoginRequest(BaseModel):
    email: str = Field(max_length=254)
    password: SecretStr = Field(min_length=1, max_length=128)

    @field_validator("email", mode="before")
    @classmethod
    def validate_email(cls, value: object) -> str:
        if not isinstance(value, str) or not re.fullmatch(r"[^\s@]+@[^\s@]+\.[^\s@]+", value.strip()):
            raise ValueError("Ingresa un correo electrónico válido.")
        return value.strip()


class AcceptInvitationRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")

    token_hash: SecretStr = Field(min_length=20, max_length=256)
    password: SecretStr = Field(min_length=8, max_length=128)


class RecoverPasswordRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")
    email: EmailAddress


class ResetPasswordRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")
    token_hash: SecretStr = Field(min_length=20, max_length=256)
    password: SecretStr = Field(min_length=8, max_length=128)


class LoginResponse(BaseModel):
    user: UserProfileResponse


class MessageResponse(BaseModel):
    message: str


class LogoutResponse(MessageResponse):
    proveedor_confirmado: bool
