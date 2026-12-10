import os
from functools import lru_cache
from pathlib import Path

from dotenv import load_dotenv

BACKEND_DIR = Path(__file__).resolve().parents[2]
load_dotenv(BACKEND_DIR / ".env")


class Settings:
    def __init__(self) -> None:
        self.supabase_url = os.getenv("SUPABASE_URL", "").strip()
        self.supabase_publishable_key = os.getenv("SUPABASE_PUBLISHABLE_KEY", "").strip()
        self.supabase_service_role_key = os.getenv("SUPABASE_SERVICE_ROLE_KEY", "").strip()
        self.vehicle_images_bucket = os.getenv(
            "SUPABASE_VEHICLE_IMAGES_BUCKET", "vehiculos"
        ).strip()
        self.frontend_origins = [
            origin.strip()
            for origin in os.getenv(
                "FRONTEND_ORIGINS",
                "http://localhost:3000,http://127.0.0.1:3000",
            ).split(",")
            if origin.strip()
        ]
        self.environment = os.getenv("APP_ENV", "development").strip().lower()
        self.account_writes_enabled = os.getenv("AUTORUTA_ACCOUNT_WRITES_ENABLED") == "true"
        self.recovery_enabled = os.getenv("AUTORUTA_RECOVERY_ENABLED") == "true"
        self.access_policy_enabled = os.getenv("AUTORUTA_ACCESS_POLICY_ENABLED") == "true"
        self.failure_limit = os.getenv("AUTORUTA_FAILURE_LIMIT", "")
        self.failure_window = os.getenv("AUTORUTA_FAILURE_WINDOW_SECONDS", "")
        self.lock_seconds = os.getenv("AUTORUTA_LOCK_SECONDS", "")
        self.sessions_enabled = os.getenv("AUTORUTA_WEB_SESSIONS_ENABLED") == "true"
        self.audit_enabled = os.getenv("AUTORUTA_AUDIT_ENABLED") == "true"
        self.finance_writes_enabled = os.getenv("AUTORUTA_FINANCE_WRITES_ENABLED") == "true"
        self.maintenance_writes_enabled = os.getenv("AUTORUTA_MAINTENANCE_WRITES_ENABLED") == "true"
        self.incident_writes_enabled = os.getenv("AUTORUTA_INCIDENT_WRITES_ENABLED") == "true"
        self.incident_evidence_enabled = os.getenv("AUTORUTA_INCIDENT_EVIDENCE_ENABLED") == "true"
        self.notification_writes_enabled = os.getenv("AUTORUTA_NOTIFICATION_WRITES_ENABLED") == "true"
        self.notification_dispatch_enabled = os.getenv("AUTORUTA_NOTIFICATION_DISPATCH_ENABLED") == "true"
        self.firebase_project = os.getenv("AUTORUTA_FIREBASE_PROJECT", "").strip()
        self.configuration_writes_enabled = os.getenv("AUTORUTA_CONFIGURATION_WRITES_ENABLED") == "true"
        self.pricing_writes_enabled = os.getenv("AUTORUTA_PRICING_WRITES_ENABLED") == "true"
        self.reservation_writes_enabled = os.getenv("AUTORUTA_RESERVATION_WRITES_ENABLED") == "true"
        self.fleet_writes_enabled = os.getenv("AUTORUTA_FLEET_WRITES_ENABLED") == "true"
        self.transfer_writes_enabled = os.getenv("AUTORUTA_TRANSFER_WRITES_ENABLED") == "true"
        self.vehicle_images_enabled = os.getenv("AUTORUTA_VEHICLE_IMAGES_ENABLED") == "true"
        self.fleet_documents_enabled = os.getenv("AUTORUTA_FLEET_DOCUMENTS_ENABLED") == "true"
        self.handover_writes_enabled = os.getenv("AUTORUTA_HANDOVER_WRITES_ENABLED") == "true"
        self.handover_evidence_enabled = os.getenv("AUTORUTA_HANDOVER_EVIDENCE_ENABLED") == "true"
        self.handover_evidence_bucket = os.getenv("AUTORUTA_HANDOVER_EVIDENCE_BUCKET", "evidencias-operaciones").strip()
        self.session_key = os.getenv("AUTORUTA_SESSION_ENCRYPTION_KEY", "")
        self.session_idle = os.getenv("AUTORUTA_SESSION_IDLE_SECONDS", "")
        self.session_lifetime = os.getenv("AUTORUTA_SESSION_LIFETIME_SECONDS", "")

    def session_limits(self) -> tuple[int, int]:
        idle = self.positive_int(self.session_idle, "AUTORUTA_SESSION_IDLE_SECONDS")
        lifetime = self.positive_int(self.session_lifetime, "AUTORUTA_SESSION_LIFETIME_SECONDS")
        if idle > lifetime:
            raise RuntimeError("La inactividad debe ser menor o igual a la duración de la sesión.")
        return idle, lifetime

    def access_limits(self) -> tuple[int, int, int]:
        return (
            self.positive_int(self.failure_limit, "AUTORUTA_FAILURE_LIMIT"),
            self.positive_int(self.failure_window, "AUTORUTA_FAILURE_WINDOW_SECONDS"),
            self.positive_int(self.lock_seconds, "AUTORUTA_LOCK_SECONDS"),
        )

    @staticmethod
    def positive_int(value: str, name: str) -> int:
        if not value.isdecimal() or not 0 < int(value) <= 2147483647:
            raise RuntimeError(f"{name} requiere un entero positivo aprobado.")
        return int(value)

    @property
    def is_production(self) -> bool:
        return self.environment == "production"

    def validate(self) -> None:
        if self.access_policy_enabled:
            self.access_limits()
        if self.sessions_enabled:
            from cryptography.fernet import Fernet

            self.session_limits()
            try:
                Fernet(self.session_key)
            except (ValueError, TypeError):
                raise RuntimeError("AUTORUTA_SESSION_ENCRYPTION_KEY no es válida.") from None
        missing = [
            name
            for name, value in (
                ("SUPABASE_URL", self.supabase_url),
                ("SUPABASE_PUBLISHABLE_KEY", self.supabase_publishable_key),
                ("SUPABASE_SERVICE_ROLE_KEY", self.supabase_service_role_key),
            )
            if not value
        ]
        if missing:
            raise RuntimeError(
                f"Faltan variables requeridas en backend/.env: {', '.join(missing)}."
            )
        if any(
            placeholder in value.lower()
            for value in (
                self.supabase_url,
                self.supabase_publishable_key,
                self.supabase_service_role_key,
            )
            for placeholder in ("your-project", "your-server", "replace-with")
        ):
            raise RuntimeError(
                "backend/.env todavía contiene valores de ejemplo; reemplázalos por valores reales."
            )
        if self.supabase_service_role_key.startswith("sb_publishable_"):
            raise RuntimeError(
                "SUPABASE_SERVICE_ROLE_KEY no puede ser una clave publishable; configura una clave secreta de servidor."
            )
        if not self.supabase_url.startswith(("https://", "http://")):
            raise RuntimeError("SUPABASE_URL debe comenzar con https:// o http://.")
        if self.is_production and not self.supabase_url.startswith("https://"):
            raise RuntimeError("SUPABASE_URL debe usar HTTPS en producción.")
        if (
            self.supabase_publishable_key == self.supabase_service_role_key
            or self.supabase_publishable_key.startswith("sb_secret_")
        ):
            raise RuntimeError("SUPABASE_PUBLISHABLE_KEY debe ser una clave pública.")
        if self.vehicle_images_bucket != "vehiculos":
            raise RuntimeError("SUPABASE_VEHICLE_IMAGES_BUCKET debe ser vehiculos.")


@lru_cache
def get_settings() -> Settings:
    return Settings()
