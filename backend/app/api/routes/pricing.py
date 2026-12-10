from typing import Annotated
from uuid import UUID

from fastapi import APIRouter, Depends, Query, Response

from app.api.dependencies import require_permission
from app.api.pricing_dependencies import (
    Identifier,
    Service,
    UuidIdentifier,
    pricing_errors,
    require_pricing_writes,
)
from app.models.user import UserProfile
from app.schemas.pricing import (
    CategoryRateInput,
    DiscountDecision,
    DiscountRequestInput,
    DiscountRequestResponse,
    DiscountRuleInput,
    ExtraInput,
    ExtraResponse,
    MileagePlanInput,
    MileagePlanResponse,
    QuoteInput,
    QuoteResponse,
    SeasonInput,
    SeasonResponse,
    StaffQuoteInput,
    DiscountRuleResponse,
    CategoryRateResponse,
)
from app.services.authorization import profile_role

router = APIRouter(prefix="/pricing", tags=["Tarifas y cotizaciones"])
read = require_permission("pricing", "read")
edit = require_permission("pricing", "edit")
discount = require_permission("pricing", "discount")
request_discount = require_permission("pricing", "request_discount")
approve_discount = require_permission("pricing", "approve_discount")
Read = Annotated[UserProfile, Depends(read)]
Edit = Annotated[UserProfile, Depends(edit)]
Discount = Annotated[UserProfile, Depends(discount)]
DiscountRequester = Annotated[UserProfile, Depends(request_discount)]
DiscountApprover = Annotated[UserProfile, Depends(approve_discount)]
writes = [Depends(edit), Depends(require_pricing_writes)]
request_writes = [Depends(request_discount), Depends(require_pricing_writes)]
approval_writes = [Depends(approve_discount), Depends(require_pricing_writes)]


@router.get("/options")
def catalog_options(service: Service):
    with pricing_errors():
        return service.catalog_options()


@router.get("/rates/categories", response_model=list[CategoryRateResponse])
def list_category_rates(_: Read, service: Service):
    with pricing_errors():
        return service.list_rates()


@router.put("/rates/categories/{category_id}", dependencies=writes)
def save_category_rate(category_id: Identifier, values: CategoryRateInput, actor: Edit, service: Service):
    with pricing_errors():
        return service.write("upsert", actor.id_perfil, "rates", category_id, values.model_dump(mode="json"))


@router.delete("/rates/categories/{category_id}", status_code=204, dependencies=writes)
def delete_category_rate(category_id: Identifier, actor: Edit, service: Service):
    with pricing_errors():
        service.write("delete", actor.id_perfil, "rates", category_id, {})
    return Response(status_code=204)


@router.get("/seasons", response_model=list[SeasonResponse])
def list_seasons(_: Read, service: Service):
    with pricing_errors():
        return service.list_seasons()


@router.post("/seasons", response_model=SeasonResponse, status_code=201, dependencies=writes)
def create_season(values: SeasonInput, actor: Edit, service: Service):
    with pricing_errors():
        return service.write("create", actor.id_perfil, "seasons", None, values.model_dump(mode="json"))


@router.patch("/seasons/{season_id}", response_model=SeasonResponse, dependencies=writes)
def update_season(season_id: Identifier, values: SeasonInput, actor: Edit, service: Service):
    with pricing_errors():
        return service.write("update", actor.id_perfil, "seasons", season_id, values.model_dump(mode="json"))


@router.delete("/seasons/{season_id}", status_code=204, dependencies=writes)
def delete_season(season_id: Identifier, actor: Edit, service: Service):
    with pricing_errors():
        service.write("delete", actor.id_perfil, "seasons", season_id, {})
    return Response(status_code=204)


@router.get("/extras", response_model=list[ExtraResponse])
def list_extras(_: Read, service: Service):
    with pricing_errors():
        return service.list_extras()


@router.post("/extras", response_model=ExtraResponse, status_code=201, dependencies=writes)
def create_extra(values: ExtraInput, actor: Edit, service: Service):
    with pricing_errors():
        return service.write("create", actor.id_perfil, "extras", None, values.model_dump(mode="json"))


@router.patch("/extras/{extra_id}", response_model=ExtraResponse, dependencies=writes)
def update_extra(extra_id: Identifier, values: ExtraInput, actor: Edit, service: Service):
    with pricing_errors():
        return service.write("update", actor.id_perfil, "extras", extra_id, values.model_dump(mode="json"))


