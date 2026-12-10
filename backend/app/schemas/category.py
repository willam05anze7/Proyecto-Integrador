from typing import Annotated

from pydantic import BaseModel, Field

from app.schemas.branch import ConfigurationInput, ConfigurationPatch

Experience = Annotated[int, Field(strict=True, ge=0, le=2147483647)]


class CategoryInput(ConfigurationInput):
    nombre: str = Field(min_length=1)
    experiencia_minima_anos: Experience


class CategoryPatch(ConfigurationPatch):
    nombre: str | None = Field(default=None, min_length=1)
    experiencia_minima_anos: Experience | None = None


class CategoryResponse(BaseModel):
    id_categoria: int
    nombre: str
    experiencia_minima_anos: int
