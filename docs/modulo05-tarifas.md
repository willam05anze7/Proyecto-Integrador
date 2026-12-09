# Módulo 05 — Tarifas, temporadas y descuentos

## Alcance e instalación

La API y el panel se implementan en `feature/tarifas`. El esquema oficial previo tiene precios en `vehiculo` (por vehículo), temporadas en `temporada` y extras en `extra`, pero no precios por categoría, planes de kilometraje ni autorización persistente de descuentos.

`docs/migraciones/06_tarifas.sql` agrega tarifas por categoría, planes de kilometraje, reglas de descuento y solicitudes de autorización. Conserva las tablas existentes de temporadas y extras. **El script no se ejecutó en Supabase.** Revísalo y pruébalo en una instancia aislada antes de coordinar su aplicación. Las cotizaciones reales requieren instalar la migración y configurar una tarifa para cada categoría; no se inventan tarifas de migración a partir de los precios históricos por vehículo.

Para habilitar escrituras del módulo, configura `AUTORUTA_PRICING_WRITES_ENABLED=true` solo después de instalar y verificar la migración y mantener activa la bitácora (`AUTORUTA_AUDIT_ENABLED=true`). Las escrituras de configuración se rechazan con 503 mientras una de esas condiciones no se cumpla.

## Cálculo de cotización

- Usa la tarifa de la categoría del vehículo, nunca un importe escrito en el componente.
- Cuenta días facturables redondeando hacia arriba las horas parciales. La tarifa semanal equivale a 7 días y la mensual a 30. Un cálculo de programación dinámica escoge la combinación de períodos de menor costo entre las tarifas diaria, semanal y mensual configuradas.
- Aplica el incremento de la temporada que contiene la fecha de recogida, sobre el subtotal de la tarifa base. Rechaza la cotización si encuentra temporadas superpuestas.
- Reutiliza el costo unitario de cada extra por unidad reservada. Un plan de kilometraje cobra su tarifa diaria por cada día facturable e incluye los kilómetros diarios multiplicados por esos días; el exceso estimado se cobra por kilómetro.
- La cotización conserva su precisión y redondeo existentes para el total. La garantía se informa por separado. El adelanto es el 30 % exacto del total conforme a RN006. El precio pactado y la política de redondeo para su acreditación requieren el expediente persistido de Reservas.
- El fingerprint de una cotización vincula vehículo, fechas, extras, plan de kilometraje y subtotal a una solicitud de descuento. Si cambia cualquiera de esos datos, se requiere una autorización nueva.

## Descuentos y roles

| Rol | Lectura/cotización | Descuento directo | Autorización |
| --- | --- | --- | --- |
| Administrador | Sí | Puede aplicar una regla o porcentaje de hasta 100% | Aprueba o rechaza solicitudes |
| Cajero | Sí | Hasta 10% | Solicita aprobación por encima de 10% |
| Vendedor | Sí | Ninguno | Puede solicitar aprobación; el backend exige aprobación vigente, solicitante original y cotización idéntica |
| Otros roles | Sin acceso al módulo | Ninguno | Ninguna |

La matriz de la interfaz solo controla visibilidad. FastAPI vuelve a comprobar el perfil activo y las capacidades; las RPC validan al actor administrativo o solicitante otra vez en PostgreSQL.

## API FastAPI

Prefijo: `/api/v1/pricing`. El proxy de Next.js está en `/api/pricing`. Los cambios requieren sesión, origen web válido, permiso específico, bitácora y bandera de escrituras.

| Método | Ruta | Permiso / uso |
| --- | --- | --- |
| `GET` | `/options` | Público. Categorías con sus tarifas, extras y planes activos para catálogo/reserva. |
| `GET` | `/rates/categories` | Personal con lectura. |
| `PUT`, `DELETE` | `/rates/categories/{category_id}` | Administrador: guardar o retirar tarifa diaria/semanal/mensual. |
| `GET`, `POST` | `/seasons` | Lectura; creación solo administrador. |
| `PATCH`, `DELETE` | `/seasons/{season_id}` | Administrador. No permite temporadas superpuestas. |
| `GET`, `POST` | `/extras` | Lectura; creación solo administrador. |
| `PATCH`, `DELETE` | `/extras/{extra_id}` | Administrador; la clave foránea impide quitar extras ya usados en reservas. |
| `GET`, `POST` | `/mileage-plans` | Lectura; creación solo administrador. |
| `PATCH`, `DELETE` | `/mileage-plans/{plan_id}` | Administrador. |
| `GET`, `POST` | `/discounts` | Lectura; gestión de reglas solo administrador. |
| `PATCH`, `DELETE` | `/discounts/{discount_id}` | Administrador. |
| `POST` | `/quote` | Público, sin descuentos. Preparado para consulta desde reserva. |
| `POST` | `/quote/staff` | Personal autorizado; aplica límites de descuento por rol. |
| `GET`, `POST` | `/discount-requests` | Personal con lectura; vendedor/cajero pueden solicitar aprobación. |
| `PATCH` | `/discount-requests/{request_id}` | Solo administrador; `{ "aprobada": true/false }`. |

`POST /quote` recibe `id_vehiculo`, `fecha_inicio`, `fecha_fin`, `extras` (`id_extra`, `cantidad`), `id_plan_kilometraje` opcional y `kilometros_estimados`. Responde con días, tarifa base, temporada, extras, kilometraje, descuento, subtotal, total, garantía, adelanto y desglose. `/quote/staff` acepta además `descuento_porcentaje`, `id_regla_descuento` o `id_solicitud_descuento`, según corresponda.

`POST /discount-requests` recibe los campos de cotización, `porcentaje` y `motivo`. La respuesta contiene el ID, porcentaje y estado `pendiente`. No crea ni modifica una reserva.

## Verificación y límites

Se añaden pruebas unitarias de selección de tarifa, incremento estacional, cálculo exacto de extras/kilometraje, precisión decimal, límites del cajero, autorización ligada a la cotización y control de roles. También se mantienen contratos del frontend para proxy, tema y navegación.

El módulo devuelve errores explícitos si no encuentra tarifa de categoría, temporada/extras se solapan o una cotización deja de coincidir con una autorización. La persistencia de reservas y el cobro no se habilitan aquí; el servicio de cotización queda disponible para que el módulo de reservas lo consuma.
