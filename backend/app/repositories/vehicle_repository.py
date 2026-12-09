from dataclasses import fields
from uuid import uuid4
import logging

import httpx
from postgrest.exceptions import APIError
from storage3.exceptions import StorageException
from supabase import Client

from app.models.vehicle import VehicleRecord

logger = logging.getLogger(__name__)

BASE_COLUMNS = (
    "id_vehiculo,placa,anio,color,tarifa_dia,tarifa_semana,tarifa_mes,"
    "id_modelo,id_sucursal,id_categoria,imagen_url,tipo_combustible,transmision,"
    "modelo!vehiculo_id_modelo_fkey(nombre_modelo,marca),"
    "categoria!vehiculo_id_categoria_fkey(nombre),"
    "sucursal!vehiculo_id_sucursal_fkey(nombre)"
)
PUBLIC_COLUMNS = BASE_COLUMNS.replace(
    "categoria!vehiculo_id_categoria_fkey(nombre)",
    "categoria!vehiculo_id_categoria_fkey(nombre,autoruta_tarifa_categoria!"
    "autoruta_tarifa_categoria_id_categoria_fkey(tarifa_dia,tarifa_semana,tarifa_mes))",
)
VEHICLE_COLUMNS = BASE_COLUMNS + ",kilometraje_actual,monto_garantia,sector_estacionamiento,estado"


def missing_category_rates(error: APIError) -> bool:
    return error.code == "PGRST200" and "autoruta_tarifa_categoria" in error.message
RESOURCE_COLUMNS = {
    "models": ("modelo", "id_modelo,marca,nombre_modelo", "id_modelo"),
    "accessories": ("vehiculo_accesorio", "id_accesorio,id_vehiculo,nombre_accesorio", "id_accesorio"),
    "insurance": ("seguro", "id_seguro,id_vehiculo,tipo_seguro,aseguradora,deducible,fecha_vencimiento", "id_seguro"),
    "transfers": ("traslado", "id_traslado,id_vehiculo,id_sucursal_origen,id_sucursal_destino,id_usuario,fecha_salida,fecha_llegada,estado", "id_traslado"),
    "maintenance": ("mantenimiento", "id_mantenimiento,fecha_programada,tipo_mantenimiento,kilometraje_ingreso,costo_total", "id_mantenimiento"),
    "incidents": ("incidente", "id_incidente,tipo,fecha_hora", "id_incidente"),
    "rentals": ("alquiler", "id_alquiler,fecha_alquiler,kilometraje_entrega,devoluciones:devolucion(id_devolucion,fecha_devolucion,kilometraje_devolucion),"
                "reserva!inner(id_vehiculo)", "id_alquiler"),
    "documents": ("autoruta_documento_vehicular", "id_documento,id_vehiculo,tipo,fecha_vencimiento", "id_documento"),
    "tracker": ("autoruta_rastreador_vehiculo", "id_vehiculo,codigo,activo", "id_vehiculo"),
}


