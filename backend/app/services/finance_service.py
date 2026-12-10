from uuid import UUID

from app.models.user import UserProfile
from app.repositories.finance_repository import FinanceStore
from app.schemas.finance import (
    AccreditAdvance, AccreditGuarantee, AccreditationReceipt, GuaranteeAccreditationReceipt, GuaranteeBalance,
    GuaranteeMovement, PaymentReceipt, RegisterGuarantee, RegisterPayment,
)


class FinanceNotFound(Exception):
    pass


class FinanceConflict(Exception):
    pass


class FinanceService:
    def __init__(self, store: FinanceStore) -> None:
        self.store = store

    @staticmethod
    def _scope(actor: UserProfile) -> tuple[int, int]:
        if actor.tipo_perfil != "empleado" or not actor.id_sucursal:
            raise FinanceNotFound()
        return actor.id_perfil, actor.id_sucursal

    def payments(self, actor: UserProfile, reservation: int, offset: int, limit: int) -> list[PaymentReceipt]:
        return self.store.payments(*self._scope(actor), reservation, offset, limit)

    def receipt(self, actor: UserProfile, payment: int) -> PaymentReceipt:
        return self.store.receipt(*self._scope(actor), payment)

    def accredit_advance(self, actor: UserProfile, reservation: int, payment: int, request: AccreditAdvance) -> AccreditationReceipt:
        return self.store.accredit_advance(*self._scope(actor), reservation, payment, request)

    def record_payment(self, actor: UserProfile, reservation: int, request: RegisterPayment) -> PaymentReceipt:
        scope = self._scope(actor)
        if (request.kind == "cargo") != (request.charge_id is not None):
            raise FinanceConflict("referencia_de_cargo_incompatible")
        return self.store.record_payment(*scope, reservation, request)

    def guarantee(self, actor: UserProfile, reservation: int) -> GuaranteeBalance:
        return self.store.guarantee(*self._scope(actor), reservation)

    def movements(self, actor: UserProfile, reservation: int, offset: int, limit: int) -> list[GuaranteeMovement]:
        return self.store.movements(*self._scope(actor), reservation, offset, limit)

    def record_guarantee(self, actor: UserProfile, reservation: int, request: RegisterGuarantee) -> GuaranteeMovement:
        return self.store.record_guarantee(*self._scope(actor), reservation, request)

    def accredit_guarantee(
        self, actor: UserProfile, reservation: int, movement: UUID, request: AccreditGuarantee,
    ) -> GuaranteeAccreditationReceipt:
        return self.store.accredit_guarantee(*self._scope(actor), reservation, movement, request)
