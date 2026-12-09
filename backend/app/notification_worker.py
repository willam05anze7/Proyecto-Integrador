"""One bounded invocation for an externally coordinated scheduler."""

import argparse

import httpx

from app.core.config import get_settings
from app.core.database import get_supabase_client
from app.repositories.notification_report_repository import NotificationReportRepository
from app.services.notification_report_service import FirebaseMessagingAdapter, NotificationDispatcher


def main() -> None:
    parser = argparse.ArgumentParser()
    parser.add_argument("--vehicle", type=int, action="append", default=[])
    parser.add_argument("--dispatch", action="store_true")
    args = parser.parse_args()
    settings = get_settings()
    if args.vehicle and not settings.notification_writes_enabled:
        parser.error("La generación de alertas está deshabilitada.")
    if args.dispatch and (not settings.notification_dispatch_enabled or not settings.firebase_project):
        parser.error("El despacho de notificaciones está deshabilitado o carece de proyecto.")
    if not (args.vehicle or args.dispatch):
        parser.error("Especifica un vehículo o una ejecución de despacho.")
    store = NotificationReportRepository(get_supabase_client())
    for vehicle in sorted(set(args.vehicle)):
        if vehicle <= 0:
            parser.error("El identificador del vehículo debe ser positivo.")
        store.call("autoruta_notice_evaluate_vehicle", p_vehicle=vehicle)
    if args.dispatch:
        try:
            import google.auth
            from google.auth.transport.requests import Request
        except ImportError:
            parser.error("El despacho requiere google-auth y su transporte requests.")
        credentials, _ = google.auth.default(scopes=["https://www.googleapis.com/auth/firebase.messaging"])

        def oauth() -> str:
            if not credentials.valid:
                credentials.refresh(Request())
            return credentials.token

        with httpx.Client() as transport:
            sender = FirebaseMessagingAdapter(transport, settings.firebase_project, oauth, enabled=True)
            NotificationDispatcher(store, sender).run_once(enabled=True)


if __name__ == "__main__":
    main()
