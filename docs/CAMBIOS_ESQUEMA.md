# Cambios de esquema y tareas de backend

- **Fecha:** 2026-12-07
- **Rama:** `feature/tipos-y-servicios`
- **Alcance:** documentación de la Fase 3: tipos por tabla, servicios, mocks, pantallas pendientes y recuperación de contraseña. El script real está en `docs/esquema_supabase.sql`.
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
| `vehiculo` | **+** `id_modelo`, `imagen_url`, `tarifa_dia`, `tarifa_semana`, `tarifa_mes`, `tipo_combustible`, `transmision` |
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
| `vehiculo.tipo_combustible` | `gasolina` \| `diesel` \| `hibrido` \| `electrico` |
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
| 8 | Validar dominio de `tipo_combustible`, `transmision`, `estado`, `canal` | migración | Baja |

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

## 6. Estado del frontend (Fase 3)

| Archivo | Cambio realizado |
|---|---|
| `frontend/app/models/schema.ts` | **Nuevo.** Un tipo por cada una de las 24 tablas de `docs/esquema_supabase.sql`. |
| `frontend/app/models/demo.ts` | Alias a los tipos de tabla y vistas `ReservationView`, `IncidentView`, `MaintenanceView` (agregan solo `placa`). |
| `frontend/app/models/vehicle.ts` | `FleetVehicle` / `VehicleInput` con `id_vehiculo`, tarifas, `tipo_combustible`, `transmision` y `seguro[]`; sin `id_seguro`. |
| `frontend/app/services/catalog.service.ts` | `CatalogVehicle` expone `model`, `branch`, `category`, `accessories` y `seguro[]`; las tarifas salen del vehículo. |
| `frontend/app/services/vehicle.service.ts` | Valida `id_vehiculo`, tarifas, `tipo_combustible` y `transmision`; ya no valida `id_seguro`. |
| `frontend/app/services/rental.service.ts` | Reservas por `id_vehiculo` con `fecha_inicio` / `fecha_fin`; pagos sin `id_usuario` y con `id_factura: null`. |
| `frontend/app/services/finance.service.ts` | La factura actualiza `pago.id_factura`; cuentas por cobrar sin `companies`. |
| `frontend/app/services/handover.service.ts` | Contrato con `terminos_aceptados`; devolución con `cargos_adicionales`. |
| `frontend/app/services/workshop.service.ts` | Mantenimiento por `id_vehiculo` y vista con `placa`; sin `observaciones`. |
| `frontend/app/mocks/catalog.ts` | Sucursales con `horario_atencion`, 14 filas de `sucursal_horario`, categorías con `experiencia_minima_anos`, modelos con `nombre_modelo`, vehículos con tarifas y `seguro[]`. |
| `frontend/app/mocks/operations.ts` | Clientes con `nombre` / `apellido`, reservas con `id_vehiculo` / `fecha_inicio` / `fecha_fin`, pagos con `id_factura`. |
| `frontend/components/panel/fleet-form.tsx` | Selectores de combustible y transmisión; tarifas por día, semana y mes. |
| `frontend/components/catalog/vehicle-details.tsx` | Muestra combustible, transmisión, tarifas y seguros. |
| `frontend/components/panel/configuration.tsx` | Sucursal con `horario_atencion`; horarios por `dia_semana` 1–7; extras con `costo_unitario`; temporadas y teléfonos de sucursal con alta, edición y baja. |
| `frontend/app/services/configuration.service.ts` | CRUD de configuración, temporadas y teléfonos; `findSeasonForDate` resuelve la temporada de la fecha de recogida. |
| `frontend/app/services/vehicle-extras.service.ts` | **Nuevo.** Seguros y accesorios por vehículo persistidos en `localStorage`. |
| `frontend/app/services/transfer.service.ts` | **Nuevo.** Alta de traslados, validación de sucursales y cierre con cambio de sucursal del vehículo. |
| `frontend/components/panel/fleet-details.tsx` | **Nuevo.** Alta y baja de seguros y accesorios desde el detalle del vehículo. |
| `frontend/components/panel/transfers.tsx` | **Nuevo.** Registro de traslados y confirmación de llegada. |
| `frontend/components/reservation/booking.tsx` y `my-bookings.tsx` | Aplican la temporada vigente al presupuesto y guardan `id_temporada`. |
| `frontend/lib/quotation.ts` | `seasonPercent` calcula el recargo de temporada sobre la tarifa base. |
| `frontend/components/layout/recover.tsx` y `app/(auth)/recuperar/page.tsx` | **Nuevos.** Recuperación de contraseña en modo demo, enlazada desde `/login`. |
| `frontend/components/panel/panel.tsx` | `parts`, `register` y `audit` muestran “Pendiente de definición”. |

