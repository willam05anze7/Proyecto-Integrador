from dataclasses import dataclass

OPERATING_STATES = ("disponible", "alquilado", "en limpieza", "en taller", "en traslado")


@dataclass(frozen=True)
class VehicleRecord:
    id_vehiculo: int
    placa: str
    anio: int
    color: str | None
    kilometraje_actual: int
    monto_garantia: float
    tarifa_dia: float
    tarifa_semana: float
    tarifa_mes: float
    sector_estacionamiento: str | None
    estado: str
    id_modelo: int
    id_sucursal: int
    id_categoria: int
    imagen_url: str | None
    tipo_combustible: str
    transmision: str
    marca: str
    modelo: str
    categoria: str
    sucursal: str
