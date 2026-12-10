import re
from datetime import date
from typing import Annotated

from fastapi import APIRouter, Depends, File, HTTPException, Path, Query, UploadFile
from starlette.concurrency import run_in_threadpool

from app.api.fleet_dependencies import (
    DOCUMENTS, DOCUMENT_WRITES, DocumentManager, Filters, HistoryReader,
    IMAGE_WRITES, InternalFilters, Manager, Paging, Reader, Service, WRITES, fleet_errors,
)
from app.core.config import get_settings
from app.core.image_upload import MAX_IMAGE_BYTES, ImageDecoderUnavailable, image_extension
from app.schemas.vehicle import (
    AccessoryInput, AccessoryResponse, CatalogVehicleResponse, InsuranceInput, InsuranceResponse,
    ExpiryResponse, LegacyVehicleInput, TrackerInput, TrackerResponse, VehicleDocumentInput,
    VehicleDocumentResponse, VehicleHistory, VehicleImageResponse,
    VehicleInput, VehiclePatch, VehicleResponse, VehicleSurchargesResponse,
)
from app.services.authorization import profile_role

router = APIRouter(prefix="/vehicles", tags=["Vehículos"])
catalog = APIRouter(prefix="/catalog", tags=["Catálogo"])
VehicleId = Annotated[int, Path(gt=0, le=2147483647)]


def filters_for(query):
    if query.min_price is not None and query.max_price is not None and query.min_price > query.max_price:
        raise HTTPException(422, "El precio mínimo supera el precio máximo.")
    return query.model_dump(exclude={"offset", "limit"}, exclude_none=True)


@router.get("", response_model=list[VehicleResponse | CatalogVehicleResponse])
def list_vehicles(actor: Reader, service: Service, query: Annotated[InternalFilters, Query()]):
    public = profile_role(actor) != "owner"
    with fleet_errors():
        rows = service.list_vehicles(filters_for(query), query.offset, query.limit, public)
        return [public_view(service, row) for row in rows] if public else rows


@router.get("/options")
def options(_: Reader, service: Service):
    with fleet_errors():
        return service.options()


@router.get("/{vehicle_id}", response_model=VehicleResponse | CatalogVehicleResponse)
def get_vehicle(vehicle_id: VehicleId, actor: Reader, service: Service):
    public = profile_role(actor) != "owner"
    with fleet_errors():
        vehicle = service.get(vehicle_id, public)
        return public_view(service, vehicle) if public else vehicle


@router.post("", response_model=VehicleResponse, status_code=201, dependencies=WRITES)
def create_vehicle(data: VehicleInput, actor: Manager, service: Service):
    with fleet_errors():
        return service.save_vehicle(actor.id_perfil, data.model_dump(mode="json", exclude_unset=True))


@router.patch("/{vehicle_id}", response_model=VehicleResponse, dependencies=WRITES)
def patch_vehicle(vehicle_id: VehicleId, data: VehiclePatch, actor: Manager, service: Service):
    with fleet_errors():
        return service.save_vehicle(actor.id_perfil, data.model_dump(mode="json", exclude_unset=True), vehicle_id)


@router.get("/{vehicle_id}/surcharges", response_model=VehicleSurchargesResponse | None)
def surcharges(vehicle_id: VehicleId, actor: Manager, service: Service):
    with fleet_errors():
        return service.surcharges(actor.id_perfil, vehicle_id)


@router.put("/{plate}", response_model=VehicleResponse, dependencies=WRITES)
def update_by_plate(plate: str, data: LegacyVehicleInput, actor: Manager, service: Service):
    with fleet_errors():
        return service.update_by_plate(actor.id_perfil, plate.strip().upper(), data.model_dump(mode="json", exclude_unset=True))


@router.get("/{vehicle_id}/history", response_model=VehicleHistory)
def history(vehicle_id: VehicleId, _: HistoryReader, service: Service, page: Paging):
    with fleet_errors():
        return service.history(vehicle_id, page.limit, get_settings().fleet_documents_enabled)


@router.get("/{vehicle_id}/accessories", response_model=list[AccessoryResponse])
def accessories(vehicle_id: VehicleId, _: Manager, service: Service, page: Paging):
    with fleet_errors():
        return service.related("accessories", vehicle_id, page.offset, page.limit)


@router.post("/{vehicle_id}/accessories", response_model=AccessoryResponse, status_code=201, dependencies=WRITES)
def add_accessory(vehicle_id: VehicleId, data: AccessoryInput, actor: Manager, service: Service):
    with fleet_errors():
        return service.write("add_accessory", actor.id_perfil, vehicle_id, values=data.model_dump())


@router.patch("/{vehicle_id}/accessories/{item}", response_model=AccessoryResponse, dependencies=WRITES)
def edit_accessory(vehicle_id: VehicleId, item: VehicleId, data: AccessoryInput, actor: Manager, service: Service):
    with fleet_errors():
        return service.write("edit_accessory", actor.id_perfil, vehicle_id, item, data.model_dump())


@router.delete("/{vehicle_id}/accessories/{item}", status_code=204, dependencies=WRITES)
def remove_accessory(vehicle_id: VehicleId, item: VehicleId, actor: Manager, service: Service) -> None:
    with fleet_errors():
        service.write("remove_accessory", actor.id_perfil, vehicle_id, item)


@router.get("/{vehicle_id}/insurance", response_model=list[InsuranceResponse])
def insurance(vehicle_id: VehicleId, _: Manager, service: Service, page: Paging):
    with fleet_errors():
        return [service.insurance(row) for row in service.related("insurance", vehicle_id, page.offset, page.limit)]


