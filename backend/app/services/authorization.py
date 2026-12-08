from app.core.security import EMPLOYEE_ROLE_KEYS, normalize_role
from app.models.user import UserProfile


PERMISSIONS = {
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
    # Módulo 04 — Clientes
    # read: Admin, Vendedor, Entrega/recepción, Cajero
    # manage: Admin y Vendedor (crear, editar datos y licencia)
    # status: solo Admin (bloquear / cambiar estado)
}


def profile_role(profile: UserProfile) -> str | None:
    if profile.tipo_perfil == "cliente":
        return "customer" if profile.rol is None else None
    return EMPLOYEE_ROLE_KEYS.get(normalize_role(profile.rol or ""))


def allows(profile: UserProfile, module: str, action: str) -> bool:
    role = profile_role(profile)
    active = profile.estado.strip().casefold() == "activo"

    if (module, action) == ("fleet", "read"):
        return profile.tipo_perfil == "empleado" and active and role in {
            "owner", "counter", "maintenance", "handover",
        }

    # customers.read → Admin, Vendedor, Entrega/recepción, Cajero
    if (module, action) == ("customers", "read"):
        return profile.tipo_perfil == "empleado" and active and role in {
            "owner", "counter", "handover", "billing",
        }

    # customers.manage → Admin y Vendedor (editar datos y licencia)
    if (module, action) == ("customers", "manage"):
        return profile.tipo_perfil == "empleado" and active and role in {
            "owner", "counter",
        }

    # customers.status → solo Administrador
    if (module, action) == ("customers", "status"):
        return profile.tipo_perfil == "empleado" and active and role == "owner"

    return (
        role is not None
        and active
        and PERMISSIONS.get((module, action)) == (profile.tipo_perfil, role)
    )


def owns_resource(profile: UserProfile, kind: str, owner_id: int) -> bool:
    return profile.tipo_perfil == kind and profile.id_perfil == owner_id


def belongs_to_branch(profile: UserProfile, branch_id: int) -> bool:
    return profile.tipo_perfil == "empleado" and profile.id_sucursal == branch_id
