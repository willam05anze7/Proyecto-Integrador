import hashlib
import json
import logging
import re
from secrets import token_urlsafe
from time import time
from typing import Callable
from uuid import UUID

from cryptography.fernet import Fernet, InvalidToken
import httpx
from postgrest.exceptions import APIError

from app.core.supabase_auth import (
    IdentityProviderUnavailableError, IdentityRateLimitedError, InvalidIdentityError,
    SupabaseAuth, TokenPair,
)
from app.repositories.session_repository import SessionRepository

logger = logging.getLogger(__name__)


class SessionRenewalInProgress(IdentityProviderUnavailableError):
    pass


class WebSessions:
    def __init__(
        self, repository: SessionRepository, identity: SupabaseAuth, cipher: Fernet,
        idle: int, lifetime: int, clock: Callable[[], float] = time,
    ) -> None:
        self.repository = repository
        self.identity = identity
        self.cipher = cipher
        self.idle = idle
        self.lifetime = lifetime
        self.clock = clock

    def create(self, subject: UUID, pair: TokenPair, expires: int) -> tuple[str, int]:
        handle = "s1_" + token_urlsafe(32)
        self.repository.create(self._digest(handle), subject, self._seal(pair), expires, self.lifetime, self.idle)
        return handle, int(self.clock()) + self.lifetime

    def access_token(self, handle: str) -> str:
        digest = self._digest(handle)
        record = self.repository.read(digest, self.idle)
        if record is None:
            raise InvalidIdentityError()
        if record.expires > self.clock():
            return self._open(record.sealed).access
        if record.refreshing or not self.repository.claim(digest, self.idle, record.version):
            current = self.repository.read(digest, self.idle)
            if current is None:
                raise InvalidIdentityError()
            if current.expires > self.clock():
                return self._open(current.sealed).access
            raise SessionRenewalInProgress()

        rotated = None
        try:
            rotated = self.identity.refresh(self._open(record.sealed).refresh)
            verified = self.identity.verify(rotated.access)
            if verified.subject != record.subject or not verified.password_authenticated:
                raise InvalidIdentityError()
            if not self.repository.complete(
                digest, self.idle, record.version, self._seal(rotated), verified.expires_at,
            ):
                raise InvalidIdentityError()
            return rotated.access
        except (InvalidIdentityError, IdentityRateLimitedError, IdentityProviderUnavailableError, APIError, httpx.HTTPError):
            # A lost provider response may already have consumed the previous refresh token.
            try:
                self.repository.close(digest)
            except (APIError, httpx.HTTPError):
                logger.warning("Could not close a session after failed rotation")
            if rotated is not None:
                self._revoke_provider(rotated.access)
            raise

    def touch(self, handle: str) -> None:
        if not self.repository.touch(self._digest(handle), self.idle):
            raise InvalidIdentityError()

    def logout(self, handle: str) -> None:
        sealed = self.repository.close(self._digest(handle))
        if sealed is None:
            raise InvalidIdentityError()
        self.identity.sign_out(self._open(sealed).access)

    def _revoke_provider(self, token: str) -> None:
        try:
            self.identity.sign_out(token)
        except (InvalidIdentityError, IdentityRateLimitedError, IdentityProviderUnavailableError):
            pass

    @staticmethod
    def _digest(handle: str) -> str:
        if not re.fullmatch(r"s1_[A-Za-z0-9_-]{43}", handle):
            raise InvalidIdentityError()
        return hashlib.sha256(handle.encode()).hexdigest()

    def _seal(self, pair: TokenPair) -> str:
        return self.cipher.encrypt(json.dumps([pair.access, pair.refresh]).encode()).decode("ascii")

    def _open(self, sealed: str) -> TokenPair:
        try:
            access, refresh = json.loads(self.cipher.decrypt(sealed.encode("ascii")))
            return TokenPair(access, refresh)
        except (InvalidToken, ValueError, TypeError) as error:
            raise InvalidIdentityError() from error
