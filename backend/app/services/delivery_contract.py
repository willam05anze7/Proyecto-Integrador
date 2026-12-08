from dataclasses import asdict
from datetime import timezone
from hashlib import sha256
import json
from uuid import uuid4

from pydantic import BaseModel

from app.models.delivery import CustomerEligibility, RentalTerms, ReservationForHandover
from app.schemas.delivery import ContractDocument, ContractExtra, DeliveryPreparation


def delivery_digest(value: BaseModel) -> str:
    payload = json.dumps(value.model_dump(mode="json"), sort_keys=True, separators=(",", ":"), ensure_ascii=False)
    return sha256(payload.encode("utf-8")).hexdigest()


class ContractService:
    def document(
        self, reservation: ReservationForHandover, customer: CustomerEligibility, terms: RentalTerms,
    ) -> ContractDocument:
        return ContractDocument(
            reservation_id=reservation.id, revision=reservation.revision, customer_id=customer.customer_id,
            driver_ids=tuple(sorted(driver.id for driver in customer.drivers)), vehicle_id=reservation.vehicle_id,
            pickup_branch_id=reservation.pickup_branch_id, return_branch_id=reservation.return_branch_id,
            starts_at=reservation.starts_at.astimezone(timezone.utc), ends_at=reservation.ends_at.astimezone(timezone.utc),
            terms_version=terms.version, template_version=terms.template_version, currency=terms.currency,
            confirmed_price=terms.confirmed_price, deposit_required=terms.deposit_required,
            mileage_plan=terms.mileage_plan, daily_km=terms.daily_km,
            extras=tuple(ContractExtra(**asdict(extra)) for extra in sorted(terms.extras, key=lambda extra: extra.code)),
            terms_text=terms.terms_text, return_policy_reference=terms.return_policy_reference,
        )

    def prepare(self, document: ContractDocument) -> DeliveryPreparation:
        return DeliveryPreparation(id=uuid4(), contract=document, contract_sha256=delivery_digest(document))
