from datetime import datetime, timedelta, timezone
from decimal import Decimal
from types import SimpleNamespace
from unittest import TestCase
from unittest.mock import Mock, patch
from uuid import uuid4

from fastapi.testclient import TestClient
from postgrest.exceptions import APIError
from pydantic import ValidationError

from app.api.dependencies import get_authenticated_profile
from app.main import app
from app.models.delivery import ReservationForHandover, VehicleFitness
from app.models.user import UserProfile
from app.repositories.handover_adapters import HandoverAdapters
from app.schemas.workshop_incidents import FineInput, IncidentChargeApproval, IncidentInput, MaintenanceComplete
from app.services.authorization import allows
from app.services.incident_evidence import IncidentEvidenceService
from app.services.operation_evidence import InvalidEvidenceFile
from app.services.workshop_incident_service import IncidentAssessment, MaintenancePolicy, VehicleFitnessService, WorkshopIncidentService

NOW = datetime(2026, 12, 8, 17, tzinfo=timezone.utc)


def employee(role: str) -> UserProfile:
    return UserProfile(8, "Ana", "ana@example.test", "empleado", "activo", role, id_sucursal=2)


def customer() -> UserProfile:
    return UserProfile(14, "Ana", "ana@example.test", "cliente", "activo")


class WorkshopIncidentDomainTests(TestCase):
    def test_official_actor_permissions(self):
        self.assertTrue(allows(employee("Administrador"), "workshops", "manage"))
        self.assertFalse(allows(employee("Mantenimiento"), "workshops", "manage"))
        self.assertTrue(allows(employee("Mantenimiento"), "workshops", "maintain"))
        self.assertTrue(allows(employee("Cajero"), "incidents", "fine"))
        self.assertFalse(allows(employee("Cajero"), "incidents", "followup"))
        self.assertTrue(allows(customer(), "incidents", "report"))
        self.assertFalse(allows(customer(), "incidents", "read"))

    def test_oil_threshold_and_missing_history(self):
        self.assertIsNone(MaintenancePolicy.oil_service_due(None, 12000))
        self.assertEqual(MaintenancePolicy.oil_service_due(10000, 14499), (15000, False))
        self.assertEqual(MaintenancePolicy.oil_service_due(10000, 14500), (15000, True))

    def test_unknown_insurance_and_known_blocker(self):
        incomplete = VehicleFitnessService.from_projection({"revision_tecnica": True})
        self.assertEqual(incomplete["status"], "no_verificable")
        self.assertIn("seguro_obligatorio", incomplete["missing"])
        blocked = VehicleFitnessService.from_projection({"sin_mantenimiento_urgente": False})
        self.assertEqual(blocked["status"], "no_apto")
        self.assertEqual(blocked["reasons"], ["sin_mantenimiento_urgente"])

    def test_handover_rejects_urgent_maintenance_and_keeps_unknown_restrictions(self):
        client = Mock()
        adapter = HandoverAdapters(client, 8, 2)
        reservation = ReservationForHandover(1, "r1", "confirmada", 2, 3, 4, NOW, NOW, 2, 2, "r1")
        prior = VehicleFitness(3, "disponible", 400, frozenset(), True, True, True, True, True, True, True)
        checks = {
            "sin_mantenimiento_urgente": False, "seguro_obligatorio": True, "revision_tecnica": True,
            "sin_alquiler_abierto": True, "sin_traslado_incompatible": True, "fuera_de_taller": True,
            "sin_limpieza_pendiente": True, "sin_incidente_incompatible": None,
        }
        client.rpc.return_value.execute.return_value.data = checks
        with patch.object(adapter, "_read", return_value=prior):
            result = adapter.fitness(reservation)
        self.assertIsNotNone(result)
        self.assertFalse(result.no_urgent_maintenance)
        self.assertIsNone(result.available_for_reservation)

    def test_exact_fine_assignment_and_ambiguity(self):
        before = NOW - timedelta(hours=1)
        after = NOW + timedelta(hours=1)
        self.assertEqual(IncidentAssessment.responsible_rental(NOW, ((1, before, NOW), (2, NOW, after))), 2)
        self.assertIsNone(IncidentAssessment.responsible_rental(NOW, ((1, before, after), (2, before, after))))

    def test_no_economic_obligation_without_authority(self):
        assess = IncidentAssessment.attributable
        self.assertIsNone(assess(Decimal("19.95"), None, exclusion_verified=True,
                                 lost_income=None, responsibility_authorized=True))
        self.assertIsNone(assess(Decimal("19.95"), Decimal(0), exclusion_verified=False,
                                 lost_income=None, responsibility_authorized=False))
        self.assertEqual(assess(Decimal("19.95"), None, exclusion_verified=True, lost_income=Decimal("4.07"),
                                responsibility_authorized=True), Decimal("24.02"))

    def test_exact_cost_and_mileage_inputs(self):
        initial = {"key": uuid4(), "revision": 1, "mileage": 100, "result": "Trabajo realizado"}
        self.assertEqual(MaintenanceComplete(**initial, actual_cost="12.05").actual_cost, Decimal("12.05"))
        for bad in (12.05, "NaN", "-1", "10.00000000001"):
            with self.subTest(amount=bad), self.assertRaises(ValidationError):
                MaintenanceComplete(**initial, actual_cost=bad)
        with self.assertRaises(ValidationError):
            MaintenanceComplete(**(initial | {"mileage": -1}), actual_cost="10")
        with self.assertRaises(ValidationError):
            FineInput(key=uuid4(), vehicle_id=1, occurred_at=NOW, description="Infracción",
                      fine_reference="M-01", amount="0", currency="BOB")

    def test_customer_branch_is_derived_and_key_is_preserved(self):
        store = Mock()
        service = WorkshopIncidentService(store)
        body = IncidentInput(key=uuid4(), rental_id=17, kind="choque", occurred_at=NOW,
                             location="Sucre", description="Reporte")
        service.run(customer(), "incident", "create_incident", request=body)
        service.run(customer(), "incident", "create_incident", request=body)
        first, second = store.execute.call_args_list
        self.assertEqual(first, second)
        self.assertEqual(first.args[1]["p_action"], "customer_incident")
        self.assertIsNone(first.args[1]["p_branch"])
        self.assertEqual(first.args[1]["p_data"]["key"], str(body.key))

    def test_invalid_evidence_does_not_reach_storage(self):
        client = Mock()
        with self.assertRaises(InvalidEvidenceFile):
            IncidentEvidenceService(client, "evidencias-operaciones").upload(
                employee("Vendedor"), 2, uuid4(), "image/png", b"un archivo de texto",
            )
        client.rpc.assert_not_called()
        client.storage.from_.assert_not_called()


