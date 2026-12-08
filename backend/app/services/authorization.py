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
    ("pricing", "read"): (("empleado", "owner"), ("empleado", "counter"), ("empleado", "billing")),
    ("pricing", "edit"): ("empleado", "owner"),
    ("pricing", "discount"): (("empleado", "owner"), ("empleado", "counter"), ("empleado", "billing")),
    ("pricing", "request_discount"): (("empleado", "counter"), ("empleado", "billing")),
    ("pricing", "approve_discount"): ("empleado", "owner"),
}


def profile_role(profile: UserProfile) -> str | None:
    if profile.tipo_perfil == "cliente":
        return "customer" if profile.rol is None else None
    return EMPLOYEE_ROLE_KEYS.get(normalize_role(profile.rol or ""))


def allows(profile: UserProfile, module: str, action: str) -> bool:
    role = profile_role(profile)
    if (module, action) == ("fleet", "read"):
        return profile.tipo_perfil == "empleado" and profile.estado.strip().casefold() == "activo" and role in {
            "owner", "counter", "maintenance", "handover",
        }
    permission = PERMISSIONS.get((module, action))
    if isinstance(permission, tuple) and permission and isinstance(permission[0], tuple):
        granted = (profile.tipo_perfil, role) in permission
    else:
        granted = permission == (profile.tipo_perfil, role)
    return role is not None and profile.estado.strip().casefold() == "activo" and granted


def owns_resource(profile: UserProfile, kind: str, owner_id: int) -> bool:
    return profile.tipo_perfil == kind and profile.id_perfil == owner_id


def belongs_to_branch(profile: UserProfile, branch_id: int) -> bool:
    return profile.tipo_perfil == "empleado" and profile.id_sucursal == branch_id