class VehicleRepository:
    def __init__(self, client: Client) -> None:
        self.client = client

    def list_vehicles(self, filters: dict, offset: int, limit: int, public: bool = False) -> list:
        price_filters = {key: filters.get(key) for key in ("min_price", "max_price") if filters.get(key) is not None}
        if public and price_filters:
            matches = []
            page_offset = 0
            page_size = 500
            while True:
                page = self._vehicle_page(filters, public, page_offset, page_size, omit_price=True)
                projected = [self._project(row, public) for row in page]
                matches.extend(row for row in projected if self._matches_price(row, price_filters))
                if len(matches) >= offset + limit or len(page) < page_size:
                    return matches[offset:offset + limit]
                page_offset += page_size

        rows = self._vehicle_page(filters, public, offset, limit)
        return [self._project(row, public) for row in rows]

    def _vehicle_page(
        self, filters: dict, public: bool, offset: int, limit: int, omit_price: bool = False,
        legacy_projection: bool = False,
    ) -> list:
        columns = (BASE_COLUMNS if legacy_projection else PUBLIC_COLUMNS) if public else VEHICLE_COLUMNS
        query = self.client.table("vehiculo").select(columns)
        for key, value in filters.items():
            if value is None:
                continue
            if omit_price and key in {"min_price", "max_price"}:
                continue
            if key == "q":
                query = query.ilike("placa", f"%{value}%")
            elif key == "estado" and value in {"en taller", "mantenimiento", "en traslado", "en_traslado"}:
                aliases = ["en taller", "mantenimiento"] if value in {"en taller", "mantenimiento"} else ["en traslado", "en_traslado"]
                query = query.in_("estado", aliases)
            elif key == "max_price":
                query = query.lte("tarifa_dia", value)
            elif key == "min_price":
                query = query.gte("tarifa_dia", value)
            else:
                query = query.eq(key, value)
        try:
            return query.order("id_vehiculo").range(offset, offset + limit - 1).execute().data
        except APIError as error:
            if public and not omit_price and not legacy_projection and missing_category_rates(error):
                return self._vehicle_page(filters, public, offset, limit, legacy_projection=True)
            raise

    @staticmethod
    def _matches_price(row: dict, filters: dict) -> bool:
        rate = row["tarifa_dia"]
        return rate is not None and (
            ("min_price" not in filters or rate >= filters["min_price"])
            and ("max_price" not in filters or rate <= filters["max_price"])
        )

    def get(self, identifier: int | str, public: bool = False):
        column = "id_vehiculo" if isinstance(identifier, int) else "placa"
        try:
            rows = self.client.table("vehiculo").select(
                PUBLIC_COLUMNS if public else VEHICLE_COLUMNS
            ).eq(column, identifier).limit(1).execute().data
        except APIError as error:
            if not public or not missing_category_rates(error):
                raise
            rows = self.client.table("vehiculo").select(BASE_COLUMNS).eq(column, identifier).limit(1).execute().data
        return self._project(rows[0], public) if rows else None

    def resources(self, kind: str, filters: dict, offset: int, limit: int) -> list[dict]:
        table, columns, primary_key = RESOURCE_COLUMNS[kind]
        query = self.client.table(table).select(columns)
        for key, value in filters.items():
            if key == "q" and kind == "models":
                pattern = "%" + value.replace("_", r"\_") + "%"
                query = query.or_(f'marca.ilike."{pattern}",nombre_modelo.ilike."{pattern}"')
            elif key == "until_expiry":
                query = query.lte("fecha_vencimiento", value)
            else:
                query = query.eq(key, value)
        if kind == "documents":
            query = query.order("creado_en", desc=True)
        return query.order(primary_key, desc=kind not in {"models", "accessories"}).range(offset, offset + limit - 1).execute().data

    def write(self, action: str, actor: int, vehicle: int | None = None, item: int | None = None, values: dict | None = None):
        return self.client.rpc("autoruta_fleet_write", {
            "p_action": action, "p_actor": actor, "p_vehicle": vehicle,
            "p_item": item, "p_values": values or {},
        }).execute().data

    def options(self):
        branches = self.client.table("sucursal").select("id_sucursal,nombre").order("nombre").execute().data
        categories = self.client.table("categoria").select("id_categoria,nombre").order("nombre").execute().data
        return {"branches": branches, "categories": categories, "models": self.resources("models", {}, 0, 1000)}

    def catalog_options(self):
        branches = self.client.table("sucursal").select(
            "id_sucursal,nombre,direccion,horario_atencion,horarios:sucursal_horario("
            "id_horario,id_sucursal,dia_semana,hora_apertura,hora_cierre,cerrado)"
        ).order("nombre").execute().data
        categories = self.client.table("categoria").select("id_categoria,nombre").order("nombre").execute().data
        return {"branches": branches, "categories": categories}

    def store_image(self, actor: int, vehicle: VehicleRecord, content: bytes, extension: str, content_type: str, bucket_name: str) -> str:
        object_path = f"{vehicle.id_vehiculo}/{uuid4().hex}.{extension}"
        bucket = self.client.storage.from_(bucket_name)
        bucket.upload(object_path, content, {"content-type": content_type, "upsert": "false"})
        try:
            url = bucket.get_public_url(object_path)
            self.write("image", actor, vehicle.id_vehiculo, values={"imagen_url": url})
        except APIError as error:
            # PostgREST SQL errors imply rollback; gateway errors can have an unknown outcome.
            if error.code and len(error.code) == 5 and not error.code.startswith("PGR"):
                self._remove_uploaded_image(bucket, object_path)
            raise
        except (httpx.HTTPError, StorageException):
            logger.warning("Fleet image association could not be confirmed")
            raise
        return url

    @staticmethod
    def _remove_uploaded_image(bucket, object_path: str) -> None:
        try:
            bucket.remove([object_path])
        except (StorageException, httpx.HTTPError):
            logger.warning("Could not compensate a fleet image upload")

    @staticmethod
    def _project(row: dict, public: bool):
        values = dict(row)
        category = values["categoria"]
        category_rates = category.get("autoruta_tarifa_categoria") or []
        if isinstance(category_rates, dict):
            values.update(category_rates)
        elif category_rates:
            values.update(category_rates[0])
        values["marca"] = values["modelo"]["marca"]
        values["modelo"] = values["modelo"]["nombre_modelo"]
        values["categoria"] = values["categoria"]["nombre"]
        values["sucursal"] = values["sucursal"]["nombre"]
        if public:
            return values
        return VehicleRecord(**{field.name: values[field.name] for field in fields(VehicleRecord)})
