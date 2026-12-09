from datetime import datetime
from typing import Literal

from app.services.pricing_service import LA_PAZ

ReservationStatus = Literal["pendiente", "confirmada", "en curso", "finalizada", "cancelada", "no presentada"]


class ReservationConflict(Exception):
    pass


def local_datetime(value: datetime) -> datetime:
    if value.tzinfo is None:
        return value
    return value.astimezone(LA_PAZ).replace(tzinfo=None)
