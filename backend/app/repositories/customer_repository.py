from __future__ import annotations

from dataclasses import fields as dataclass_fields
from datetime import date

from supabase import Client

from app.models.customer import CustomerRecord

CUSTOMER_COLUMNS = (
    "id_cliente,tipo_documento,numero_documento,nombre,apellido,telefono,"
    "email,fecha_nacimiento,tipo_cliente,numero_licencia,vencimiento_licencia,"
    "estado,limite_credito,plazo_credito,fecha_expedicion_licencia"
)


class CustomerRepository:
    def __init__(self, client: Client) -> None:
        self.client = client

    # ------------------------------------------------------------------
    # Lecturas
    # ------------------------------------------------------------------

    def list(self, search: str, estado: str | None, offset: int, limit: int) -> list[CustomerRecord]:
        query = self.client.table("cliente").select(CUSTOMER_COLUMNS)
        for term in search.split():
            pattern = "%" + term.replace("_", r"\_") + "%"
            query = query.or_(
                f'nombre.ilike."{pattern}",'
                f'apellido.ilike."{pattern}",'
                f'email.ilike."{pattern}",'
                f'numero_documento.ilike."{pattern}"'
            )
        if estado:
            query = query.eq("estado", estado)
        rows = query.order("apellido").order("nombre").order("id_cliente").range(
            offset, offset + limit - 1
        ).execute().data
        return [self._map(row) for row in rows]

    def get(self, customer_id: int) -> CustomerRecord | None:
        rows = (
            self.client.table("cliente")
            .select(CUSTOMER_COLUMNS)
            .eq("id_cliente", customer_id)
            .limit(1)
            .execute()
            .data
        )
        return self._map(rows[0]) if rows else None

    def get_by_auth(self, auth_user_id: str) -> CustomerRecord | None:
        rows = (
            self.client.table("cliente")
            .select(CUSTOMER_COLUMNS)
            .eq("auth_user_id", auth_user_id)
            .limit(1)
            .execute()
            .data
        )
        return self._map(rows[0]) if rows else None

    # ------------------------------------------------------------------
    # Escritura (via RPC — solo service_role puede ejecutar la función)
    # ------------------------------------------------------------------

    def write(self, action: str, actor_id: int, customer_id: int, values: dict) -> dict:
        return self.client.rpc("autoruta_customer_write_checked", {
            "p_action":   action,
            "p_actor":    actor_id,
            "p_customer": customer_id,
            "p_values":   values,
        }).execute().data

    def register_company(self, actor_id: int, customer_id: int) -> dict:
        return self.client.rpc("autoruta_customer_company_register", {
            "p_actor": actor_id, "p_customer": customer_id,
        }).execute().data

    # ------------------------------------------------------------------
    # Autoedición del cliente (escribe directo — campos permitidos limitados)
    # ------------------------------------------------------------------

    def self_update(self, customer_id: int, values: dict) -> None:
        self.client.rpc("autoruta_customer_self_update", {
            "p_customer": customer_id, "p_values": values,
        }).execute()

    # ------------------------------------------------------------------
    # Historial — consultas encadenadas por relaciones existentes
    # ------------------------------------------------------------------

    def history_rentals(self, customer_id: int, branch: int, limit: int) -> list[dict]:
        return (
            self.client.table("alquiler")
            .select(
                "id_alquiler,fecha_alquiler,kilometraje_entrega,combustible_entrega,"
                "reserva!inner(fecha_inicio,fecha_fin,estado),"
                "devoluciones:devolucion(id_devolucion,fecha_devolucion,kilometraje_devolucion)"
            )
            .eq("reserva.id_cliente", customer_id)
            .eq("id_sucursal", branch)
            .order("fecha_alquiler", desc=True)
            .order("id_alquiler", desc=True)
            .limit(limit)
            .execute()
            .data
        )

    def get_category_min_experience(self, category_id: int) -> int | None:
        rows = (
            self.client.table("categoria")
            .select("experiencia_minima_anos")
            .eq("id_categoria", category_id)
            .limit(1)
            .execute()
            .data
        )
        return rows[0]["experiencia_minima_anos"] if rows else None

    # ------------------------------------------------------------------
    # Helpers
    # ------------------------------------------------------------------

    @staticmethod
    def _map(row: dict) -> CustomerRecord:
        return CustomerRecord(
            id_cliente=row["id_cliente"],
            tipo_documento=row["tipo_documento"],
            numero_documento=row["numero_documento"],
            nombre=row["nombre"],
            apellido=row["apellido"],
            telefono=row["telefono"],
            email=row["email"],
            fecha_nacimiento=row["fecha_nacimiento"],
            tipo_cliente=row["tipo_cliente"],
            numero_licencia=row.get("numero_licencia"),
            vencimiento_licencia=row.get("vencimiento_licencia"),
            estado=row["estado"],
            limite_credito=row.get("limite_credito"),
            plazo_credito=row.get("plazo_credito"),
            fecha_expedicion_licencia=row.get("fecha_expedicion_licencia"),
        )
