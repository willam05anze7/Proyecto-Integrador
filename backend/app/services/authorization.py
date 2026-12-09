from app.core.security import EMPLOYEE_ROLE_KEYS, normalize_role
from app.models.user import UserProfile


PERMISSIONS = {
    ("deliveries", "confirm"): ("empleado", "handover"),
    ("returns", "confirm"): ("empleado", "handover"),
    ("operation_evidence", "write"): ("empleado", "handover"),
    ("cleaning", "complete"): ("empleado", "maintenance"),
    ("audit", "read"): ("empleado", "owner"),
    ("branches", "read"): ("empleado", "owner"),
    ("branches", "edit"): ("empleado", "owner"),
    ("categories", "read"): ("empleado", "owner"),
    ("categories", "edit"): ("empleado", "owner"),
    ("employees", "read"): ("empleado", "owner"),
    ("employees", "create"): ("empleado", "owner"),
    ("employees", "edit"): ("empleado", "owner"),
    ("employees", "assign"): ("empleado", "owner"),
    ("employees", "status"): ("empleado", "owner"),
    ("fleet", "legacy_admin"): ("empleado", "owner"),
    ("fleet", "manage"): ("empleado", "owner"),
    ("fleet", "history"): ("empleado", "owner"),
    ("fleet", "documents"): ("empleado", "owner"),
    ("fleet", "transfer"): ("empleado", "owner"),
}

FINANCE_ROLES = {
    "read": frozenset({"billing", "owner"}),
    "record_payment": frozenset({"billing", "counter", "handover"}),
    "record_guarantee": frozenset({"billing", "counter"}),
    "cashier_operations": frozenset({"billing"}),
    "reservation_summary": frozenset({"billing", "owner", "counter", "handover"}),
}

OPERATIONS_ROLES = {
    ("workshops", "read"): {"owner", "maintenance"},
    ("workshops", "manage"): {"owner"},
    ("workshops", "maintain"): {"maintenance"},
    ("workshops", "fitness"): {"owner", "maintenance", "handover"},
    ("workshops", "stock"): {"maintenance"},
    ("incidents", "read"): {"owner", "maintenance", "counter", "billing"},
    ("incidents", "read_charges"): {"owner", "billing"},
    ("incidents", "read_evidence"): {"owner", "counter"},
    ("incidents", "report"): {"counter"},
    ("incidents", "fine"): {"owner", "billing"},
    ("incidents", "followup"): {"owner"},
}


def profile_role(profile: UserProfile) -> str | None:
    if profile.tipo_perfil == "cliente":
        return "customer" if profile.rol is None else None
    return EMPLOYEE_ROLE_KEYS.get(normalize_role(profile.rol or ""))


def allows(profile: UserProfile, module: str, action: str) -> bool:
    role = profile_role(profile)
    if module == "notifications":
        return role is not None and profile.estado.strip().casefold() == "activo" and action in {"read", "mark"}
    if module == "reports":
        return role == "owner" and profile.estado.strip().casefold() == "activo" and action == "read"
    if (module, action) == ("incidents", "report") and role == "customer":
        return profile.estado.strip().casefold() == "activo"
    if module in {"workshops", "incidents"}:
        return (
            profile.tipo_perfil == "empleado" and profile.estado.strip().casefold() == "activo"
            and role in OPERATIONS_ROLES.get((module, action), set())
        )
    if module == "finance":
        return (
            profile.tipo_perfil == "empleado" and profile.estado.strip().casefold() == "activo"
            and role in FINANCE_ROLES.get(action, frozenset())
        )
    if action == "read" and module in {"deliveries", "returns", "operation_evidence"}:
        return profile.tipo_perfil == "empleado" and profile.estado.strip().casefold() == "activo" and role in {
            "owner", "handover",
        }
    if (module, action) == ("cleaning", "read"):
        return profile.tipo_perfil == "empleado" and profile.estado.strip().casefold() == "activo" and role in {
            "owner", "maintenance",
        }
    if (module, action) == ("fleet", "read"):
        return profile.tipo_perfil == "empleado" and profile.estado.strip().casefold() == "activo" and role in {
            "owner", "counter", "maintenance", "handover",
        }
    return (
        role is not None
        and profile.estado.strip().casefold() == "activo"
        and PERMISSIONS.get((module, action)) == (profile.tipo_perfil, role)
    )


def owns_resource(profile: UserProfile, kind: str, owner_id: int) -> bool:
    return profile.tipo_perfil == kind and profile.id_perfil == owner_id


def belongs_to_branch(profile: UserProfile, branch_id: int) -> bool:
    return profile.tipo_perfil == "empleado" and profile.id_sucursal == branch_id
