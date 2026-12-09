from datetime import date, datetime, timedelta, timezone, tzinfo
from decimal import Decimal, localcontext
from uuid import UUID

from app.models.rental_return import FinancialClosure
from app.schemas.financial_operations import (
    CancellationEvent, CashMethodTotal, CashMovement, CreditAuthorization, GuaranteeContribution,
    InvoiceLine, Receivable, ReceivableView, RefundAuthorization, RefundEntitlement,
    SettlementSource, SettlementView, VerifiedCharge,
)
from app.services.finance_service import FinanceConflict

ZERO = Decimal(0)


class RefundService:
    def entitlement(
        self, event: CancellationEvent, operating_zone: tzinfo, advance: Decimal, currency: str,
        scale: int, now: datetime, authorization: RefundAuthorization | None = None,
    ) -> RefundEntitlement:
        effective = event.effective_at.astimezone(timezone.utc)
        pickup = event.pickup_at.astimezone(timezone.utc)
        if not advance.is_finite() or not ZERO <= advance < 10**18 or not 0 <= scale <= 10:
            raise FinanceConflict("importe_no_verificable")
        if effective > now or (event.kind == "no_presentacion" and effective < pickup):
            raise FinanceConflict("evento_no_verificable")
        if event.kind == "cancelacion" and effective > pickup:
            raise FinanceConflict("cancelacion_posterior_pendiente")
        with localcontext() as context:
            context.prec = 40
            if event.kind == "no_presentacion" or effective.astimezone(operating_zone).date() == pickup.astimezone(operating_zone).date():
                policy, amount = "RN020", ZERO
            elif pickup - effective >= timedelta(hours=48):
                policy, amount = "RN018", advance
            else:
                policy, amount = "RN019", advance / 2
            if authorization:
                if (
                    policy != authorization.original_policy or authorization.event_id != event.event_id
                    or authorization.reservation_id != event.reservation_id
                    or authorization.revision != event.revision or authorization.used
                    or authorization.currency != currency or not authorization.reason.strip()
                    or authorization.amount > advance or authorization.approved_at > now
                    or (authorization.expires_at is not None and authorization.expires_at <= now)
                ):
                    raise FinanceConflict("autorizacion_incompatible")
                amount = authorization.amount
            if amount != amount.quantize(Decimal(1).scaleb(-scale)):
                raise FinanceConflict("precision_pendiente")
        return RefundEntitlement(
            policy=policy, amount=amount,
            authorization_id=authorization.authorization_id if authorization else None,
        )

    def available(self, entitlement: RefundEntitlement, original_net: Decimal, returned_net: Decimal) -> Decimal:
        with localcontext() as context:
            context.prec = 40
            limit = min(entitlement.amount, original_net)
            if not ZERO <= returned_net <= limit:
                raise FinanceConflict("historial_de_reembolso_incompatible")
            return limit - returned_net


class GuaranteeService:
    def available(self, contribution: GuaranteeContribution) -> Decimal:
        with localcontext() as context:
            context.prec = 40
            available = contribution.accredited - contribution.deducted - contribution.returned - contribution.reversed
            if available < ZERO:
                raise FinanceConflict("custodia_incompatible")
            return available

    def refund(
        self, contribution: GuaranteeContribution, amount: Decimal, method: str, currency: str,
        *, verified_state: bool, allocation_approved: bool, cancellation: bool,
    ) -> Decimal:
        available = self.available(contribution)
        if not verified_state or not allocation_approved:
            raise FinanceConflict("devolucion_de_garantia_pendiente")
        if currency != contribution.currency or method != contribution.method:
            raise FinanceConflict("medio_o_moneda_incompatible")
        if cancellation and (contribution.deducted or amount != available):
            raise FinanceConflict("cancelacion_requiere_devolucion_completa")
        return self.remaining(amount, available)

    def deduction(
        self, contribution: GuaranteeContribution, charge: VerifiedCharge, amount: Decimal,
        *, authorized: bool,
    ) -> Decimal:
        if not authorized or charge.line.status != "calculado" or charge.line.amount is None:
            raise FinanceConflict("deduccion_no_autorizada")
        if charge.line.currency != contribution.currency:
            raise FinanceConflict("moneda_incompatible")
        with localcontext() as context:
            context.prec = 40
            outstanding = charge.line.amount - charge.paid - charge.deducted
            self.remaining(amount, outstanding)
            return self.remaining(amount, self.available(contribution))

    @staticmethod
    def remaining(amount: Decimal, reversible: Decimal, *, linked: bool = False) -> Decimal:
        if linked or not amount.is_finite() or not ZERO < amount <= reversible:
            raise FinanceConflict("movimiento_incompatible")
        with localcontext() as context:
            context.prec = 40
            return reversible - amount


