# Módulo 04 — Gestión de Clientes y Licencias

**Rama:** `feature/clientes`  
**Fecha:** 2026-12-08

---

## Qué se hizo

### 1. Migración SQL (`docs/migraciones/05_clientes.sql`)

- Tres índices en la tabla `cliente`: búsqueda por nombre/apellido, filtro por estado y búsqueda por documento.
- RPC `autoruta_write_customer(p_action, p_actor, p_customer, p_values)` con tres acciones:
  - `edit` — editar datos personales (Administrador o Vendedor).
  - `update_status` — cambiar estado activo/inactivo/bloqueado (solo Administrador).
  - `update_license` — registrar o actualizar licencia (Administrador o Vendedor).
- La RPC valida el rol del actor, bloquea la fila para escritura concurrente segura y registra el evento en `autoruta_audit_event`.
- Solo `service_role` puede ejecutarla; `anon` y `authenticated` no tienen acceso.

### 2. Backend (`backend/app/`)

| Archivo | Qué contiene |
|---|---|
| `models/customer.py` | Dataclass `CustomerRecord` + excepciones `CustomerNotFoundError`, `CustomerValidationError` |
| `schemas/customer.py` | Schemas de entrada/salida: `CustomerResponse`, `CustomerSummary`, `CustomerEditRequest`, `CustomerStatusRequest`, `CustomerLicenseRequest`, `CustomerSelfEditRequest`, `CustomerHistoryResponse`, `EligibilityResult` |
| `repositories/customer_repository.py` | Lectura por ID, listado con búsqueda, escritura via RPC, autoedición directa e historial por relaciones |
| `services/customer_service.py` | Lógica de negocio: edición, cambio de estado, licencia, autoedición, historial y `check_eligibility` |
| `api/customer_dependencies.py` | Dependencias FastAPI: permisos por rol, contexto de errores |
| `api/routes/customers.py` | Rutas registradas en `/api/v1/customers` |
| `services/authorization.py` | Se agregaron los tres permisos del módulo (`customers.read`, `customers.manage`, `customers.status`) |
| `main.py` | Se registró el router de clientes |

---

## Endpoints disponibles

| Método | Ruta | Acceso |
|---|---|---|
| `GET` | `/api/v1/customers` | Admin, Vendedor, Entrega/recepción, Cajero |
| `GET` | `/api/v1/customers/me` | El cliente autenticado |
| `PATCH` | `/api/v1/customers/me` | El cliente autenticado |
| `GET` | `/api/v1/customers/{id}` | Admin, Vendedor, Entrega/recepción, Cajero |
| `PATCH` | `/api/v1/customers/{id}` | Admin y Vendedor |
| `PATCH` | `/api/v1/customers/{id}/status` | Solo Administrador |
| `PATCH` | `/api/v1/customers/{id}/license` | Admin y Vendedor |
| `GET` | `/api/v1/customers/{id}/history` | Admin, Vendedor, Entrega/recepción, Cajero |
| `GET` | `/api/v1/customers/{id}/eligibility` | Admin, Vendedor, Entrega/recepción, Cajero |

### Parámetros del listado (`GET /customers`)
- `q` — búsqueda por nombre, apellido, email o número de documento.
- `estado` — filtro por estado (`activo`, `inactivo`, `bloqueado`).
- `offset` / `limit` — paginación (límite máximo 100).

### Elegibilidad (`GET /customers/{id}/eligibility`)
- Parámetros: `category_id` (int) y `rental_end` (fecha en formato `YYYY-MM-DD`).
- Respuesta: `{ "elegible": true/false, "motivo": "..." }`.
- Valida: cliente activo, edad ≥ 21 años, licencia registrada y vigente hasta `rental_end`.
- La validación de experiencia mínima queda preparada con un `TODO` hasta que se defina cómo se almacena ese dato.

---

## Validaciones implementadas

- Edad mínima de 21 años al editar `fecha_nacimiento` y al verificar elegibilidad.
- Licencia no puede guardarse con `vencimiento_licencia` igual o anterior a hoy.
- El estado solo acepta `activo`, `inactivo` o `bloqueado`.
- El cambio de estado lo puede hacer únicamente el Administrador, tanto en la capa FastAPI como dentro de la RPC en PostgreSQL (doble validación).

---

## Historial del cliente

Se consultan las relaciones existentes sin crear tablas nuevas:

```
cliente → reserva → alquiler → devolucion
                             → contrato
                   → pago    → factura
                   → incidente
```

- Módulos aún no desarrollados (pagos, alquileres, incidentes) devuelven lista vacía hasta que esos módulos estén listos.
- Las garantías tienen un método preparado (`history_guarantees`) marcado con `TODO` para integrar cuando el módulo de pagos esté disponible.

---

## Qué hay que comprobar antes de usar en producción

1. **Ejecutar `05_clientes.sql`** en Supabase (en instancia aislada primero).
2. Verificar que `autoruta_append_audit` existe (depende de la migración `02_seguridad.sql`).
3. Confirmar que el `service_role` tiene permiso de `EXECUTE` en `autoruta_write_customer`.
4. Probar con cuentas sintéticas de cada rol que los permisos se aplican correctamente.
5. Probar `/eligibility` con un cliente sin licencia, con licencia vencida y con licencia vigente.
6. Definir cómo se almacena la experiencia de conducción e integrarla en `check_eligibility`.

---

## Lo que queda pendiente de definir

| Pendiente | Dónde integrarlo |
|---|---|
| Validación de experiencia mínima | `customer_service.check_eligibility` (TODO marcado) |
| Historial de garantías | `customer_repository.history_guarantees` (TODO marcado) |
| Integración real de pagos/alquileres/incidentes en historial | Automática cuando esos módulos estén en Supabase |
