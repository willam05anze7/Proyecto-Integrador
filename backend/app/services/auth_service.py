from dataclasses import dataclass
from datetime import datetime, timezone
from typing import Callable

from app.core.security import EMPLOYEE_ROLE_KEYS, normalize_role
from app.core.supabase_auth import (
    IdentityProviderUnavailableError,
    IdentityRateLimitedError,
    InvalidIdentityError,
    InvalidPasswordError,
    SupabaseAuth,
    VerifiedIdentity,
)
from app.models.user import UserProfile
from app.repositories.user_repository import UserRepository
from app.services.access_control import AccessControl, TemporaryAccessBlock
from app.services.web_sessions import WebSessions


class ProfileAccessDeniedError(Exception):
    pass


class InvitationPasswordError(Exception):
    pass


@dataclass(frozen=True, repr=False)
class AuthenticatedSession:
    token: str
    expires_at: int
    profile: UserProfile


class AuthService:
    def __init__(
        self, users: UserRepository, identity: SupabaseAuth,
        now: Callable[[], datetime] = lambda: datetime.now(timezone.utc),
        *, access: AccessControl | None = None, sessions: WebSessions | None = None,
    ) -> None:
        self.users = users
        self.identity = identity
        self.now = now
        self.access = access
        self.sessions = sessions

    def login(self, email: str, password: str) -> AuthenticatedSession:
        try:
            pair = self.identity.sign_in_tokens(email, password) if self.sessions else None
            token = pair.access if pair else self.identity.sign_in(email, password)
        except InvalidPasswordError:
            if self.access:
                self.access.failed_password(email)
            raise
        try:
            identity = self.identity.verify(token)
            if not identity.password_authenticated:
                raise InvalidIdentityError()
            profile = self.resolve_profile(identity)
            if self.access:
                self.access.successful_password(identity.subject)
        except (InvalidIdentityError, ProfileAccessDeniedError, TemporaryAccessBlock):
            try:
                self.identity.sign_out(token)
            except (InvalidIdentityError, IdentityProviderUnavailableError, IdentityRateLimitedError):
                pass
            raise
        if self.sessions is not None and pair is not None:
            token, expires = self.sessions.create(identity.subject, pair, identity.expires_at)
            return AuthenticatedSession(token, expires, profile)
        return AuthenticatedSession(token, identity.expires_at, profile)

    def get_profile(self, token: str) -> UserProfile:
        access = self.sessions.access_token(token) if self.sessions else token
        return self.get_access_token_profile(access)

    def get_access_token_profile(self, token: str) -> UserProfile:
        identity = self.identity.verify(token)
        if not identity.password_authenticated:
            raise InvalidIdentityError()
        if self.access:
            self.access.require_unblocked(identity.subject)
        return self.resolve_profile(identity)

    def logout(self, token: str) -> None:
        if self.sessions:
            self.sessions.logout(token)
        else:
            self.identity.sign_out(token)

    def record_activity(self, token: str) -> None:
        self.get_profile(token)
        if self.sessions:
            self.sessions.touch(token)

    def accept_invitation(self, token_hash: str, password: str) -> None:
        token = self.identity.verify_invitation(token_hash)
        try:
            if self.resolve_profile(self.identity.verify(token)).tipo_perfil != "empleado":
                raise ProfileAccessDeniedError()
            try:
                self.identity.set_password(token, password)
            except InvalidIdentityError as error:
                raise InvitationPasswordError() from error
        finally:
            try:
                self.identity.sign_out(token)
            except (InvalidIdentityError, IdentityProviderUnavailableError, IdentityRateLimitedError):
                pass

    def resolve_profile(self, identity: VerifiedIdentity) -> UserProfile:
        employees = self.users.find_employees(identity.subject)
        customers = self.users.find_customers(identity.subject)
        if len(employees) + len(customers) != 1:
            raise ProfileAccessDeniedError()
        if employees:
            employee = employees[0]
            if (
                employee.estado.strip().casefold() != "activo"
                or (employee.bloqueado_hasta and employee.bloqueado_hasta > self.now())
                or normalize_role(employee.rol or "") not in EMPLOYEE_ROLE_KEYS
                or not (employee.sucursal or "").strip()
            ):
                raise ProfileAccessDeniedError()
            return UserProfile(
                employee.id_usuario, employee.nombre, identity.email, "empleado",
                employee.estado, employee.rol, employee.sucursal, employee.id_sucursal,
            )

        customer = customers[0]
        if customer.estado.strip().casefold() != "activo":
            raise ProfileAccessDeniedError()
        return UserProfile(customer.id_cliente, customer.nombre, identity.email, "cliente", customer.estado)