class SettlementService:
    def project(self, source: SettlementSource) -> SettlementView:
        with localcontext() as context:
            context.prec = 40
            return self._project(source)

    @staticmethod
    def _project(source: SettlementSource) -> SettlementView:
        due, accredited = source.agreed_price, source.base_accredited
        covered_by_guarantee = ZERO
        pending = []
        seen = set()
        if accredited > due:
            raise FinanceConflict("excedente_pendiente")
        for charge in source.charges:
            if charge.charge_id in seen or charge.line.currency != source.currency:
                raise FinanceConflict("cargo_incompatible")
            seen.add(charge.charge_id)
            applied = charge.paid + charge.deducted
            if charge.line.status == "pendiente":
                pending.append(charge.charge_id)
            if charge.line.amount is None:
                if applied:
                    raise FinanceConflict("cargo_no_determinado")
                continue
            if applied > charge.line.amount:
                raise FinanceConflict("cargo_sobreimputado")
            due += charge.line.amount
            accredited += charge.paid
            covered_by_guarantee += charge.deducted
        balance = due - accredited - covered_by_guarantee
        if source.authorized_credit > balance:
            raise FinanceConflict("credito_sobreimputado")
        balance -= source.authorized_credit
        return SettlementView(
            rental_id=source.rental_id, reservation_id=source.reservation_id, revision=source.revision,
            currency=source.currency, agreed_price=source.agreed_price, due=due, accredited=accredited, balance=balance,
            covered_by_guarantee=covered_by_guarantee,
            authorized_credit=source.authorized_credit, custody=source.custody,
            pending_charge_ids=tuple(pending), open_obligations=source.open_obligations,
            determined_charges=tuple(charge for charge in source.charges if charge.line.status == "calculado"),
            ready=not (balance or pending or source.open_obligations),
        )

    @staticmethod
    def closure(
        view: SettlementView, confirmed: bool, discount_ids: tuple[str, ...],
        refund_reference: str | None, invoice_reference: str | None,
    ) -> FinancialClosure:
        return FinancialClosure(
            tuple(str(charge) for charge in view.pending_charge_ids) + view.open_obligations,
            discount_ids, refund_reference, invoice_reference, confirmed and view.ready,
        )


class InvoiceService:
    def total(
        self, lines: tuple[InvoiceLine, ...], currency: str, requested: bool, fiscal_data_verified: bool,
        billed_sources: frozenset[UUID], authorized_period: tuple[date, date] | None = None,
    ) -> Decimal:
        if not requested or not fiscal_data_verified or not lines:
            raise FinanceConflict("solicitud_fiscal_no_verificable")
        seen = set(billed_sources)
        total = ZERO
        with localcontext() as context:
            context.prec = 40
            for line in lines:
                if (
                    line.source_id in seen or line.currency != currency or line.discount > line.subtotal
                    or line.ends_on < line.starts_on
                    or (authorized_period and not authorized_period[0] <= line.starts_on <= line.ends_on <= authorized_period[1])
                ):
                    raise FinanceConflict("linea_de_factura_incompatible")
                seen.add(line.source_id)
                total += line.subtotal - line.discount
        return total


