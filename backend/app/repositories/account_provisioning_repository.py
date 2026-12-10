from uuid import uuid4

from supabase import Client


class AccountProvisioningRepository:
    def __init__(self, client: Client) -> None:
        self.client = client

    def prepare(self, kind: str, email: str, profile: dict, actor_id: int | None) -> str:
        ticket = str(uuid4())
        self.client.rpc("autoruta_prepare_account", {
            "ticket": ticket, "kind": kind, "account_email": email,
            "profile": profile, "actor_id": actor_id,
        }).execute()
        return ticket

    def finish(self, ticket: str) -> int | None:
        return self.client.rpc("autoruta_finish_account", {"ticket": ticket}).execute().data
