from dataclasses import asdict, replace
from concurrent.futures import ThreadPoolExecutor
from threading import Barrier, Lock
from types import SimpleNamespace
from unittest import TestCase
from unittest.mock import Mock, patch

import httpx
from fastapi.testclient import TestClient
from postgrest.exceptions import APIError

from app.api.audit_dependencies import get_optional_audit
from app.api.dependencies import get_authenticated_profile
from app.api.fleet_dependencies import get_vehicle_service
from app.main import app
from app.models.audit import AuditEvent
from app.models.user import UserProfile
from app.models.vehicle import VehicleRecord
from app.repositories.vehicle_repository import PUBLIC_COLUMNS, VEHICLE_COLUMNS, VehicleRepository
from app.services.vehicle_service import VehicleService
from app.services.audit_service import AuditService

ORIGIN = "https://example.test"
VEHICLES = "/api/v1/vehicles"
VEHICLE = VehicleRecord(8, "AB123", 2022, None, 120, 200, 80, 450, 1200, "sector interno", "alquilado",
                        3, 1, 2, "https://db.example.test/storage/v1/object/sign/private/file?token=fake",
                        "gasolina", "manual", "Marca", "Modelo", "Cat", "Centro")
INPUT = {"placa": " ab123 ", "anio": 2022, "id_modelo": 3, "id_sucursal": 1, "id_categoria": 2}
TRANSFER = {"id_traslado": 4, "id_vehiculo": 8, "id_sucursal_origen": 1, "id_sucursal_destino": 2,
            "id_usuario": 31, "fecha_salida": "2024-01-01T10:00:00", "fecha_llegada": None, "estado": "en_traslado"}
DEPARTURE = {"id_vehiculo": 8, "id_sucursal_origen": 1, "id_sucursal_destino": 2, "fecha_salida": "2024-01-01T14:00:00Z"}


