from dataclasses import fields as dataclass_fields
from datetime import date

from supabase import Client

from app.models.customer import CustomerRecord

CUSTOMER_COLUMNS = (
    "id_cliente,tipo_documento,numero_documento,nombre,apellido,telefono,"
    "email,fecha_nacimiento,tipo_cliente,numero_licencia,vencimiento_licencia,"
    "estado,limite_credito,plazo_credito"
)


class CustomerRepository:
    def __init__(self, client: Client) -> None:
        self.client = client

    # ------------------------------------------------------------------
    # Lecturas
    # ------------------------------------------------------------------

    def list(self, search: str, estado: str | None, offset: int, limit: int) -> list[CustomerRecord]:
        query = self.client.table("cliente").select(CUSTOMER_COLUMNS)
        for term in search.split():
            pattern = "%" + term.replace("_", r"\_") + "%"
            query = query.or_(
                f'nombre.ilike."{pattern}",'
                f'apellido.ilike."{pattern}",'
                f'email.ilike."{pattern}",'
                f'numero_documento.ilike."{pattern}"'
            )
        if estado:
            query = query.eq("estado", estado)
        rows = query.order("apellido").order("nombre").order("id_cliente").range(
            offset, offset + limit - 1
        ).execute().data
        return [self._map(row) for row in rows]

    def get(self, customer_id: int) -> CustomerRecord | None:
        rows = (
            self.client.table("cliente")
            .select(CUSTOMER_COLUMNS)
            .eq("id_cliente", customer_id)
            .limit(1)
            .execute()
            .data
        )
        return self._map(rows[0]) if rows else None

    def get_by_auth(self, auth_user_id: str) -> CustomerRecord | None:
        rows = (
            self.client.table("cliente")
            .select(CUSTOMER_COLUMNS)
            .eq("auth_user_id", auth_user_id)
            .limit(1)
            .execute()
            .data
        )
        return self._map(rows[0]) if rows else None

    # ------------------------------------------------------------------
    # Escritura (via RPC — solo service_role puede ejecutar la función)
    # ------------------------------------------------------------------

    def write(self, action: str, actor_id: int, customer_id: int, values: dict) -> dict:
        return self.client.rpc("autoruta_write_customer", {
            "p_action":   action,
            "p_actor":    actor_id,
            "p_customer": customer_id,
            "p_values":   values,
        }).execute().data

    # ------------------------------------------------------------------
    # Autoedición del cliente (escribe directo — campos permitidos limitados)
    # ------------------------------------------------------------------

    def self_update(self, customer_id: int, values: dict) -> None:
        self.client.table("cliente").update(values).eq("id_cliente", customer_id).execute()

    # ------------------------------------------------------------------
    # Historial — consultas encadenadas por relaciones existentes
    # ------------------------------------------------------------------

    def history_reservations(self, customer_id: int, limit: int) -> list[dict]:
        try:
            rows = (
                self.client.table("reserva")
                .select(
                    "id_reserva,fecha_reserva,fecha_inicio,fecha_fin,"
                    "canal,estado,precio_aplicado,descuento,costo_total,"
                    "id_temporada,"
                    "vehiculo!reserva_id_vehiculo_fkey("
                    "  placa,modelo!vehiculo_id_modelo_fkey(marca,nombre_modelo)"
                    ")"
                )
                .eq("id_cliente", customer_id)
                .order("fecha_reserva", desc=True)
                .limit(limit)
                .execute()
                .data
            )
        except Exception:
            rows = []
        return rows

    def history_rentals(self, customer_id: int, limit: int) -> list[dict]:
        try:
            rows = (
                self.client.table("alquiler")
                .select(
                    "id_alquiler,fecha_alquiler,kilometraje_entrega,combustible_entrega,"
                    "reserva!inner(id_cliente,fecha_inicio,fecha_fin,estado,"
                    "  vehiculo!reserva_id_vehiculo_fkey("
                    "    placa,modelo!vehiculo_id_modelo_fkey(marca,nombre_modelo)"
                    "  )"
                    "),"
                    "devoluciones:devolucion(id_devolucion,fecha_devolucion,"
                    "  kilometraje_devolucion,combustible_devolucion,cargos_adicionales,garantia_devuelta)"
                )
                .eq("reserva.id_cliente", customer_id)
                .order("fecha_alquiler", desc=True)
                .limit(limit)
                .execute()
                .data
            )
        except Exception:
            rows = []
        return rows

    def history_payments(self, customer_id: int, limit: int) -> list[dict]:
        try:
            rows = (
                self.client.table("pago")
                .select(
                    "id_pago,concepto,monto,metodo_pago,fecha_pago,tipo_pago,id_factura,"
                    "reserva!inner(id_cliente)"
                )
                .eq("reserva.id_cliente", customer_id)
                .order("fecha_pago", desc=True)
                .limit(limit)
                .execute()
                .data
            )
        except Exception:
            rows = []
        return rows

    def history_invoices(self, customer_id: int, limit: int) -> list[dict]:
        try:
            rows = (
                self.client.table("factura")
                .select(
                    "id_factura,numero_factura,nit,fecha_emision,total,"
                    "pagos:pago!pago_id_factura_fkey("
                    "  id_pago,concepto,monto,tipo_pago,"
                    "  reserva!inner(id_cliente)"
                    ")"
                )
                .eq("pagos.reserva.id_cliente", customer_id)
                .order("fecha_emision", desc=True)
                .limit(limit)
                .execute()
                .data
            )
        except Exception:
            rows = []
        return rows

    def history_incidents(self, customer_id: int, limit: int) -> list[dict]:
        try:
            rows = (
                self.client.table("incidente")
                .select(
                    "id_incidente,tipo,fecha_hora,ubicacion,descripcion,monto,"
                    "alquiler!inner("
                    "  reserva!inner(id_cliente)"
                    ")"
                )
                .eq("alquiler.reserva.id_cliente", customer_id)
                .order("fecha_hora", desc=True)
                .limit(limit)
                .execute()
                .data
            )
        except Exception:
            rows = []
        return rows

    # ------------------------------------------------------------------
    # Garantías — preparado para integración futura
    # ------------------------------------------------------------------

    def history_guarantees(self, customer_id: int, limit: int) -> list[dict]:
        # TODO: integrar cuando el módulo de pagos/garantías esté disponible.
        # Las garantías se calculan desde devolucion.cargos_adicionales y
        # pago donde tipo_pago = 'garantia'. Implementar aquí sin crear tablas nuevas.
        return []

    # ------------------------------------------------------------------
    # Elegibilidad (uso interno del módulo de reservas)
    # ------------------------------------------------------------------

    def get_category_min_experience(self, category_id: int) -> int | None:
        rows = (
            self.client.table("categoria")
            .select("experiencia_minima_anos")
            .eq("id_categoria", category_id)
            .limit(1)
            .execute()
            .data
        )
        return rows[0]["experiencia_minima_anos"] if rows else None

    # ------------------------------------------------------------------
    # Helpers
    # ------------------------------------------------------------------

    @staticmethod
    def _map(row: dict) -> CustomerRecord:
        return CustomerRecord(
            id_cliente=row["id_cliente"],
            tipo_documento=row["tipo_documento"],
            numero_documento=row["numero_documento"],
            nombre=row["nombre"],
            apellido=row["apellido"],
            telefono=row["telefono"],
            email=row["email"],
            fecha_nacimiento=row["fecha_nacimiento"],
            tipo_cliente=row["tipo_cliente"],
            numero_licencia=row.get("numero_licencia"),
            vencimiento_licencia=row.get("vencimiento_licencia"),
            estado=row["estado"],
            limite_credito=row.get("limite_credito"),
            plazo_credito=row.get("plazo_credito"),
        )
