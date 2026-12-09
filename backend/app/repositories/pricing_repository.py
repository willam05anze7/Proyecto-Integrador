from uuid import UUID

from supabase import Client


class PricingRepository:
    def __init__(self, client: Client) -> None:
        self.client = client

    def categories(self) -> list[dict]:
        categories = self.client.table("categoria").select(
            "id_categoria,nombre"
        ).order("nombre").execute().data
        rates = {
            row["id_categoria"]: {
                key: row[key]
                for key in ("tarifa_dia", "tarifa_semana", "tarifa_mes", "actualizado_en")
            }
            for row in self.client.table("autoruta_tarifa_categoria").select(
                "id_categoria,tarifa_dia,tarifa_semana,tarifa_mes,actualizado_en"
            ).execute().data
        }
        return [
            {**category, "tarifa": rates.get(category["id_categoria"])}
            for category in categories
        ]

    def rates(self) -> list[dict]:
        rows = self.client.table("autoruta_tarifa_categoria").select(
            "id_categoria,tarifa_dia,tarifa_semana,tarifa_mes,actualizado_en"
        ).order("id_categoria").execute().data
        categories = {
            row["id_categoria"]: row["nombre"]
            for row in self.client.table("categoria").select("id_categoria,nombre").execute().data
        }
        return [
            {
                "id_categoria": row["id_categoria"],
                "categoria": categories[row["id_categoria"]],
                "tarifa_dia": row["tarifa_dia"],
                "tarifa_semana": row["tarifa_semana"],
                "tarifa_mes": row["tarifa_mes"],
                "actualizado_en": row["actualizado_en"],
            }
            for row in rows
        ]

    def vehicle_pricing(self, vehicle_id: int) -> dict | None:
        rows = self.client.table("vehiculo").select(
            "id_vehiculo,id_categoria,monto_garantia"
        ).eq("id_vehiculo", vehicle_id).limit(1).execute().data
        if not rows:
            return None
        row = rows[0]
        category_id = row["id_categoria"]
        rates = self.client.table("autoruta_tarifa_categoria").select(
            "tarifa_dia,tarifa_semana,tarifa_mes"
        ).eq("id_categoria", category_id).limit(1).execute().data
        category_rows = self.client.table("categoria").select("nombre").eq(
            "id_categoria", category_id
        ).limit(1).execute().data
        if not rates:
            return {**row, "rates": None}
        return {
            **row, "rates": rates[0],
            "category_name": category_rows[0]["nombre"] if category_rows else "",
        }

    def seasons(self) -> list[dict]:
        return self.client.table("temporada").select(
            "id_temporada,nombre,fecha_inicio,fecha_fin,porcentaje_incremento"
        ).order("fecha_inicio").order("id_temporada").execute().data

    def season_for_date(self, pickup: str) -> list[dict]:
        return self.client.table("temporada").select(
            "id_temporada,nombre,fecha_inicio,fecha_fin,porcentaje_incremento"
        ).lte("fecha_inicio", pickup).gte("fecha_fin", pickup).limit(2).execute().data

    def extras(self, ids: list[int] | None = None) -> list[dict]:
        query = self.client.table("extra").select("id_extra,nombre,costo_unitario").order("nombre")
        if ids is not None:
            if not ids:
                return []
            query = query.in_("id_extra", ids)
        return query.execute().data

    def mileage_plans(self, active_only: bool = False) -> list[dict]:
        query = self.client.table("autoruta_plan_kilometraje").select(
            "id,nombre,kilometros_diarios,costo_diario,costo_kilometro_adicional,activo"
        ).order("nombre")
        if active_only:
            query = query.eq("activo", True)
        return query.execute().data

    def mileage_plan(self, plan_id: UUID) -> dict | None:
        rows = self.client.table("autoruta_plan_kilometraje").select(
            "id,nombre,kilometros_diarios,costo_diario,costo_kilometro_adicional,activo"
        ).eq("id", str(plan_id)).eq("activo", True).limit(1).execute().data
        return rows[0] if rows else None

    def discount_rules(self) -> list[dict]:
        return self.client.table("autoruta_regla_descuento").select(
            "id,nombre,porcentaje,fecha_inicio,fecha_fin,activo"
        ).order("nombre").execute().data

    def discount_rule(self, discount_id: UUID) -> dict | None:
        rows = self.client.table("autoruta_regla_descuento").select(
            "id,nombre,porcentaje,fecha_inicio,fecha_fin,activo"
        ).eq("id", str(discount_id)).limit(1).execute().data
        return rows[0] if rows else None

    def write(self, action: str, actor: int, kind: str, item: int | UUID | None, values: dict) -> dict:
        return self.client.rpc("autoruta_pricing_write", {
            "p_action": action, "p_actor": actor, "p_kind": kind,
            "p_item": str(item) if item is not None else None, "p_values": values,
        }).execute().data

    def submit_discount(self, actor: int, percentage: str, subtotal: str, fingerprint: str, reason: str) -> dict:
        return self.client.rpc("autoruta_pricing_submit_discount", {
            "p_actor": actor, "p_percentage": percentage, "p_subtotal": subtotal,
            "p_fingerprint": fingerprint, "p_reason": reason,
        }).execute().data

    def decide_discount(self, actor: int, request_id: UUID, approved: bool) -> dict:
        return self.client.rpc("autoruta_pricing_decide_discount", {
            "p_actor": actor, "p_request": str(request_id), "p_approved": approved,
        }).execute().data

    def discount_request(self, request_id: UUID) -> dict | None:
        rows = self.client.table("autoruta_solicitud_descuento").select(
            "id,solicitante,porcentaje,subtotal,huella_cotizacion,estado,motivo,solicitada_en"
        ).eq("id", str(request_id)).limit(1).execute().data
        return rows[0] if rows else None

    def discount_requests(self, actor: int | None = None, pending_only: bool = True) -> list[dict]:
        query = self.client.table("autoruta_solicitud_descuento").select(
            "id,solicitante,porcentaje,estado,motivo,solicitada_en"
        ).order("solicitada_en", desc=True)
        if actor is not None:
            query = query.eq("solicitante", actor)
        if pending_only:
            query = query.eq("estado", "pendiente")
        return query.limit(100).execute().data