class FleetRoutesTests(TestCase):
    def setUp(self):
        self.repository = Mock(spec=VehicleRepository)
        self.repository.get.side_effect = lambda identifier, public=False: asdict(VEHICLE) if public else VEHICLE
        self.repository.list_vehicles.return_value = [asdict(VEHICLE)]
        self.repository.write.return_value = 8
        self.service = VehicleService(self.repository)
        self.profile = UserProfile(31, "Prueba", "case@example.test", "empleado", "activo", "Administrador", "Centro")
        self.settings = SimpleNamespace(frontend_origins=[ORIGIN], fleet_writes_enabled=True, transfer_writes_enabled=True,
                                        fleet_documents_enabled=True, audit_enabled=True, vehicle_images_enabled=True,
                                        supabase_url="https://db.example.test", vehicle_images_bucket="vehiculos")
        before = app.dependency_overrides.copy()
        app.dependency_overrides.update({
            get_authenticated_profile: lambda: self.profile, get_optional_audit: lambda: None,
            get_vehicle_service: lambda: self.service,
        })
        self.addCleanup(self.restore, before)
        for module in ("app.api.dependencies", "app.api.fleet_dependencies", "app.api.routes.vehicles"):
            self.enterContext(patch(f"{module}.get_settings", return_value=self.settings))
        self.client = TestClient(app, base_url=ORIGIN, headers={"Origin": ORIGIN})
        self.addCleanup(self.client.close)

    @staticmethod
    def restore(before):
        app.dependency_overrides.clear()
        app.dependency_overrides.update(before)

    def test_vehicle_create_detail_patch_and_state_rejection(self):
        result = self.client.post(VEHICLES, json=INPUT)
        self.assertEqual(result.status_code, 201, result.text)
        self.repository.write.assert_called_with("create_vehicle", 31, None, values=INPUT | {"placa": "AB123"})
        self.assertEqual(self.client.get(VEHICLES + "/8").json()["estado"], "alquilado")
        self.assertEqual(self.client.patch(VEHICLES + "/8", json={"kilometraje_actual": 140}).status_code, 200)
        for body in ({"estado": "disponible"}, {"id_sucursal": 2}, {"kilometraje_actual": -1}, {"monto_garantia": -1}):
            self.assertEqual(self.client.patch(VEHICLES + "/8", json=body).status_code, 422)
        self.assertEqual(self.client.put(VEHICLES + "/AB123", json=INPUT | {"estado": "disponible"}).status_code, 422)
        self.assertEqual(self.client.delete(VEHICLES + "/8").status_code, 405)

    def test_owner_saves_vehicle_and_surcharges_in_one_rpc(self):
        surcharges = {"recargo_diario_joven": "15.50", "cargo_llenado": 40, "recargo_atraso_hora": "25",
                      "horas_atraso_dia_completo": 4}
        self.repository.save_with_surcharges.return_value = 8
        result = self.client.post(VEHICLES, json=INPUT | {"recargos": surcharges})
        self.assertEqual(result.status_code, 201, result.text)
        self.repository.write.assert_not_called()
        self.repository.save_with_surcharges.assert_called_once_with(
            "create_vehicle", 31, None, INPUT | {"placa": "AB123"},
            {"recargo_diario_joven": "15.50", "cargo_llenado": "40", "recargo_atraso_hora": "25",
             "horas_atraso_dia_completo": 4},
        )
        self.assertEqual(self.client.patch(VEHICLES + "/8", json={"recargos": surcharges}).status_code, 200)
        self.assertEqual(self.repository.save_with_surcharges.call_args.args[:3], ("edit_vehicle", 31, 8))
        for invalid in ({"recargo_diario_joven": "-1"}, {"cargo_llenado": "1.001"}, {"horas_atraso_dia_completo": 1},
                        {"horas_atraso_dia_completo": 25}, {"horas_atraso_dia_completo": "4"}, {"otro": "1"}):
            with self.subTest(invalid=invalid):
                body = {"recargos": surcharges | invalid}
                self.assertEqual(self.client.patch(VEHICLES + "/8", json=body).status_code, 422)
        self.assertEqual(self.client.patch(VEHICLES + "/8", json={"recargos": {"cargo_llenado": "1"}}).status_code, 422)
        self.assertEqual(self.repository.save_with_surcharges.call_count, 2)

        self.repository.surcharges.return_value = None
        self.assertIsNone(self.client.get(VEHICLES + "/8/surcharges").json())
        self.repository.surcharges.return_value = surcharges | {
            "recargo_diario_joven": "15.50", "cargo_llenado": "40.00", "version": 2,
            "vigente_desde": "2026-12-09T10:00:00-04:00"}
        current = self.client.get(VEHICLES + "/8/surcharges").json()
        self.assertEqual((current["version"], current["cargo_llenado"]), (2, "40.00"))
        self.repository.surcharges.assert_called_with(31, 8)
        self.repository.surcharges.side_effect = APIError({"code": "AR403", "message": "private"})
        self.assertEqual(self.client.get(VEHICLES + "/8/surcharges").status_code, 403)
        self.profile = replace(self.profile, rol="Vendedor")
        self.repository.save_with_surcharges.reset_mock()
        self.assertEqual(self.client.patch(VEHICLES + "/8", json={"recargos": surcharges}).status_code, 403)
        self.assertEqual(self.client.get(VEHICLES + "/8/surcharges").status_code, 403)
        self.repository.save_with_surcharges.assert_not_called()

    def test_vehicle_duplicate_foreign_keys_and_audit_gate(self):
        for label, code, status in (("placa", "23505", 409), ("modelo", "23503", 422),
                                    ("sucursal", "23503", 422), ("categoria", "23503", 422),
                                    ("bitacora", "42P01", 503)):
            with self.subTest(label=label):
                self.repository.write.side_effect = APIError({"code": code, "message": label})
                self.assertEqual(self.client.post(VEHICLES, json=INPUT).status_code, status)
        self.repository.write.reset_mock()
        self.settings.audit_enabled = False
        self.assertEqual(self.client.post(VEHICLES, json=INPUT).status_code, 503)
        self.repository.write.assert_not_called()

    def test_read_roles_and_declared_public_projection(self):
        path = "/api/v1/catalog/vehicles"
        del app.dependency_overrides[get_authenticated_profile]
        response = self.client.get(path, params={"id_sucursal": 1, "max_price": 90, "tipo_combustible": "gasolina"})
        self.assertEqual(response.status_code, 200, response.text)
        self.repository.list_vehicles.assert_called_once_with({"id_sucursal": 1, "tipo_combustible": "gasolina", "max_price": 90.0}, 0, 50, True)
        row = response.json()[0]
        self.assertIsNone(row["imagen_url"])
        self.assertFalse(row["disponibilidad_verificada"])
        for field in ("estado", "sector_estacionamiento", "monto_garantia", "kilometraje_actual"):
            self.assertNotIn(field, row)
        self.assertEqual(self.client.get(VEHICLES).status_code, 401)
        self.repository.get.side_effect = httpx.ConnectError("test")
        self.assertEqual(self.client.get(path + "/8").status_code, 503)

    def test_counter_can_read_but_cannot_modify(self):
        self.profile = replace(self.profile, rol="Vendedor")
        self.assertEqual(self.client.get(VEHICLES + "/8").status_code, 200)
        self.assertEqual(self.client.patch(VEHICLES + "/8", json={"color": "Azul"}, headers={"X-Role": "owner"}).status_code, 403)
        self.repository.write.assert_not_called()

    def test_model_and_subresource_contracts(self):
        path = "/api/v1/models"
        self.repository.write.return_value = {"id_modelo": 3, "marca": "Marca", "nombre_modelo": "Modelo"}
        self.assertEqual(self.client.post(path, json={"marca": "Marca", "nombre_modelo": "Modelo"}).status_code, 201)
        self.assertEqual(self.client.post(path, json={"marca": "Marca"}).status_code, 422)
        self.repository.write.side_effect = APIError({"code": "23505", "message": "duplicate"})
        self.assertEqual(self.client.post(path, json={"marca": "marca", "nombre_modelo": "modelo"}).status_code, 409)
        child = VEHICLES + "/8/accessories"
        self.repository.write.side_effect = None
        self.repository.write.return_value = {"id_accesorio": 7, "id_vehiculo": 8, "nombre_accesorio": "Alfombra"}
        self.assertEqual(self.client.post(child, json={"nombre_accesorio": "Alfombra"}).status_code, 201)
        self.repository.write.side_effect = APIError({"code": "AR404", "message": "wrong parent"})
        self.assertEqual(self.client.patch(child + "/9", json={"nombre_accesorio": "Alfombra"}).status_code, 404)
        self.assertEqual(self.client.post(VEHICLES + "/99/accessories", json={"nombre_accesorio": "Alfombra"}).status_code, 404)
        self.repository.write.side_effect = None
        data = {"tipo_seguro": "obligatorio", "aseguradora": "Ejemplo", "deducible": 0, "fecha_vencimiento": "2000-01-01"}
        self.repository.write.return_value = {"id_seguro": 1, "id_vehiculo": 8, **data}
        result = self.client.post(VEHICLES + "/8/insurance", json=data)
        self.assertEqual(result.status_code, 201, result.text)
        self.assertTrue(result.json()["vencido"])
        self.assertEqual(self.client.post(VEHICLES + "/8/insurance", json=data | {"deducible": -1}).status_code, 422)
        # SOAT: obligatorio exige inicio de vigencia y este no puede ser posterior al vencimiento.
        self.assertEqual(self.client.post(VEHICLES + "/8/insurance", json=data | {"es_obligatorio": True}).status_code, 422)
        self.assertEqual(self.client.post(VEHICLES + "/8/insurance", json=data | {
            "es_obligatorio": True, "vigente_desde": "2001-01-01"}).status_code, 422)
        soat = data | {"es_obligatorio": True, "vigente_desde": "1999-01-01"}
        self.repository.write.return_value = {"id_seguro": 2, "id_vehiculo": 8, **soat}
        result = self.client.post(VEHICLES + "/8/insurance", json=soat)
        self.assertEqual(result.status_code, 201, result.text)
        self.assertEqual(self.repository.write.call_args.kwargs.get("values", self.repository.write.call_args.args[-1])["es_obligatorio"], True)
        self.assertTrue(result.json()["es_obligatorio"])

    def test_transfer_uses_authenticated_actor_and_one_rpc(self):
        path = "/api/v1/transfers"
        self.repository.write.return_value = TRANSFER
        result = self.client.post(path, json=DEPARTURE)
        self.assertEqual(result.status_code, 201, result.text)
        self.repository.write.assert_called_once_with("start_transfer", 31, 8, None, {
            "id_sucursal_origen": 1, "id_sucursal_destino": 2, "fecha_salida": "2024-01-01T10:00:00",
        })
        self.assertEqual(self.client.post(path, json=DEPARTURE | {"id_sucursal_destino": 1}).status_code, 422)
        self.repository.write.return_value = TRANSFER | {"estado": "completado", "fecha_llegada": "2024-01-01T11:00:00"}
        self.assertEqual(self.client.post(path + "/4/complete", json={"fecha_llegada": "2024-01-01T15:00:00Z"}).status_code, 200)
        for reason in ("wrong origin", "not eligible", "duplicate active", "concurrent completion"):
            self.repository.write.side_effect = APIError({"code": "AR409", "message": reason})
            target = path + "/4/complete" if reason == "concurrent completion" else path
            body = {"fecha_llegada": "2024-01-01T15:00:00Z"} if target != path else DEPARTURE
            self.assertEqual(self.client.post(target, json=body).status_code, 409)
        self.repository.write.side_effect = APIError({"code": "42P01", "message": "audit failed"})
        self.assertEqual(self.client.post(path + "/4/complete").status_code, 503)

    def test_storage_validation_limits_and_permissions(self):
        path = VEHICLES + "/id/8/image"
        self.assertEqual(self.client.post(path, files={"file": ("a.png", b"not-png", "image/png")}).status_code, 415)
        self.assertEqual(self.client.post(path, files={"file": ("a.jpg", b"x" * (5 * 1024 * 1024 + 1), "image/jpeg")}).status_code, 413)
        self.profile = replace(self.profile, rol="Vendedor")
        self.assertEqual(self.client.post(path, files={"file": ("a.jpg", b"x", "image/jpeg")}).status_code, 403)
        self.repository.store_image.assert_not_called()

    def test_decoded_photo_reaches_storage_with_authenticated_actor(self):
        url = "https://db.example.test/storage/v1/object/public/vehiculos/8/example.png"
        self.repository.store_image.return_value = url
        with patch("app.api.routes.vehicles.image_extension", return_value="png") as decoder:
            response = self.client.post(VEHICLES + "/id/8/image", files={"file": ("a.png", b"fixture", "image/png")})
        self.assertEqual(response.json(), {"imagen_url": url})
        decoder.assert_called_once_with("image/png", b"fixture")
        self.repository.store_image.assert_called_once_with(31, VEHICLE, b"fixture", "png", "image/png", "vehiculos")

    def test_chunked_image_body_is_limited_before_multipart(self):
        path = VEHICLES + "/id/8/image"
        response = self.client.post(path, content=(b"x" * 1024 * 1024 for _ in range(6)),
                                    headers={"Content-Type": "multipart/form-data; boundary=unused"})
        self.assertEqual(response.status_code, 413)
        self.repository.store_image.assert_not_called()

    def test_image_flag_blocks_a_storage_write(self):
        self.settings.vehicle_images_enabled = False
        result = self.client.post(VEHICLES + "/id/8/image", files={"file": ("a.png", b"x", "image/png")})
        self.assertEqual(result.status_code, 503)
        self.repository.store_image.assert_not_called()

    def test_pending_documents_and_transfers_stop_before_repository(self):
        self.settings.fleet_documents_enabled = False
        self.settings.transfer_writes_enabled = False
        self.assertEqual(self.client.get(VEHICLES + "/8/documents").status_code, 503)
        self.assertEqual(self.client.post("/api/v1/transfers", json=DEPARTURE).status_code, 503)
        self.repository.get.assert_not_called()
        self.repository.write.assert_not_called()

    def test_concurrent_transfers_map_simulated_contention_to_conflict(self):
        ready, guard = Barrier(2), Lock()
        active = False

        def simulated_write(*args, **kwargs):
            nonlocal active
            ready.wait(timeout=5)
            with guard:
                if active:
                    raise APIError({"code": "AR409", "message": "competing transfer"})
                active = True
                return TRANSFER

        self.repository.write.side_effect = simulated_write

        def attempt(_):
            client = TestClient(app, base_url=ORIGIN, headers={"Origin": ORIGIN})
            try:
                return client.post("/api/v1/transfers", json=DEPARTURE).status_code
            finally:
                client.close()

        with ThreadPoolExecutor(max_workers=2) as pool:
            results = sorted(pool.map(attempt, range(2)))
        self.assertEqual(results, [201, 409])

    def test_document_metadata_and_expiry_are_separate_from_public_catalog(self):
        doc = {"id_documento": "c2678645-f7a0-450e-92b1-656b5df92ba8", "id_vehiculo": 8, "tipo": "revision_tecnica", "fecha_vencimiento": "2024-01-02"}
        self.repository.write.return_value = doc
        response = self.client.post(VEHICLES + "/8/documents", json={"tipo": doc["tipo"], "fecha_vencimiento": doc["fecha_vencimiento"]})
        self.assertEqual(response.status_code, 201, response.text)
        self.repository.resources.side_effect = lambda kind, *args: [doc] if kind == "documents" else []
        result = self.client.get(VEHICLES + "/8/expirations", params={"hasta": "2024-12-31"})
        self.assertEqual(result.status_code, 200, result.text)
        self.assertTrue(result.json()["documentacion_habilitada"])
        self.assertEqual(result.json()["documentos"], [doc])
        self.repository.resources.assert_called_with("documents", {"id_vehiculo": 8, "until_expiry": "2024-12-31"}, 0, 50)

    def test_history_excludes_reservation_join_and_indicates_document_availability(self):
        self.settings.fleet_documents_enabled = False
        self.repository.resources.side_effect = lambda kind, *args: [
            {"id_alquiler": 1, "reserva": {"id_vehiculo": 8}, "devoluciones": []}
        ] if kind == "rentals" else []
        result = self.client.get(VEHICLES + "/8/history")
        self.assertEqual(result.status_code, 200, result.text)
        self.assertEqual(result.json()["vehiculo"]["kilometraje_actual"], 120)
        self.assertNotIn("reserva", result.json()["alquileres"][0])
        self.assertFalse(result.json()["documentacion_habilitada"])


