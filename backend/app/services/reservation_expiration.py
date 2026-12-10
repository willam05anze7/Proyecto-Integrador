"""Procesa reservas vencidas desde una tarea del servidor."""

import asyncio
import logging

import httpx
from postgrest.exceptions import APIError
from app.core.config import get_settings
from app.core.database import get_supabase_client
from app.repositories.reservation_repository import ReservationRepository

logger = logging.getLogger(__name__)
CHECK_INTERVAL_SECONDS = 60


class ReservationExpiration:
    def __init__(self, repository: ReservationRepository) -> None:
        self.repository = repository

    def run(self) -> tuple[int, int]:
        after = expired = failed = 0
        while True:
            batch = self.repository.due(after)
            if not batch:
                return expired, failed
            for reservation in batch:
                try:
                    expired += self.repository.expire(reservation)
                except (APIError, httpx.HTTPError):
                    logger.error("No se pudo verificar el vencimiento de la reserva %s", reservation)
                    failed += 1
            after = batch[-1]


def run_expiration() -> tuple[int, int]:
    return ReservationExpiration(ReservationRepository(get_supabase_client())).run()


async def expire_periodically() -> None:
    while True:
        try:
            expired, failed = await asyncio.to_thread(run_expiration)
            if expired or failed:
                logger.info("Vencimiento de reservas: %s canceladas y %s pendientes de verificar", expired, failed)
        except (APIError, httpx.HTTPError):
            logger.warning("No se pudo consultar las reservas vencidas")
        await asyncio.sleep(CHECK_INTERVAL_SECONDS)


def main() -> None:
    settings = get_settings()
    if not settings.reservation_writes_enabled or not settings.audit_enabled:
        raise SystemExit("La gestión de reservas aún no está habilitada.")
    expired, failed = run_expiration()
    print(f"Reservas vencidas canceladas: {expired}. Pendientes de verificar: {failed}.")
    raise SystemExit(int(failed > 0))


if __name__ == "__main__":
    main()
