from datetime import datetime, timedelta, timezone
from urllib.parse import urlsplit

from app.models.vehicle import VehicleRecord
from app.repositories.vehicle_repository import VehicleRepository

LOCAL = timezone(timedelta(hours=-4))


class VehicleNotFoundError(Exception):
    pass


class InvalidVehicleChange(Exception):
    pass


class VehicleService:
    def __init__(self, vehicles: VehicleRepository) -> None:
        self.vehicles = vehicles

    def options(self) -> dict:
        return self.vehicles.options()

    def catalog_options(self) -> dict:
        return self.vehicles.catalog_options()

    def resources(self, kind: str, filters: dict, offset: int, limit: int) -> list[dict]:
        return self.vehicles.resources(kind, filters, offset, limit)

    def write(
        self, action: str, actor_id: int, vehicle_id: int | None = None,
        item: int | None = None, values: dict | None = None,
    ):
        return self.vehicles.write(action, actor_id, vehicle_id, item, values)

    def list_vehicles(self, filters: dict, offset: int, limit: int, public: bool = False):
        return self.vehicles.list_vehicles(filters, offset, limit, public)

    def get(self, identifier: int | str, public: bool = False):
        result = self.vehicles.get(identifier, public)
        if result is None:
            raise VehicleNotFoundError()
        return result

    def save_vehicle(self, actor: int, values: dict, vehicle: int | None = None) -> VehicleRecord:
        action = "create_vehicle" if vehicle is None else "edit_vehicle"
        surcharges = values.pop("recargos", None)
        if surcharges is None:
            record_id = self.vehicles.write(action, actor, vehicle, values=values)
        else:
            record_id = self.vehicles.save_with_surcharges(action, actor, vehicle, values, surcharges)
        return self.get(record_id)

    def surcharges(self, actor: int, vehicle: int) -> dict | None:
        return self.vehicles.surcharges(actor, vehicle)

    def update_by_plate(self, actor: int, plate: str, values: dict) -> VehicleRecord:
        vehicle = self.get(plate)
        for field in ("placa", "id_sucursal", "estado", "imagen_url"):
            if field in values and values.pop(field) != getattr(vehicle, field):
                raise InvalidVehicleChange()
        if not values:
            return vehicle
        return self.save_vehicle(actor, values, vehicle.id_vehiculo)

    def related(self, kind: str, vehicle: int, offset: int, limit: int):
        self.get(vehicle)
        return self.vehicles.resources(kind, {"id_vehiculo": vehicle}, offset, limit)

    def history(self, vehicle: int, limit: int, documents_enabled: bool = False):
        record = self.get(vehicle)
        def read(kind, key="id_vehiculo"):
            return self.vehicles.resources(kind, {key: vehicle}, 0, limit)
        rentals = [{k: v for k, v in row.items() if k != "reserva"} for row in read("rentals", "reserva.id_vehiculo")]
        return {
            "vehiculo": record,
            "mantenimientos": read("maintenance"), "incidentes": read("incidents"),
            "traslados": read("transfers"), "seguros": [self.insurance(row) for row in read("insurance")],
            "documentos": read("documents") if documents_enabled else [],
            "documentacion_habilitada": documents_enabled,
            "alquileres": rentals, "limite_por_categoria": limit,
        }

    def store_image(self, actor: int, identifier: int | str, content: bytes, extension: str, content_type: str, bucket: str) -> str:
        return self.vehicles.store_image(actor, self.get(identifier), content, extension, content_type, bucket)

    @staticmethod
    def insurance(row):
        return {**row, "vencido": str(row["fecha_vencimiento"]) < datetime.now(LOCAL).date().isoformat()}

    @staticmethod
    def public_view(row: dict, supabase_url: str, bucket: str) -> dict:
        try:
            image = urlsplit(row.get("imagen_url") or "")
        except ValueError:
            return {**row, "imagen_url": None}
        base = urlsplit(supabase_url)
        prefix = f"/storage/v1/object/public/{bucket}/"
        trusted = (
            image.scheme == base.scheme and image.netloc == base.netloc
            and image.path.startswith(prefix) and not image.query and not image.fragment
            and ".." not in image.path and "%" not in image.path
        )
        return {**row, "imagen_url": image.geturl() if trusted else None}
