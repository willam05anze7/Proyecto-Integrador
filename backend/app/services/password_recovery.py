from uuid import UUID

from app.core.supabase_auth import (
    IdentityProviderUnavailableError, IdentityRateLimitedError, InvalidIdentityError, SupabaseAuth,
)
from app.repositories.session_repository import SessionRepository


class RecoveryPasswordRejected(Exception):
    pass


class PasswordRecovery:
    def __init__(self, identity: SupabaseAuth, sessions: SessionRepository | None = None) -> None:
        self.identity = identity
        self.sessions = sessions

    def request(self, email: str) -> None:
        self.identity.request_recovery(email)

    def reset(self, proof: str, password: str, identify: bool = False) -> UUID | None:
        token = self.identity.verify_recovery(proof)
        try:
            subject = self.identity.verify(token).subject if self.sessions or identify else None
            if self.sessions and subject is not None:
                self.sessions.close_subject(subject)
            self.identity.set_password(token, password)
            return subject
        except InvalidIdentityError as error:
            raise RecoveryPasswordRejected() from error
        finally:
            try:
                self.identity.sign_out(token)
            except (InvalidIdentityError, IdentityProviderUnavailableError, IdentityRateLimitedError):
                pass
