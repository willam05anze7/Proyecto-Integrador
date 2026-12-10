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
    parser.add_argument("--pickup-reminder-minutes", type=int)
    parser.add_argument("--return-reminder-minutes", type=int)
    parser.add_argument("--dispatch", action="store_true")
    args = parser.parse_args()
    settings = get_settings()
    reminder_windows = (args.pickup_reminder_minutes, args.return_reminder_minutes)
    reminders = any(minutes is not None for minutes in reminder_windows)
    if any(minutes is not None and minutes <= 0 for minutes in reminder_windows):
        parser.error("Los minutos de anticipación deben ser positivos.")
    if (args.vehicle or reminders) and not settings.notification_writes_enabled:
        parser.error("La generación de alertas está deshabilitada.")
    if args.dispatch and (not settings.notification_dispatch_enabled or not settings.firebase_project):
        parser.error("El despacho de notificaciones está deshabilitado o carece de proyecto.")
    if not (args.vehicle or reminders or args.dispatch):
        parser.error("Especifica un vehículo, una ventana de recordatorios o una ejecución de despacho.")
    store = NotificationReportRepository(get_supabase_client())
    if reminders:
        store.call("autoruta_notice_evaluate_reservations",
                   p_pickup_minutes=args.pickup_reminder_minutes, p_return_minutes=args.return_reminder_minutes)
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
