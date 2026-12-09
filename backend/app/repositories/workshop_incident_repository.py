from typing import Any, Protocol

from supabase import Client


class OperationsStore(Protocol):
    def execute(self, procedure: str, parameters: dict[str, object]) -> Any: ...


class WorkshopIncidentRepository:
    def __init__(self, client: Client) -> None:
        self.client = client

    def execute(self, procedure: str, parameters: dict[str, object]) -> Any:
        return self.client.rpc(procedure, parameters).execute().data
