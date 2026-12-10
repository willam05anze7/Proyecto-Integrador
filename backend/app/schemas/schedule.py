from datetime import time
from typing import Annotated

from pydantic import Field, StringConstraints, model_validator

from app.schemas.branch import ConfigurationId, ConfigurationInput, ScheduleResponse

HOUR = r"(?:[01][0-9]|2[0-3]):[0-5][0-9](?::[0-5][0-9](?:\.[0-9]{1,6})?)?"
END_OF_DAY = r"24:00(?::00(?:\.0{1,6})?)?"
OpeningTime = Annotated[str, StringConstraints(pattern=rf"^{HOUR}$")]
ClosingTime = Annotated[str, StringConstraints(pattern=rf"^(?:{HOUR}|{END_OF_DAY})$")]
DAY = 24 * 60 * 60 * 1_000_000
WEEK = 7 * DAY


def microseconds(value: str) -> int:
    if value.startswith("24:"):
        return DAY
    clock = time.fromisoformat(value)
    return (clock.hour * 3600 + clock.minute * 60 + clock.second) * 1_000_000 + clock.microsecond


class ScheduleInput(ConfigurationInput):
    dia_semana: int = Field(strict=True, ge=1, le=7)
    hora_apertura: OpeningTime | None = None
    hora_cierre: ClosingTime | None = None
    cerrado: bool = Field(default=False, strict=True)

    @model_validator(mode="after")
    def validate_hours(self):
        if self.cerrado:
            if self.hora_apertura is not None or self.hora_cierre is not None:
                raise ValueError("Un día cerrado no debe incluir horas.")
        elif self.hora_apertura is None or self.hora_cierre is None:
            raise ValueError("Indica la apertura y el cierre.")
        elif microseconds(self.hora_apertura) == microseconds(self.hora_cierre):
            raise ValueError("La apertura y el cierre deben ser distintos. Para un día completo usa 00:00 a 24:00.")
        return self

    def spans(self) -> list[tuple[int, int]]:
        day_start = (self.dia_semana - 1) * DAY
        if self.hora_apertura is None or self.hora_cierre is None:
            return [(day_start, day_start + DAY)]
        opens = microseconds(self.hora_apertura)
        closes = microseconds(self.hora_cierre)
        end = day_start + closes + (DAY if closes < opens else 0)
        start = day_start + opens
        return [(start, end)] if end <= WEEK else [(start, WEEK), (0, end - WEEK)]


class ScheduleReplacement(ConfigurationInput):
    revision: list[ConfigurationId]
    horarios: list[ScheduleInput]

    @model_validator(mode="after")
    def reject_overlaps(self):
        if len({interval.dia_semana for interval in self.horarios}) != len(self.horarios):
            raise ValueError("Solo se admite un horario por día.")
        spans = sorted(span for interval in self.horarios for span in interval.spans())
        if any(left[1] > right[0] for left, right in zip(spans, spans[1:])):
            raise ValueError("Hay intervalos superpuestos o días cerrados con horario.")
        return self


class ScheduleSet(ConfigurationInput):
    revision: list[ConfigurationId]
    horarios: list[ScheduleResponse]