@router.post("/{vehicle_id}/insurance", response_model=InsuranceResponse, status_code=201, dependencies=WRITES)
def add_insurance(vehicle_id: VehicleId, data: InsuranceInput, actor: Manager, service: Service):
    with fleet_errors():
        return service.insurance(service.write("add_insurance", actor.id_perfil, vehicle_id, values=data.model_dump(mode="json")))


@router.patch("/{vehicle_id}/insurance/{item}", response_model=InsuranceResponse, dependencies=WRITES)
def edit_insurance(vehicle_id: VehicleId, item: VehicleId, data: InsuranceInput, actor: Manager, service: Service):
    with fleet_errors():
        return service.insurance(service.write("edit_insurance", actor.id_perfil, vehicle_id, item, data.model_dump(mode="json")))


@router.get("/{vehicle_id}/documents", response_model=list[VehicleDocumentResponse], dependencies=DOCUMENTS)
def documents(vehicle_id: VehicleId, _: DocumentManager, service: Service, page: Paging):
    with fleet_errors():
        return service.related("documents", vehicle_id, page.offset, page.limit)


@router.post("/{vehicle_id}/documents", response_model=VehicleDocumentResponse, status_code=201, dependencies=DOCUMENT_WRITES)
def register_document(vehicle_id: VehicleId, data: VehicleDocumentInput, actor: DocumentManager, service: Service):
    with fleet_errors():
        return service.write("add_document", actor.id_perfil, vehicle_id, values=data.model_dump(mode="json"))


@router.get("/{vehicle_id}/tracker", response_model=TrackerResponse | None, dependencies=DOCUMENTS)
def tracker(vehicle_id: VehicleId, _: DocumentManager, service: Service):
    with fleet_errors():
        rows = service.related("tracker", vehicle_id, 0, 1)
        return rows[0] if rows else None


@router.put("/{vehicle_id}/tracker", response_model=TrackerResponse, dependencies=DOCUMENT_WRITES)
def set_tracker(vehicle_id: VehicleId, data: TrackerInput, actor: DocumentManager, service: Service):
    with fleet_errors():
        return service.write("set_tracker", actor.id_perfil, vehicle_id, values=data.model_dump())


@router.get("/{vehicle_id}/expirations", response_model=ExpiryResponse)
def expirations(vehicle_id: VehicleId, hasta: date, _: DocumentManager, service: Service, page: Paging):
    available = get_settings().fleet_documents_enabled
    with fleet_errors():
        service.get(vehicle_id)
        filters = {"id_vehiculo": vehicle_id, "until_expiry": hasta.isoformat()}
        return {
            "seguros": [service.insurance(row) for row in service.resources("insurance", filters, page.offset, page.limit)],
            "documentos": service.resources("documents", filters, page.offset, page.limit) if available else [],
            "documentacion_habilitada": available,
        }


@router.post("/{identifier}/image", response_model=VehicleImageResponse, dependencies=IMAGE_WRITES)
async def upload_image(identifier: str, actor: Manager, service: Service, file: UploadFile = File(...)):
    if not re.fullmatch(r"[A-Za-z0-9-]{1,20}", identifier):
        raise HTTPException(422, "Identificador de vehículo inválido.")
    # The original path accepted a plate. Explicit ID paths use the /id segment below.
    return await store_upload(identifier.upper(), actor.id_perfil, service, file)


@router.post("/id/{vehicle_id}/image", response_model=VehicleImageResponse, dependencies=IMAGE_WRITES)
async def upload_image_by_id(vehicle_id: VehicleId, actor: Manager, service: Service, file: UploadFile = File(...)):
    return await store_upload(vehicle_id, actor.id_perfil, service, file)


async def store_upload(identifier: str | int, actor_id: int, service: Service, file: UploadFile):
    content = await file.read(MAX_IMAGE_BYTES + 1)
    if len(content) > MAX_IMAGE_BYTES:
        raise HTTPException(413, "La imagen no puede superar los 5 MB.")
    mime = file.content_type or ""
    try:
        extension = await run_in_threadpool(image_extension, mime, content)
    except ImageDecoderUnavailable as error:
        raise HTTPException(503, "La validación de imágenes no está disponible.") from error
    if not extension:
        raise HTTPException(415, "La imagen debe ser un JPG, PNG o WebP válido.")
    with fleet_errors():
        url = await run_in_threadpool(service.store_image, actor_id, identifier, content,
                                      extension, mime, get_settings().vehicle_images_bucket)
    return {"imagen_url": url}


def public_view(service: Service, row):
    settings = get_settings()
    return service.public_view(row, settings.supabase_url, settings.vehicle_images_bucket)


@catalog.get("/options")
def catalog_options(service: Service):
    with fleet_errors():
        return service.catalog_options()


@catalog.get("/vehicles", response_model=list[CatalogVehicleResponse])
def catalog_vehicles(service: Service, query: Annotated[Filters, Query()]):
    with fleet_errors():
        rows = service.list_vehicles(filters_for(query), query.offset, query.limit, public=True)
        return [public_view(service, row) for row in rows]


@catalog.get("/vehicles/by-plate/{plate}", response_model=CatalogVehicleResponse)
def catalog_by_plate(plate: Annotated[str, Path(pattern=r"^[A-Za-z0-9-]{1,20}$")], service: Service):
    with fleet_errors():
        return public_view(service, service.get(plate.upper(), public=True))


@catalog.get("/vehicles/{vehicle_id}", response_model=CatalogVehicleResponse)
def catalog_vehicle(vehicle_id: VehicleId, service: Service):
    with fleet_errors():
        return public_view(service, service.get(vehicle_id, public=True))
