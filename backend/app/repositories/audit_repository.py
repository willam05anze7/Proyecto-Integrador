from uuid import UUID

from supabase import Client

from app.schemas.audit import AuditFilters


class AuditRepository:
    def __init__(self, client: Client) -> None:
        self.client = client

    def append(self, event: dict, subject: UUID | None = None) -> None:
        self.client.rpc("autoruta_append_audit", {
            "p_event": event, "p_subject": str(subject) if subject else None,
        }).execute()

    def list(self, filters: AuditFilters) -> list[dict]:
        query = self.client.table("autoruta_audit_event").select(
            "id,occurred_at,module,action,result,actor_kind,actor_id,entity_kind,entity_id,before,after,changed_fields"
        )
        for field in ("actor_id", "actor_kind", "action", "module", "result", "entity_kind", "entity_id"):
            value = getattr(filters, field)
            if value is not None:
                query = query.eq(field, value)
        if filters.branch_id is not None:
            query = query.or_(f"before->>id_sucursal.eq.{filters.branch_id},after->>id_sucursal.eq.{filters.branch_id}")
        if filters.since:
            query = query.gte("occurred_at", filters.since.isoformat())
        if filters.until:
            query = query.lt("occurred_at", filters.until.isoformat())
        return query.order("occurred_at", desc=True).order("id", desc=True).range(filters.offset, filters.offset + filters.limit - 1).execute().data
