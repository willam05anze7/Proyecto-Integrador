from datetime import datetime
from uuid import UUID

from supabase import Client

from app.models.user import CustomerProfile, EmployeeProfile


class UserRepository:
    def __init__(self, client: Client) -> None:
        self.client = client

    def find_employees(self, subject: UUID) -> list[EmployeeProfile]:
        result = (
            self.client.table("usuario")
            .select(
                "id_usuario,nombre,estado,bloqueado_hasta,id_sucursal,"
                "rol!usuario_id_rol_fkey(nombre),sucursal!usuario_id_sucursal_fkey(nombre)"
            )
            .eq("auth_user_id", str(subject))
            .limit(2)
            .execute()
        )
        employees = []
        for row in result.data:
            blocked_until = row["bloqueado_hasta"]
            employees.append(EmployeeProfile(
                id_usuario=row["id_usuario"],
                nombre=row["nombre"],
                estado=row["estado"],
                bloqueado_hasta=datetime.fromisoformat(blocked_until) if blocked_until else None,
                rol=(row["rol"] or {}).get("nombre"),
                sucursal=(row["sucursal"] or {}).get("nombre"),
                id_sucursal=row["id_sucursal"],
            ))
        return employees

    def find_customers(self, subject: UUID) -> list[CustomerProfile]:
        result = (
            self.client.table("cliente")
            .select("id_cliente,nombre,apellido,estado")
            .eq("auth_user_id", str(subject))
            .limit(2)
            .execute()
        )
        return [
            CustomerProfile(row["id_cliente"], f'{row["nombre"]} {row["apellido"]}'.strip(), row["estado"])
            for row in result.data
        ]


class UserRelationNotFoundError(Exception):
    pass
