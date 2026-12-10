from dataclasses import dataclass
from typing import Literal

AuditResult = Literal["success", "denied", "failed", "submitted"]


@dataclass(frozen=True)
class AuditEvent:
    module: str
    action: str
    result: AuditResult
    actor_kind: str | None = None
    actor_id: int | None = None
    entity_kind: str | None = None
    entity_id: int | None = None
    before: dict | None = None
    after: dict | None = None
