from collections.abc import Callable
from dataclasses import dataclass, field
from datetime import date
import re
from typing import Literal
from uuid import UUID

import httpx
from pydantic import TypeAdapter

from app.models.user import UserProfile
from app.repositories.notification_report_repository import RpcStore
from app.schemas.notification_reports import ReportFilters, ReportResult, ReportType

Outcome = Literal["accepted", "retry", "permanent", "unregistered"]


class NotificationService:
    def __init__(self, repository: RpcStore) -> None:
        self.repository = repository

    def inbox(self, actor: UserProfile, action: str, **data: object) -> object:
        return self.repository.call(
            "autoruta_notice_inbox", p_actor=actor.id_perfil, p_kind=actor.tipo_perfil,
            p_action=action, p_data=data,
        )

    @staticmethod
    def oil_cycle(last_mileage: int | None, mileage: int) -> str | None:
        if last_mileage is None or not 0 <= last_mileage <= mileage:
            return None
        distance = mileage - last_mileage
        return "oil_due" if distance >= 5000 else "oil_soon" if distance >= 4500 else None

    @staticmethod
    def expiry(expires: date | None, today: date, approved_days: int | None) -> str | None:
        if expires is None:
            return None
        remaining = (expires - today).days
        if remaining < 0:
            return "expired"
        return "soon" if approved_days is not None and 0 <= remaining <= approved_days else None


class ReportService:
    def __init__(self, repository: RpcStore) -> None:
        self.repository = repository

    def report(self, actor: UserProfile, kind: ReportType, filters: ReportFilters) -> ReportResult:
        return ReportResult.model_validate(self.repository.call(
            "autoruta_business_report", p_actor=actor.id_perfil, p_branch=actor.id_sucursal,
            p_kind=kind, p_filter=filters.model_dump(mode="json"),
        ))


@dataclass(frozen=True)
class PushJob:
    job_id: UUID
    lease: UUID
    notice_id: UUID
    token: str = field(repr=False)


class FirebaseMessagingAdapter:
    def __init__(self, transport: httpx.Client, project: str, oauth: Callable[[], str], *, enabled: bool = False):
        if not re.fullmatch(r"[a-z0-9][a-z0-9-]{0,62}", project):
            raise ValueError("Identificador de proyecto inválido.")
        self.transport = transport
        self.url = f"https://fcm.googleapis.com/v1/projects/{project}/messages:send"
        self.oauth = oauth
        self.enabled = enabled

    def send(self, job: PushJob) -> Outcome:
        if not self.enabled:
            return "retry"
        try:
            response = self.transport.post(self.url, headers={"Authorization": f"Bearer {self.oauth()}"},
                json={"message": {"token": job.token, "data": {"notice_id": str(job.notice_id)}}},
                timeout=10, follow_redirects=False)
        except httpx.RequestError:
            return "retry"
        if 200 <= response.status_code < 300:
            return "accepted"
        if response.status_code in {401, 403, 429} or response.status_code >= 500:
            return "retry"
        try:
            body = response.json()
            if isinstance(body, dict) and isinstance(error := body.get("error"), dict):
                details = error.get("details")
                if isinstance(details, list) and any(isinstance(item, dict)
                    and item.get("@type") == "type.googleapis.com/google.firebase.fcm.v1.FcmError"
                    and item.get("errorCode") == "UNREGISTERED" for item in details):
                    return "unregistered"
        except ValueError:
            pass
        return "permanent"


class NotificationDispatcher:
    def __init__(self, repository: RpcStore, sender: FirebaseMessagingAdapter) -> None:
        self.repository = repository
        self.sender = sender

    def run_once(self, *, enabled: bool = False) -> int:
        if not enabled or not self.sender.enabled:
            return 0
        jobs = TypeAdapter(list[PushJob]).validate_python(self.repository.call("autoruta_notice_claim", p_limit=10))
        for job in jobs:
            result = self.sender.send(job)
            self.repository.call("autoruta_notice_finish",
                p_job=str(job.job_id), p_lease=str(job.lease), p_outcome=result)
        return len(jobs)
