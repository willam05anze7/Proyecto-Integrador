from supabase import Client


class CategoryRepository:
    COLUMNS = "id_categoria,nombre,experiencia_minima_anos"

    def __init__(self, client: Client) -> None:
        self.client = client

    def list(self, offset: int, limit: int) -> list[dict]:
        return (
            self.client.table("categoria").select(self.COLUMNS)
            .order("nombre").order("id_categoria").range(offset, offset + limit - 1).execute().data
        )

    def get(self, category_id: int) -> dict | None:
        rows = self.client.table("categoria").select(self.COLUMNS).eq("id_categoria", category_id).execute().data
        return rows[0] if rows else None

    def write(self, actor_id: int, category_id: int | None, values: dict) -> dict:
        return self.client.rpc("autoruta_write_category", {
            "p_actor": actor_id, "p_category": category_id, "p_values": values,
        }).execute().data