class WorkshopIncidentRoutesTests(TestCase):
    def setUp(self):
        origin = "https://workshop.example.test"
        self.enterContext(patch("app.api.dependencies.get_settings", return_value=SimpleNamespace(frontend_origins=[origin])))
        self.client = TestClient(app, base_url=origin, headers={"Origin": origin})
        self.addCleanup(self.client.close)
        self.addCleanup(app.dependency_overrides.pop, get_authenticated_profile, None)

    def test_disabled_write_does_not_open_database(self):
        app.dependency_overrides[get_authenticated_profile] = lambda: employee("Administrador")
        cfg = SimpleNamespace(maintenance_writes_enabled=False, incident_writes_enabled=False, audit_enabled=True)
        with patch("app.api.routes.workshop_incidents.get_settings", return_value=cfg), patch(
            "app.api.routes.workshop_incidents.get_supabase_client"
        ) as client:
            response = self.client.post("/api/v1/workshops", json={
                "key": str(uuid4()), "name": "Taller", "address": "Sucre", "phone": "70000000",
            })
        self.assertEqual(response.status_code, 503)
        client.assert_not_called()

    def test_other_role_cannot_edit_workshops(self):
        app.dependency_overrides[get_authenticated_profile] = lambda: employee("Mantenimiento")
        response = self.client.post("/api/v1/workshops", json={
            "key": str(uuid4()), "name": "Taller", "address": "Sucre", "phone": "70000000",
        })
        self.assertEqual(response.status_code, 403)

    def test_allowed_workshop_creation_uses_actor_and_branch_from_session(self):
        app.dependency_overrides[get_authenticated_profile] = lambda: employee("Administrador")
        cfg = SimpleNamespace(maintenance_writes_enabled=True, incident_writes_enabled=False, audit_enabled=True)
        client = Mock()
        client.rpc.return_value.execute.return_value.data = {"id_taller": 17}
        with patch("app.api.routes.workshop_incidents.get_settings", return_value=cfg), patch(
            "app.api.routes.workshop_incidents.get_supabase_client", return_value=client,
        ):
            response = self.client.post("/api/v1/workshops", json={
                "key": str(uuid4()), "name": "Taller", "address": "Sucre", "phone": "70000000",
            })
        self.assertEqual(response.status_code, 200)
        procedure, inputs = client.rpc.call_args.args
        self.assertEqual(procedure, "autoruta_maintenance_operation")
        self.assertEqual((inputs["p_actor"], inputs["p_branch"]), (8, 2))

    def test_postgres_conflicts_and_missing_sources_are_not_success(self):
        app.dependency_overrides[get_authenticated_profile] = lambda: employee("Mantenimiento")
        for code, status in (("AM404", 404), ("AM412", 409), ("AM503", 503)):
            fake = Mock()
            fake.rpc.return_value.execute.side_effect = APIError({"code": code, "message": "test"})
            with patch("app.api.routes.workshop_incidents.get_supabase_client", return_value=fake):
                response = self.client.get("/api/v1/vehicles/10/fitness")
            self.assertEqual(response.status_code, status)
            self.assertEqual(response.headers["cache-control"], "no-store")

    def test_only_owner_authorizes_workshop_entry(self):
        app.dependency_overrides[get_authenticated_profile] = lambda: employee("Mantenimiento")
        body = {"key": str(uuid4()), "revision": 1}
        self.assertEqual(self.client.post("/api/v1/maintenances/5/authorize-entry", json=body).status_code, 403)
        app.dependency_overrides[get_authenticated_profile] = lambda: employee("Administrador")
        cfg = SimpleNamespace(maintenance_writes_enabled=True, incident_writes_enabled=False, audit_enabled=True)
        client = Mock()
        client.rpc.return_value.execute.return_value.data = {"id_mantenimiento": 5, "authorization_id": str(uuid4())}
        with patch("app.api.routes.workshop_incidents.get_settings", return_value=cfg), patch(
            "app.api.routes.workshop_incidents.get_supabase_client", return_value=client,
        ):
            response = self.client.post("/api/v1/maintenances/5/authorize-entry", json=body)
        self.assertEqual(response.status_code, 200)
        procedure, inputs = client.rpc.call_args.args
        self.assertEqual((procedure, inputs["p_action"], inputs["p_record"]), ("autoruta_maintenance_operation", "authorize_entry", 5))

    def test_charge_approval_determines_with_derived_key(self):
        app.dependency_overrides[get_authenticated_profile] = lambda: employee("Administrador")
        cfg = SimpleNamespace(maintenance_writes_enabled=False, incident_writes_enabled=True, audit_enabled=True)
        approval = str(uuid4())
        client = Mock()
        client.rpc.return_value.execute.return_value.data = {"autoruta_revision": 3, "authorization_id": approval}
        body = {"key": str(uuid4()), "revision": 2, "status": "calculado", "currency": "BOB",
                "repair_cost": "500.00", "insurance_coverage": "200.00", "exclusion_verified": False}
        with patch("app.api.routes.workshop_incidents.get_settings", return_value=cfg), patch(
            "app.api.routes.workshop_incidents.get_supabase_client", return_value=client,
        ):
            first = self.client.post("/api/v1/incidents/9/charge-approval", json=body)
            second = self.client.post("/api/v1/incidents/9/charge-approval", json=body)
        self.assertEqual((first.status_code, second.status_code), (200, 200))
        calls = [call.args[1] for call in client.rpc.call_args_list]
        self.assertEqual([call["p_action"] for call in calls],
                         ["approve_charge", "determine_charge", "approve_charge", "determine_charge"])
        self.assertEqual(calls[1]["p_data"]["authorization_id"], approval)
        self.assertEqual(calls[1]["p_data"]["revision"], 3)
        self.assertEqual(calls[1]["p_data"]["key"], calls[3]["p_data"]["key"], "el reintento conserva la clave derivada")
        self.assertNotEqual(calls[1]["p_data"]["key"], body["key"])
        with self.assertRaises(ValidationError):
            IncidentChargeApproval(key=uuid4(), revision=1, status="calculado", repair_cost=500)