Las claves de `localStorage` se migraron a `auto-card.v2.*` para no reutilizar datos guardados con el esquema anterior. La última tanda añade `auto-card.v2.insurance`, `auto-card.v2.accessories`, `auto-card.v2.transfers`, `auto-card.v2.configuration.seasons` y `auto-card.v2.configuration.phones`.

### Última tanda de cierre

Se completaron las pantallas de tablas que ya existían pero no tenían interfaz:

- **Seguros y accesorios:** visibles y editables en el detalle de cada vehículo (`fleet`).
- **Teléfonos de sucursal:** alta, edición y baja en `branches`.
- **Temporadas:** alta, edición y baja en `pricing`; la reserva calcula el recargo con `seasonPercent` y guarda `id_temporada`.
- **Traslados:** alta desde `fleet`; al confirmar la llegada el vehículo cambia de sucursal y vuelve a `disponible`.

No se añadieron módulos nuevos a la matriz de permisos: seguros y accesorios usan `fleet`, teléfonos usan `branches`, temporadas usan `pricing` y traslados usan la acción `transfer` de `fleet`.

---

## 7. Contratos que el backend debe respetar

- `vehiculo`: `id_vehiculo`, `id_modelo`, `id_sucursal`, `id_categoria`, `placa`, `tarifa_dia`, `tarifa_semana`, `tarifa_mes`, `tipo_combustible`, `transmision`, `imagen_url`; **sin `id_seguro`**.
- `seguro`: se envía como arreglo `seguro[]` por vehículo (join por `seguro.id_vehiculo`).
- `reserva`: `id_vehiculo`, `fecha_inicio`, `fecha_fin`, `id_temporada`, `descuento`; **sin `placa` ni `id_categoria`**. La aceptación de términos vive en `contrato.terminos_aceptados`.
- `pago`: **sin `id_usuario`**; la factura se enlaza con `pago.id_factura`.
- `cliente`: `nombre` / `apellido` (no `nombres` / `apellido_paterno`).
- `categoria.experiencia_minima_anos` (no `experiencia_requerida`).
- `modelo.nombre_modelo` (no `nombre`).
- `extra.costo_unitario` (no `precio`).
- `sucursal_horario.dia_semana` 1–7 (no `dia_inicio` / `dia_fin`).
- `sucursal.telefono` no existe; los teléfonos van en `sucursal_telefono`.
- `mantenimiento.id_vehiculo` (no `placa`); sin `observaciones`.
- `devolucion.cargos_adicionales` guarda el total; el detalle se muestra en la interfaz.
- `POST /auth/recover` recibe `{ identifier }` para la recuperación real. En modo demo no se envía correo.

---

## 8. Fuera de alcance

- `razon_social` / `nit` para cliente empresa.
- Vigencia histórica de sucursales y categorías.
- 2FA.
- Firma con validez legal.
- Licencia extranjera.

---

## 9. Estado del repositorio

- `docs/esquema_supabase.sql` **existe** y es la fuente de los 24 tipos de tabla.
- `frontend/app/models/schema.ts` contiene un tipo por tabla, sin campos ni tablas extra.
- Las pantallas `parts`, `register` y `audit` muestran “Pendiente de definición”.
- La recuperación de contraseña está disponible en `/recuperar` (modo demo).
- Seguros, accesorios, teléfonos de sucursal, temporadas y traslados ya tienen interfaz y pruebas locales.
