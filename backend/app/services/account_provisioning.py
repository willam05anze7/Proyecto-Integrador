import logging
from collections.abc import Callable

from app.repositories.account_provisioning_repository import AccountProvisioningRepository

logger = logging.getLogger(__name__)


class AccountConflictError(Exception):
    pass


class AccountProvisioning:
    def __init__(self, repository: AccountProvisioningRepository) -> None:
        self.repository = repository

    def create(
        self, kind: str, email: str, profile: dict, send: Callable[[str], None],
        actor_id: int | None = None,
    ) -> int:
        ticket = self.repository.prepare(kind, email, profile, actor_id)
        try:
            send(ticket)
        except Exception:
            try:
                self.repository.finish(ticket)
            except Exception:
                logger.warning("Could not finalize account ticket after provider failure")
            raise
        profile_id = self.repository.finish(ticket)
        if profile_id is not None:
            logger.info("Account profile created", extra={
                "profile_kind": kind, "profile_id": profile_id, "actor_id": actor_id,
            })
        if profile_id is None:
            raise AccountConflictError()
        return profile_id
