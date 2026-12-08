from datetime import datetime
from typing import Annotated

from fastapi import APIRouter, Query

from app.api.fleet_dependencies import Manager, Paging, Reader, Service, TRANSFERS, TransferManager, WRITES, fleet_errors
from app.api.routes.vehicles import VehicleId
from app.schemas.vehicle import ModelInput, ModelResponse, TransferCompletion, TransferInput, TransferResponse
from app.services.vehicle_service import LOCAL, VehicleNotFoundError

router = APIRouter(tags=["Operaciones de flota"])


@router.get("/models", response_model=list[ModelResponse])
def models(_: Reader, service: Service, page: Paging, q: str | None = Query(None, pattern=r"^[\w -]{1,100}$")):
    with fleet_errors():
        return service.resources("models", {"q": q.strip()} if q else {}, page.offset, page.limit)


@router.post("/models", response_model=ModelResponse, status_code=201, dependencies=WRITES)
def add_model(data: ModelInput, actor: Manager, service: Service):
    with fleet_errors():
        return service.write("add_model", actor.id_perfil, values=data.model_dump())


@router.patch("/models/{item}", response_model=ModelResponse, dependencies=WRITES)
def edit_model(item: VehicleId, data: ModelInput, actor: Manager, service: Service):
    with fleet_errors():
        return service.write("edit_model", actor.id_perfil, item=item, values=data.model_dump())


@router.get("/transfers", response_model=list[TransferResponse])
def transfers(_: TransferManager, service: Service, page: Paging, active: bool = False):
    with fleet_errors():
        return service.resources("transfers", {"estado": "en_traslado"} if active else {}, page.offset, page.limit)


@router.get("/transfers/{item}", response_model=TransferResponse)
def transfer(item: VehicleId, _: TransferManager, service: Service):
    with fleet_errors():
        rows = service.resources("transfers", {"id_traslado": item}, 0, 1)
        if not rows:
            raise VehicleNotFoundError()
        return rows[0]


@router.post("/transfers", response_model=TransferResponse, status_code=201, dependencies=TRANSFERS)
def start_transfer(data: TransferInput, actor: TransferManager, service: Service):
    values = data.model_dump(exclude={"id_vehiculo"})
    values["fecha_salida"] = data.fecha_salida.astimezone(LOCAL).replace(tzinfo=None).isoformat()
    with fleet_errors():
        return service.write("start_transfer", actor.id_perfil, data.id_vehiculo, values=values)


@router.post("/transfers/{item}/complete", response_model=TransferResponse, dependencies=TRANSFERS)
def complete_transfer(item: VehicleId, actor: TransferManager, service: Service, data: TransferCompletion | None = None):
    arrival = (data.fecha_llegada if data else None) or datetime.now(LOCAL)
    with fleet_errors():
        return service.write("complete_transfer", actor.id_perfil, item=item,
            values={"fecha_llegada": arrival.astimezone(LOCAL).replace(tzinfo=None).isoformat()})
