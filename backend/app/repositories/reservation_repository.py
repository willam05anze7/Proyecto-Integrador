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

    def qr_payment(self, profile: UserProfile, reservation: int, concept: str, key: str, method: str = "qr") -> dict:
        return self.client.rpc("autoruta_qr_test_payment", {
            "p_kind": profile.tipo_perfil,
            "p_actor": profile.id_perfil,
            "p_reservation": reservation,
            "p_concept": concept,
            "p_key": key,
            "p_method": method,
        }).execute().data

    def close_view(self, profile: UserProfile, reservation: int) -> dict:
        return self.client.rpc("autoruta_simple_close_view", {
            "p_actor": profile.id_perfil, "p_reservation": reservation,
        }).execute().data

    def close_collect(self, profile: UserProfile, reservation: int, request: dict) -> dict:
        return self.client.rpc("autoruta_simple_collect", {
            "p_actor": profile.id_perfil, "p_reservation": reservation, "p_request": request,
        }).execute().data

    def close_settle(self, profile: UserProfile, reservation: int, key: str) -> dict:
        return self.client.rpc("autoruta_simple_settle", {
            "p_actor": profile.id_perfil, "p_reservation": reservation, "p_key": key,
        }).execute().data

    def send_notice(self, profile: UserProfile, reservation: int, kind: str) -> dict:
        return self.client.rpc("autoruta_send_reservation_notice", {
            "p_actor": profile.id_perfil, "p_reservation": reservation, "p_kind": kind,
        }).execute().data

    def availability(self, **filters) -> list[int]:
        return self.client.rpc("autoruta_reservation_availability", filters).execute().data
