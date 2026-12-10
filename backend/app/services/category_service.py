from app.models.configuration import ConfigurationNotFound
from app.repositories.category_repository import CategoryRepository
from app.schemas.category import CategoryInput, CategoryPatch


class CategoryService:
    def __init__(self, repository: CategoryRepository) -> None:
        self.repository = repository

    def list_categories(self, offset: int, limit: int) -> list[dict]:
        return self.repository.list(offset, limit)

    def get(self, category_id: int) -> dict:
        category = self.repository.get(category_id)
        if category is None:
            raise ConfigurationNotFound()
        return category

    def create(self, actor_id: int, values: CategoryInput) -> dict:
        return self.repository.write(actor_id, None, values.model_dump())

    def update(self, actor_id: int, category_id: int, values: CategoryPatch) -> dict:
        return self.repository.write(actor_id, category_id, values.model_dump(exclude_unset=True))
