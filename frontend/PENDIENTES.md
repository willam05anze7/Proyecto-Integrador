# Integración pendiente

El frontend usa datos de demostración por defecto. Los borradores y operaciones de prueba viven en el navegador. Para preparar la revisión local, ejecuta `npm run dev` desde `frontend/` y accede al selector de roles en `/login`.

## Seguridad de permisos

`lib/permissions.ts` es la única fuente de verdad: matriz rol → módulo → `gestiona` | `consulta`. De ahí salen el menú, los botones, `middleware.ts` y las pruebas (Fase 2).

La cookie `auto-card.role` es **solo para la interfaz**. La seguridad real debe validarse en el backend en cada endpoint: el navegador puede falsificar la cookie y las llamadas directas a la API no pasan por el middleware. En modo demo la cookie la escribe `session.service.ts`; en modo real la debe enviar el backend al iniciar sesión.

## Base de datos

El esquema real está en `docs/esquema_supabase.sql` (**24 tablas**). `frontend/app/models/schema.ts` contiene un tipo por tabla y no agrega campos ni tablas extra.

Decisiones cerradas en la Fase 3:

- Las tarifas viven en cada `vehiculo` (`tarifa_dia`, `tarifa_semana`, `tarifa_mes`). No hay tabla de tarifas ni tarifa por categoría.
- `seguro` es 1:N por `seguro.id_vehiculo`; `vehiculo` ya no tiene `id_seguro`.
- Las multas son un `incidente` con `tipo = "multa"`.
- Garantía, adelanto y saldo son `pago` según `concepto` / `tipo_pago`.
- Una factura respalda varios pagos (`pago.id_factura`); `factura` no tiene `id_pago`.
- Traslados y temporadas ya tienen tabla (`traslado`, `temporada`).

Sigue sin tabla en el esquema:

| Entidad | Qué falta definir |
| --- | --- |
| Repuestos (`parts`) | Existencia, consumo en taller y mínimo para alertas |
| Bitácora (`audit`) | Usuario, fecha y hora, acción, valor anterior y nuevo. Solo lectura |
| Caja (`register`) | Fecha, empleado, sucursal, consolidación por método, contado y diferencia |
| Documentos | Tipo, vehículo, vencimiento, alerta anticipada y evidencia privada |
| Notificaciones | Evento, destinatario y entrega del aviso |
| Conductores adicionales | Cliente o reserva y licencia con vigencia |
| Bloqueos de cliente | Cliente o empresa, motivo y estado que impide reservar |
| Cliente empresa | `razon_social` / `nit` quedan fuera de alcance por ahora |

`parts`, `register` y `audit` se muestran en el panel con estado **“Pendiente de definición”**.

## Backend

El adaptador reutiliza las rutas existentes de autenticación y listado de vehículos. Contratos que el backend debe respetar:

- `vehiculo`: `id_vehiculo`, tarifas, `tipo_combustible`, `transmision`, `imagen_url`; **sin `id_seguro`**.
- `seguro[]` por vehículo (join por `seguro.id_vehiculo`).
- `reserva`: `id_vehiculo`, `fecha_inicio`, `fecha_fin`, `id_temporada`, `descuento`; sin `placa` ni `id_categoria`. `terminos_aceptados` vive en `contrato`.
- `pago` sin `id_usuario`; `factura` se enlaza con `pago.id_factura`.
- `cliente.nombre` / `cliente.apellido`; `categoria.experiencia_minima_anos`; `modelo.nombre_modelo`; `extra.costo_unitario`.
- `sucursal_horario.dia_semana` 1–7; `sucursal.telefono` no existe (va en `sucursal_telefono`).
- `mantenimiento.id_vehiculo`; `devolucion.cargos_adicionales`.
- `POST /auth/recover` con `{ identifier }` para la recuperación real. En modo demo la pantalla `/recuperar` no envía correo.

Además falta diseñar o conectar: catálogo público, disponibilidad, detalle y tarifas, reservas y extras, gestión de clientes y perfil, anticipos y demás pagos, doble autenticación, operación de sucursales, documentos, talleres, incidentes, facturas y reportes. La vista web no sustituye la comprobación de permisos ni la exclusión de reservas simultáneas en el servidor.

## Última tanda de cierre del frontend

Estas pantallas ya tienen interfaz y persisten en `localStorage` mientras `NEXT_PUBLIC_USE_MOCKS` no sea `"false"`. El backend debe exponer el CRUD equivalente:

| Tabla | Pantalla | Clave local | Endpoints esperados |
| --- | --- | --- | --- |
| `seguro` | Flota → detalle del vehículo | `auto-card.v2.insurance` | `GET/POST /vehicles/{id}/insurance`, `DELETE /insurance/{id}` |
| `vehiculo_accesorio` | Flota → detalle del vehículo | `auto-card.v2.accessories` | `GET/POST /vehicles/{id}/accessories`, `DELETE /accessories/{id}` |
| `sucursal_telefono` | Sucursales y categorías | `auto-card.v2.configuration.phones` | `GET/POST/PATCH/DELETE /branches/{id}/phones` |
| `temporada` | Tarifas y extras | `auto-card.v2.configuration.seasons` | `GET/POST/PATCH/DELETE /seasons` |
| `traslado` | Flota → traslados | `auto-card.v2.transfers` | `GET/POST /transfers`, `PATCH /transfers/{id}/complete` |

