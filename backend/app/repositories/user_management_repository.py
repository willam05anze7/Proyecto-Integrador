from supabase import Client

from app.models.managed_user import CatalogOption, ManagedUser
from app.repositories.user_repository import UserRelationNotFoundError


class UserManagementRepository:
    COLUMNS = (
        "id_usuario,nombre,usuario,email,estado,id_rol,id_sucursal,"
        "rol!usuario_id_rol_fkey(nombre),sucursal!usuario_id_sucursal_fkey(nombre)"
    )

    def __init__(self, client: Client) -> None:
        self.client = client

    def list_roles(self) -> list[CatalogOption]:
        result = self.client.table("rol").select("id_rol,nombre").order("nombre").execute()
        return [CatalogOption(row["id_rol"], row["nombre"]) for row in result.data]

    def list_branches(self) -> list[CatalogOption]:
        result = self.client.table("sucursal").select("id_sucursal,nombre").order("nombre").execute()
        return [CatalogOption(row["id_sucursal"], row["nombre"]) for row in result.data]

    def list_users(self, search: str, offset: int, limit: int) -> list[ManagedUser]:
        query = self.client.table("usuario").select(self.COLUMNS)
        if search:
            # The HTTP contract restricts filter punctuation. Escape SQL LIKE wildcards.
            pattern = "%" + search.replace("_", r"\_") + "%"
            query = query.or_(f'nombre.ilike."{pattern}",usuario.ilike."{pattern}",email.ilike."{pattern}"')
        result = query.order("nombre").order("id_usuario").range(offset, offset + limit - 1).execute()
        return [self._map(row) for row in result.data]

    def get_user(self, user_id: int) -> ManagedUser | None:
        result = self.client.table("usuario").select(self.COLUMNS).eq("id_usuario", user_id).execute()
        return self._map(result.data[0]) if result.data else None

    def update(self, actor_id: int, user_id: int, changes: dict) -> None:
        self.client.rpc("autoruta_update_employee", {
            "actor_id": actor_id, "employee_id": user_id, "changes": changes,
        }).execute()

    @staticmethod
    def _map(row: dict) -> ManagedUser:
        role, branch = row["rol"], row["sucursal"]
        if not role or not branch:
            raise UserRelationNotFoundError()
        fields = {key: value for key, value in row.items() if key not in {"rol", "sucursal"}}
        return ManagedUser(**fields, rol=role["nombre"], sucursal=branch["nombre"])
