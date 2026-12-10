from dataclasses import dataclass
from uuid import UUID

from app.repositories.access_repository import AccessRepository


@dataclass(frozen=True)
class AccessPolicy:
    failure_limit: int
    window_seconds: int
    lock_seconds: int


class TemporaryAccessBlock(Exception):
    pass


class AccessControl:
    def __init__(self, repository: AccessRepository, policy: AccessPolicy) -> None:
        self.repository = repository
        self.policy = policy

    def failed_password(self, email: str) -> None:
        self.repository.failed_password(
            email, self.policy.failure_limit, self.policy.window_seconds, self.policy.lock_seconds,
        )

    def successful_password(self, subject: UUID) -> None:
        if not self.repository.successful_password(subject):
            raise TemporaryAccessBlock()

    def require_unblocked(self, subject: UUID) -> None:
        if self.repository.blocked(subject):
            raise TemporaryAccessBlock()
