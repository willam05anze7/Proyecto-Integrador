from dataclasses import dataclass
from uuid import UUID

from supabase import Client


@dataclass(frozen=True, repr=False)
class SessionRecord:
    subject: UUID
    sealed: str
    expires: int
    version: int
    refreshing: bool


class SessionRepository:
    def __init__(self, client: Client) -> None:
        self.client = client

    def _rpc(self, name: str, digest: str, **params):
        return self.client.rpc("autoruta_session_" + name, {"p_digest": digest, **params}).execute().data

    def create(self, digest: str, subject: UUID, sealed: str, expires: int, lifetime: int, idle: int) -> None:
        self._rpc("create", digest, p_subject=str(subject), p_sealed=sealed,
                  p_expires=expires, p_lifetime=lifetime, p_idle=idle)

    def read(self, digest: str, idle: int) -> SessionRecord | None:
        row = self._rpc("read", digest, p_idle=idle)
        if row is None:
            return None
        return SessionRecord(UUID(row["subject"]), row["sealed"], row["expires"], row["version"], row["refreshing"])

    def claim(self, digest: str, idle: int, version: int) -> bool:
        return self._rpc("claim", digest, p_idle=idle, p_version=version) is True

    def complete(self, digest: str, idle: int, version: int, sealed: str, expires: int) -> bool:
        return self._rpc("complete", digest, p_idle=idle, p_version=version,
                         p_sealed=sealed, p_expires=expires) is True

    def touch(self, digest: str, idle: int) -> bool:
        return self._rpc("touch", digest, p_idle=idle) is True

    def close(self, digest: str) -> str | None:
        return self._rpc("close", digest)

    def close_subject(self, subject: UUID) -> None:
        self.client.rpc("autoruta_session_close_subject", {"p_subject": str(subject)}).execute()
