from dataclasses import asdict
import logging
from uuid import UUID

import httpx
from postgrest.exceptions import APIError

from app.models.audit import AuditEvent
from app.repositories.audit_repository import AuditRepository
from app.schemas.audit import AuditedValues, AuditEventResponse, AuditFilters

logger = logging.getLogger(__name__)


class AuditService:
    def __init__(self, repository: AuditRepository) -> None:
        self.repository = repository

    def record(self, event: AuditEvent, subject: UUID | None = None) -> bool:
        data = asdict(event)
        for name in ("before", "after"):
            values = data[name]
            if values is not None:
                data[name] = AuditedValues.model_validate(values).model_dump(mode="json", exclude_none=True) or None
        try:
            self.repository.append(data, subject)
        except (APIError, httpx.HTTPError):
            logger.warning("Audit persistence failed for %s.%s", event.module, event.action)
            return False
        return True

    def list(self, filters: AuditFilters) -> list[AuditEventResponse]:
        return [AuditEventResponse.model_validate(row) for row in self.repository.list(filters)]
