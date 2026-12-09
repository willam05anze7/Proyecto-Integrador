from supabase import Client

from app.models.user import UserProfile


class ReservationRepository:
    def __init__(self, client: Client) -> None:
        self.client = client

    def lookup(self, profile: UserProfile, action: str, **values):
        return self.client.rpc("autoruta_read_reservations", {
            "p_kind": profile.tipo_perfil,
            "p_actor": profile.id_perfil,
            "p_action": action,
            "p_values": values,
        }).execute().data

    def write(self, profile: UserProfile, action: str, **values) -> dict:
        return self._write(profile.tipo_perfil, profile.id_perfil, action, values)

    def publish_terms(self, actor_id: int, version: str, text: str, recargo_diario_joven: str | None) -> dict:
        return self.client.rpc("autoruta_publish_reservation_terms", {
            "p_actor": actor_id,
            "p_version": version,
            "p_text": text,
            "p_daily": recargo_diario_joven,
        }).execute().data

    def due(self, after: int) -> list[int]:
        return self.client.rpc("autoruta_due_reservations", {"p_after": after, "p_limit": 100}).execute().data

    def expire(self, reservation: int) -> bool:
        return self._write(None, None, "expire", {"id_reserva": reservation}) is not None

    def _write(self, kind: str | None, actor: int | None, action: str, values: dict) -> dict | None:
        return self.client.rpc("autoruta_write_reservation", {
            "p_kind": kind,
            "p_actor": actor,
            "p_action": action,
            "p_values": values,
        }).execute().data

    def availability(self, **filters) -> list[int]:
        return self.client.rpc("autoruta_reservation_availability", filters).execute().data
