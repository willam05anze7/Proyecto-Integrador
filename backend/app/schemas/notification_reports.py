from datetime import date
from typing import Annotated, Literal
from uuid import UUID

from pydantic import AwareDatetime, BaseModel, ConfigDict, Field, SecretStr, model_validator


class Page(BaseModel):
    model_config = ConfigDict(extra="forbid")
    offset: int = Field(default=0, ge=0, le=2147483547)
    limit: int = Field(default=25, ge=1, le=100)


class InboxFilters(Page):
    unread: bool = False


class Notice(BaseModel):
    id: UUID
    kind: str
    source_id: str
    created_at: AwareDatetime
    read_at: AwareDatetime | None


class DeviceInput(BaseModel):
    model_config = ConfigDict(extra="forbid", hide_input_in_errors=True)
    installation_id: UUID
    token: Annotated[SecretStr, Field(min_length=20, max_length=4096)]


ReportType = Literal[
    "dashboard", "financial", "revenue", "costs", "vehicle-profitability", "fleet",
    "reservations", "rentals", "customers", "receivables", "maintenance", "incidents",
    "cash-closings", "monthly-summary",
]


class ReportFilters(Page):
    start: date
    end: date
    vehicle: int | None = Field(default=None, gt=0, le=2147483647)
    grouping: Literal["day", "month", "year", "vehicle", "employee", "method"] = "day"

    @model_validator(mode="after")
    def period(self):
        if not 0 < (self.end - self.start).days <= 366:
            raise ValueError("El período debe ser de 1 a 366 días, con fin exclusivo.")
        return self


class ReportRow(BaseModel):
    label: str = Field(max_length=250)
    value: str | None = Field(max_length=250)
    detail: str | None = Field(default=None, max_length=250)


class ReportGroup(BaseModel):
    name: str = Field(max_length=150)
    rows: list[ReportRow] = Field(max_length=100)


class ReportResult(BaseModel):
    branch: int
    start: date
    end: date
    generated_at: AwareDatetime
    partial: bool
    groups: list[ReportGroup] = Field(max_length=20)
    unavailable: list[Annotated[str, Field(max_length=250)]] = Field(max_length=30)