Reglas que el backend debe replicar: una temporada no puede tener fecha final anterior al inicio ni porcentaje negativo; el teléfono no puede estar vacío; un traslado exige sucursal de origen distinta del destino, fecha de salida y un vehículo que no esté ya `en_traslado`. Al completar el traslado, el vehículo cambia a la sucursal destino y vuelve a `disponible`.


La entrega y devolución guardan actas, firmas y fotos de demostración en el navegador. En producción hace falta almacenamiento privado, sincronización y un registro verificable. Los informes de demostración se exportan a Excel (.xlsx) y se pueden imprimir o guardar como PDF desde el navegador.

## Reglas provisionales de demostración

Se configuraron 21 años como edad mínima, 25 % de adelanto, una ventana de 24 horas para pagarlo, y reembolso del adelanto al cancelar con al menos 48 horas de anticipación. Se configuraron 30 minutos de inactividad, 5 intentos fallidos y 15 minutos de bloqueo. Las reglas de producción, los términos, los contactos y las fotos oficiales se confirmarán después de revisar la demo. Las fotos de la flota de demostración se generaron con el generador integrado y muestran una toma de catálogo en estudio de un Suzuki Swift gris, un Hyundai Tucson negro y una Toyota Hilux blanca.


## Cobertura de esta revisión

| Referencia | Qué se puede revisar en la demo |
| --- | --- |
| RF001–RF004 | Roles, registro de cuentas y empleados, configuración de sucursales, horarios por día y categorías, y alta y edición de flota con tarifas por vehículo. La pantalla `/recuperar` funciona en modo demo; el envío real requiere el servicio de correo. |
| RF005–RF014 | Seguros, accesorios, teléfonos de sucursal, traslados y temporadas se administran desde el panel con datos locales. Documentos adicionales, historial integral, descuentos con autorización, bloqueos y conductores adicionales siguen sin estructura. Se pueden editar tarifas por vehículo, extras, datos del cliente y licencia, y consultar el crédito disponible. |
| RF015–RF019 | Catálogo y búsqueda pública, reserva, desglose, adelanto, vencimiento demo, modificación, extensión, cancelación y reemplazo de la misma categoría. El reembolso se estima y los avisos se integrarán después. |
| RF020–RF025 | Entrega y devolución locales con evidencia, firma, alertas, cálculo de cargos y cola de limpieza. Se registran pagos y garantías; queda pendiente el reintegro real detallado y el contrato formal. |
| RF026–RF028 | Factura individual de demostración y saldos por cobrar. Pendientes facturación consolidada, bloqueo por mora y cierre de caja. |
| RF029–RF035 | Programación e historial básico de mantenimiento y reporte de incidentes con evidencia local. Faltan inventario, seguimiento completo de taller e incidentes, multas y envío de avisos. |
| RF036–RF037 | Vista de bitácora reservada al dueño y reportes locales con Excel e impresión a PDF. La bitácora persistente y verificable queda pendiente. |
| RD001–RD010 | Ingresos y garantías separados, comparación de ingresos con el mes anterior, alquileres activos, flota por estado, atrasos, saldos, ranking de vehículos, ocupación, clientes, mantenimiento y resumen financiero. Pendientes datos históricos para comparar todos los indicadores, ventas por temporada, pérdidas, desempeño por empleado y sucursal y tiempo en taller. |
| RNF005–RNF007 | Inactividad, bloqueo y doble autenticación simulados. La verificación, privacidad y trazabilidad requieren controles en el servidor. |
| RNF010–RNF015 | ES/EN, temas, interfaz adaptable, borradores locales, cargos configurables, formato UTC−4 y bolivianos, y reintentos ante errores. Quedan pendientes la sincronización real, la vigencia histórica de configuraciones, las pruebas de accesibilidad y navegadores, y la verificación del tiempo de entrega. |
| RNF001–RNF004, RNF008–RNF009, RNF016–RNF018 | Infraestructura, concurrencia entre usuarios, disponibilidad, rendimiento medido, respaldo, conservación, escalabilidad e integraciones reales quedan por verificar cuando exista una API operativa. |

La captura confirma Administrador, Cajero y Vendedor. En la demo, Administrador se corresponde con Dueño, Cajero con Cobros y Vendedor con Mostrador. Entrega y recepción, Mantenimiento y Cliente se añaden únicamente para la revisión local.

Los valores de devolución se pueden ajustar desde Tarifas y extras en el panel de Administrador. Los iniciales son una hora de tolerancia, Bs. 35 por hora adicional, 200 km por día, Bs. 1,50 por kilómetro extra, Bs. 5 por punto de combustible faltante y Bs. 80 por limpieza.