class ReceivableService:
    def project(self, obligation: Receivable, as_of: date) -> ReceivableView:
        if obligation.applied > obligation.amount or not obligation.originated_on <= as_of or obligation.due_on < obligation.originated_on:
            raise FinanceConflict("obligacion_incompatible")
        with localcontext() as context:
            context.prec = 40
            balance = obligation.amount - obligation.applied
        return ReceivableView(
            **obligation.model_dump(), balance=balance, age_days=(as_of - obligation.originated_on).days,
            status="saldada" if not balance else "en_mora" if obligation.due_on < as_of else "vigente",
        )

    def available_credit(
        self, customer: int, currency: str, authorization: CreditAuthorization | None,
        obligations: tuple[Receivable, ...] | None, as_of: date, amount: Decimal,
    ) -> Decimal:
        if (
            obligations is None or authorization is None or authorization.customer_id != customer
            or authorization.currency != currency or not authorization.valid_from <= as_of <= authorization.valid_through
            or not amount.is_finite() or not ZERO < amount < 10**18
        ):
            raise FinanceConflict("credito_no_verificable")
        seen = set()
        with localcontext() as context:
            context.prec = 40
            available = authorization.limit
            for obligation in obligations:
                if obligation.obligation_id in seen or obligation.customer_id != customer or obligation.currency != currency:
                    raise FinanceConflict("cartera_no_verificable")
                seen.add(obligation.obligation_id)
                view = self.project(obligation, as_of)
                if view.status == "en_mora":
                    raise FinanceConflict("empresa_en_mora")
                available -= view.balance
            if amount > available:
                raise FinanceConflict("limite_de_credito_excedido")
            return available


class CashClosingService:
    @staticmethod
    def cash_difference(totals: tuple[CashMethodTotal, ...], opening: Decimal, counted: Decimal) -> Decimal:
        for value in (opening, counted):
            if not value.is_finite() or not ZERO <= value < 10**18:
                raise FinanceConflict("arqueo_incompatible")
        movements = next((item.expected_flow for item in totals if item.method == "efectivo"), ZERO)
        with localcontext() as context:
            context.prec = 40
            return counted - opening - movements

    def totals(
        self, movements: tuple[CashMovement, ...], employee: int, branch: int, currency: str,
        starts_at: datetime, ends_at: datetime,
    ) -> tuple[CashMethodTotal, ...]:
        if starts_at >= ends_at:
            raise FinanceConflict("periodo_incompatible")
        methods = {}
        seen = set()
        with localcontext() as context:
            context.prec = 40
            for movement in movements:
                if (
                    movement.movement_id in seen or movement.closure_id is not None
                    or movement.actor_id != employee or movement.branch_id != branch or movement.currency != currency
                    or not starts_at <= movement.effective_at < ends_at
                ):
                    raise FinanceConflict("movimiento_de_caja_incompatible")
                seen.add(movement.movement_id)
                group = methods.setdefault(movement.method, {})
                group[movement.kind] = group.get(movement.kind, ZERO) + movement.amount
            return tuple(self._method_total(method, group) for method, group in sorted(methods.items()))

    @staticmethod
    def _method_total(method: str, group: dict[str, Decimal]) -> CashMethodTotal:
        collections = group.get("cobro", ZERO)
        deposits = group.get("garantia", ZERO)
        refunds = group.get("reembolso", ZERO)
        returns = group.get("devolucion_garantia", ZERO)
        return CashMethodTotal(
            method=method, collections=collections, deposits=deposits, refunds=refunds,
            guarantee_returns=returns, deductions=group.get("deduccion", ZERO),
            reversals=group.get("reverso", ZERO),
            expected_flow=collections + deposits - refunds - returns,
        )
