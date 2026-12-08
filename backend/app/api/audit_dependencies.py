from app.core.config import get_settings
from app.core.database import get_supabase_client
from app.repositories.audit_repository import AuditRepository
from app.services.audit_service import AuditService


def get_optional_audit() -> AuditService | None:
    if not get_settings().audit_enabled:
        return None
    return AuditService(AuditRepository(get_supabase_client()))
