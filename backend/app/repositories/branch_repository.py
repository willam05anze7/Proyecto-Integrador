from supabase import Client


class BranchRepository:
    COLUMNS = (
        "id_sucursal,nombre,direccion,horario_atencion,"
        "telefonos:sucursal_telefono(id_telefono,id_sucursal,telefono),"
        "horarios:sucursal_horario(id_horario,id_sucursal,dia_semana,hora_apertura,hora_cierre,cerrado)"
    )

    def __init__(self, client: Client) -> None:
        self.client = client

    def list(self, search: str, offset: int, limit: int) -> list[dict]:
        query = self.client.table("sucursal").select(self.COLUMNS)
        if search:
            safe_search = search.replace("_", r"\_")
            query = query.ilike("nombre", f"%{safe_search}%")
        return query.order("nombre").order("id_sucursal").range(offset, offset + limit - 1).execute().data

    def get(self, branch_id: int) -> dict | None:
        rows = self.client.table("sucursal").select(self.COLUMNS).eq("id_sucursal", branch_id).execute().data
        return rows[0] if rows else None

    def write(
        self, action: str, actor_id: int, branch_id: int | None = None, item_id: int | None = None,
        values: dict | None = None,
    ) -> dict:
        return self.client.rpc("autoruta_write_branch", {
            "p_action": action, "p_actor": actor_id, "p_branch": branch_id,
            "p_item": item_id, "p_values": values or {},
        }).execute().data