@router.delete("/extras/{extra_id}", status_code=204, dependencies=writes)
def delete_extra(extra_id: Identifier, actor: Edit, service: Service):
    with pricing_errors():
        service.write("delete", actor.id_perfil, "extras", extra_id, {})
    return Response(status_code=204)


@router.get("/mileage-plans", response_model=list[MileagePlanResponse])
def list_mileage_plans(_: Read, service: Service):
    with pricing_errors():
        return service.list_mileage_plans()


@router.post("/mileage-plans", response_model=MileagePlanResponse, status_code=201, dependencies=writes)
def create_mileage_plan(values: MileagePlanInput, actor: Edit, service: Service):
    with pricing_errors():
        return service.write("create", actor.id_perfil, "mileage", None, values.model_dump(mode="json"))


@router.patch("/mileage-plans/{plan_id}", response_model=MileagePlanResponse, dependencies=writes)
def update_mileage_plan(plan_id: UuidIdentifier, values: MileagePlanInput, actor: Edit, service: Service):
    with pricing_errors():
        return service.write("update", actor.id_perfil, "mileage", plan_id, values.model_dump(mode="json"))


@router.delete("/mileage-plans/{plan_id}", status_code=204, dependencies=writes)
def delete_mileage_plan(plan_id: UuidIdentifier, actor: Edit, service: Service):
    with pricing_errors():
        service.write("delete", actor.id_perfil, "mileage", plan_id, {})
    return Response(status_code=204)


@router.get("/discounts", response_model=list[DiscountRuleResponse])
def list_discount_rules(_: Read, service: Service):
    with pricing_errors():
        return service.list_discount_rules()


@router.post("/discounts", response_model=DiscountRuleResponse, status_code=201, dependencies=writes)
def create_discount_rule(values: DiscountRuleInput, actor: Edit, service: Service):
    with pricing_errors():
        return service.write("create", actor.id_perfil, "discounts", None, values.model_dump(mode="json"))


@router.patch("/discounts/{discount_id}", response_model=DiscountRuleResponse, dependencies=writes)
def update_discount_rule(discount_id: UuidIdentifier, values: DiscountRuleInput, actor: Edit, service: Service):
    with pricing_errors():
        return service.write("update", actor.id_perfil, "discounts", discount_id, values.model_dump(mode="json"))


@router.delete("/discounts/{discount_id}", status_code=204, dependencies=writes)
def delete_discount_rule(discount_id: UuidIdentifier, actor: Edit, service: Service):
    with pricing_errors():
        service.write("delete", actor.id_perfil, "discounts", discount_id, {})
    return Response(status_code=204)


@router.post("/quote", response_model=QuoteResponse)
def public_quote(values: QuoteInput, service: Service):
    with pricing_errors():
        return service.quote(values).as_response()


@router.post("/quote/staff", response_model=QuoteResponse)
def staff_quote(values: StaffQuoteInput, actor: Discount, service: Service):
    with pricing_errors():
        return service.quote(
            values,
            actor_id=actor.id_perfil,
            actor_role=profile_role(actor),
            discount_percent=values.descuento_porcentaje,
            discount_rule_id=values.id_regla_descuento,
            discount_request_id=values.id_solicitud_descuento,
        ).as_response()


@router.post("/discount-requests", response_model=DiscountRequestResponse, status_code=201, dependencies=request_writes)
def submit_discount_request(values: DiscountRequestInput, actor: DiscountRequester, service: Service):
    quote_values = QuoteInput.model_validate(values.model_dump(exclude={"porcentaje", "motivo"}))
    with pricing_errors():
        return service.request_discount(
            actor.id_perfil, profile_role(actor) or "", quote_values, values.porcentaje, values.motivo,
        )


@router.get("/discount-requests", response_model=list[DiscountRequestResponse])
def list_discount_requests(
    actor: Read,
    service: Service,
    pending_only: bool = Query(True),
):
    with pricing_errors():
        return service.list_discount_requests(actor.id_perfil, profile_role(actor) or "", pending_only)


@router.patch("/discount-requests/{request_id}", response_model=DiscountRequestResponse, dependencies=approval_writes)
def decide_discount_request(
    request_id: UUID,
    values: DiscountDecision,
    actor: DiscountApprover,
    service: Service,
):
    with pricing_errors():
        return service.decide_discount(actor.id_perfil, request_id, values.aprobada)