class FleetRepositoryTests(TestCase):
    def test_fleet_audit_whitelists_only_safe_changes(self):
        audit_repo = Mock()
        event = AuditEvent("fleet", "edit_insurance", "success", "empleado", 31, "seguro", 7,
                           after={"fecha_vencimiento": "2025-12-01", "codigo": "secret",
                                  "imagen_url": "private", "password": "sensitive"})
        self.assertTrue(AuditService(audit_repo).record(event))
        self.assertEqual(audit_repo.append.call_args.args[0]["after"], {"fecha_vencimiento": "2025-12-01"})

    def test_projection_uses_actual_columns_and_does_not_guess_single_insurance(self):
        self.assertIn("nombre_modelo,marca", PUBLIC_COLUMNS)
        self.assertNotIn("id_seguro", VEHICLE_COLUMNS)
        self.assertNotIn("kilometraje", PUBLIC_COLUMNS)
        row = asdict(VEHICLE) | {"modelo": {"nombre_modelo": "Modelo", "marca": "Marca"},
                                  "categoria": {"nombre": "Cat"}, "sucursal": {"nombre": "Centro"}}
        self.assertEqual(VehicleRepository._project(row, False), VEHICLE)

    def test_projection_uses_one_to_one_category_rate_when_present(self):
        row = asdict(VEHICLE) | {
            "modelo": {"nombre_modelo": "Modelo", "marca": "Marca"},
            "categoria": {
                "nombre": "Cat",
                "autoruta_tarifa_categoria": {
                    "tarifa_dia": 155.0,
                    "tarifa_semana": 900.0,
                    "tarifa_mes": 3000.0,
                },
            },
            "sucursal": {"nombre": "Centro"},
        }
        projected = VehicleRepository._project(row, False)
        self.assertEqual(projected.tarifa_dia, 155.0)
        self.assertEqual(projected.tarifa_semana, 900.0)

    def test_catalog_can_read_persisted_vehicle_rates_before_category_migration(self):
        client = Mock()
        table = client.table.return_value
        primary, fallback = Mock(), Mock()
        table.select.side_effect = [primary, fallback]
        primary.eq.return_value.order.return_value.range.return_value.execute.side_effect = APIError({
            "code": "PGRST200", "message": "Could not find a relationship between 'categoria' and "
            "'autoruta_tarifa_categoria' in the schema cache",
        })
        fallback.eq.return_value.order.return_value.range.return_value.execute.return_value.data = [
            asdict(VEHICLE) | {"modelo": {"nombre_modelo": "Modelo", "marca": "Marca"},
                               "categoria": {"nombre": "Cat"}, "sucursal": {"nombre": "Centro"}}
        ]
        row = VehicleRepository(client).get(VEHICLE.placa, public=True)
        self.assertEqual(row["tarifa_dia"], VEHICLE.tarifa_dia)
        self.assertNotIn("autoruta_tarifa_categoria", table.select.call_args.args[0])
        fallback.eq.assert_called_once_with("placa", VEHICLE.placa)

    def test_compensates_sql_rollback_but_not_an_unknown_commit(self):
        client = Mock()
        bucket = client.storage.from_.return_value
        bucket.get_public_url.return_value = "https://db.example.test/storage/v1/object/public/vehiculos/8/test.jpg"
        repo = VehicleRepository(client)
        with patch.object(repo, "write", side_effect=APIError({"code": "AR404", "message": "missing"})):
            with self.assertRaises(APIError):
                repo.store_image(31, VEHICLE, b"image", "jpg", "image/jpeg", "vehiculos")
        bucket.remove.assert_called_once()
        bucket.remove.reset_mock()
        with patch.object(repo, "write", side_effect=httpx.ReadTimeout("unknown")):
            with self.assertRaises(httpx.ReadTimeout):
                repo.store_image(31, VEHICLE, b"image", "jpg", "image/jpeg", "vehiculos")
        bucket.remove.assert_not_called()
