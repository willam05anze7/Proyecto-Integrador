from typing import Any, Protocol

from supabase import Client


class RpcStore(Protocol):
    def call(self, function: str, **parameters: object) -> Any: ...


class NotificationReportRepository:
    def __init__(self, client: Client) -> None:
        self.client = client

    def call(self, function: str, **parameters: object) -> Any:
        return self.client.rpc(function, parameters).execute().data
