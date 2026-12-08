# Cambios de esquema y tareas de backend

- **Fecha:** 2026-12-07
- **Rama:** `feature/docs-esquema`
- **Alcance:** documentación. No modifica código.
- **Fuente del esquema:** Supabase (24 tablas).

---

## 1. Qué cambió respecto a la versión anterior

### Tablas
- Se pasó de **21 a 24 tablas**.
- **Nuevas:**
  - `modelo` (`id_modelo`, `marca`, `nombre_modelo`)
  - `sucursal_horario` (`id_horario`, `id_sucursal`, `dia_semana` 1–7, `hora_apertura`, `hora_cierre`, `cerrado`)
  - `traslado` (`id_traslado`, `id_vehiculo`, `id_sucursal_origen`, `id_sucursal_destino`, `id_usuario`, `fecha_salida`, `fecha_llegada`, `estado`)

### Columnas
| Tabla | Cambio |
|---|---|
| `vehiculo` | **+** `id_modelo`, `imagen_url`, `tarifa_dia`, `tarifa_semana`, `tarifa_mes`, `combustible`, `transmision` |
| `vehiculo` | **−** `id_seguro` (el seguro pasa a 1:N; ver abajo) |
| `incidente` | **+** `id_alquiler` (nullable, para ligar multas a un alquiler) |
| `seguro` | Se mantiene 1:N por `seguro.id_vehiculo` |

---

## 2. Decisiones cerradas

- La tarifa vive en **cada vehículo** (`vehiculo.tarifa_dia / tarifa_semana / tarifa_mes`). No hay tabla de tarifas ni tarifa por categoría.
- Las **multas** son un `incidente` con `tipo = "multa"`.
- **Garantía, adelanto y saldo** son `pago` distinguidos por `concepto` / `tipo_pago`.
- Una **factura** respalda varios pagos (`pago.id_factura`).
- El **seguro** es 1:N por vehículo. El frontend no guarda `id_seguro` en el vehículo; lee `seguro[]` filtrando por `id_vehiculo`.
- Cliente empresa (`razon_social`, `nit`): **sin cambios por ahora**.

---

## 3. Valores de dominio acordados

| Campo | Valores |
|---|---|
| `vehiculo.combustible` | `gasolina` \| `diesel` \| `hibrido` \| `electrico` |
| `vehiculo.transmision` | `manual` \| `automatica` |

Pendiente de confirmar por backend (el frontend ya los usa):
- `vehiculo.estado`: el frontend usa al menos `disponible` y `en limpieza`.
- `reserva.canal`: `web`, `telefono`, `mostrador`.
- `reserva.estado`: `pendiente`, `confirmada`, `en curso`, `finalizada`, `cancelada`.

Se recomienda agregar `CHECK` (o `ENUM`) en la base para estos campos.

---

## 4. Qué debe hacer el backend

| # | Tarea | Dónde | Prioridad |
|---|---|---|---|
| 1 | Quitar `vehiculo.id_seguro` del select, del mapeo, del modelo, del schema y de la respuesta de vehículos | `repositories/vehicle_repository.py`, `api/routes/vehicles.py`, `models/vehicle.py`, `schemas/vehicle.py` | Alta |
| 2 | Devolver `seguro[]` por vehículo (join por `seguro.id_vehiculo`) | endpoint `/vehicles` | Alta |
| 3 | Al hacer login, enviar la cookie **`auto-card.role`** con el rol | `/auth/login` | Alta |
| 4 | Validar el rol en **cada endpoint** según la matriz de permisos | todas las rutas | Alta |
| 5 | Garantizar que no haya reservas simultáneas del mismo vehículo (transacción o exclusión) | `reserva` | Alta |
| 6 | Endpoint de traslados (tabla ya lista, falta API) | nuevo | Media |
| 7 | Recuperación de contraseña | `/auth` | Media |
| 8 | Validar dominio de `combustible`, `transmision`, `estado`, `canal` | migración | Baja |

> Si se quitó la columna `vehiculo.id_seguro` de la base y el backend sigue seleccionándola, `/vehicles` falla.

---

## 5. Pendiente de decisión del backend

| Módulo | Estado | Nota |
|---|---|---|
| Bitácora (`audit`) | Sin tabla | Solo lectura; definir estructura y registro |
| Inventario de repuestos (`parts`) | Sin tabla | Existencia, consumo en taller, mínimo para alertas |
| Cierre de caja (`register`) | Sin tabla | Se puede calcular desde `pago` (fecha, sucursal, método) |

Las tres pantallas deben mostrarse con estado **"Pendiente de definición"**, no vacías.

---

## 6. Impacto en el frontend (Fase 3)

| Archivo | Cambio |
|---|---|
| `frontend/app/models/demo.ts` | `VehicleRecord`: quitar `id_seguro`; agregar `combustible`, `transmision`, `seguro[]` |
| `frontend/app/models/vehicle.ts` | `FleetVehicle` / `VehicleInput`: quitar `id_seguro` |
| `frontend/app/services/catalog.service.ts` | Dejar de mapear `id_seguro`; exponer `seguro[]` |
| `frontend/app/services/vehicle.service.ts` | Quitar la validación de `id_seguro` |
| `frontend/app/mocks/catalog.ts` | Quitar `rates` (tarifa en vehículo); agregar `seguro[]` y `transmision` |
| `frontend/components/panel/fleet-form.tsx` | Agregar selector de transmisión |
| `frontend/components/catalog/vehicle-details.tsx` | Mostrar seguro(s) y transmisión |

---

## 7. Fuera de alcance

- `razon_social` / `nit` para cliente empresa.
- Vigencia histórica de sucursales y categorías.
- 2FA.
- Firma con validez legal.
- Licencia extranjera.

---

## 8. Falta en el repositorio

- `docs/esquema_supabase.sql` **no existe todavía**. Es la fuente para la Fase 3 (un tipo TypeScript por tabla).
