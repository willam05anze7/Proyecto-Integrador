from uuid import UUID

from supabase import Client


class AccessRepository:
    def __init__(self, client: Client) -> None:
        self.client = client

    def failed_password(self, email: str, limit: int, window: int, lock: int) -> None:
        self.client.rpc("autoruta_failed_password", {
            "p_email": email, "p_limit": limit, "p_window": window, "p_lock": lock,
        }).execute()

    def successful_password(self, subject: UUID) -> bool:
        return self.client.rpc("autoruta_successful_password", {"p_subject": str(subject)}).execute().data is True

    def blocked(self, subject: UUID) -> bool:
        return self.client.rpc("autoruta_access_blocked", {"p_subject": str(subject)}).execute().data is not False
