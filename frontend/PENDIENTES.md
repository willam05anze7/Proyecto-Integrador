# Integración pendiente

El frontend usa datos de demostración por defecto. Los borradores y operaciones de prueba viven en el navegador. Para preparar la revisión local, ejecuta `npm run dev` desde `frontend/` y accede al selector de roles en `/login`.

## Seguridad de permisos

`lib/permissions.ts` es la única fuente de verdad: matriz rol → módulo → `gestiona` | `consulta`. De ahí salen el menú, los botones, `middleware.ts` y las pruebas (Fase 2).

La cookie `auto-card.role` es **solo para la interfaz**. La seguridad real debe validarse en el backend en cada endpoint: el navegador puede falsificar la cookie y las llamadas directas a la API no pasan por el middleware. En modo demo la cookie la escribe `session.service.ts`; en modo real la debe enviar el backend al iniciar sesión.

## Base de datos

| Entidad | Datos del documento que necesitan un esquema confirmado |
| --- | --- |
| Traslados | Vehículo, sucursales de origen y destino, cambio de ubicación y bloqueo de disponibilidad |
| Temporadas | Vigencia, precio positivo y reglas que eviten solapamiento |
| Descuentos | Descuento aplicado, motivo o clase, autorizador y vigencia |
| Bloqueos | Cliente o empresa, motivo y estado que impide reservar |
| Conductores adicionales | Cliente o reserva y licencia con vigencia, incluida la extranjera |
| Repuestos | Existencia, consumo en taller y mínimo para alertas |
| Multas | Vehículo, fecha y hora de la infracción, cliente identificado y cobro |
| Caja | Fecha, empleado, sucursal, consolidación por método, contado y diferencia |
| Documentos | Tipo, vehículo, vencimiento, alerta anticipada y evidencia privada |
| Bitácora | Usuario, fecha y hora, acción, valor anterior y nuevo. Solo lectura |
| Notificaciones | Evento de reserva, atraso o incidente, destinatario y entrega del aviso |

Confirmar nombres, tipos, nulabilidad, relaciones y estados en Supabase antes de crear tipos de tabla. El esquema actual conserva tarifas por placa y el documento requiere tarifas por categoría. El tipo de cliente actual admite `persona` y `empresa` y el documento distingue turista, empresa y local. Los canales actuales son web, teléfono y mostrador. Confirmar fechas de recogida y devolución con hora, relación entre cuenta y cliente, datos de compras de vehículos, garantías, cargos configurables, plazos, actas, facturación consolidada y almacenamiento privado de evidencias.

## Backend

El adaptador reutiliza las rutas existentes de autenticación y listado de vehículos. Hace falta diseñar o conectar los contratos de catálogo público, disponibilidad, detalle y tarifas, reservas y extras, gestión de clientes y perfil, anticipos y demás pagos, recuperación de contraseña y doble autenticación, operación de sucursales, documentos, talleres, incidentes, facturas y reportes. La vista web no sustituye la comprobación de permisos ni la exclusión de reservas simultáneas en el servidor.

La entrega y devolución guardan actas, firmas y fotos de demostración en el navegador. En producción hace falta almacenamiento privado, sincronización y un registro verificable. Los informes de demostración se exportan a Excel (.xlsx) y se pueden imprimir o guardar como PDF desde el navegador.

## Reglas provisionales de demostración

Se configuraron 21 años como edad mínima, 25 % de adelanto, una ventana de 24 horas para pagarlo, y reembolso del adelanto al cancelar con al menos 48 horas de anticipación. Se configuraron 30 minutos de inactividad, 5 intentos fallidos y 15 minutos de bloqueo. Las reglas de producción, los términos, los contactos y las fotos oficiales se confirmarán después de revisar la demo. Las fotos de la flota de demostración se generaron con el generador integrado y muestran una toma de catálogo en estudio de un Suzuki Swift gris, un Hyundai Tucson negro y una Toyota Hilux blanca.


## Cobertura de esta revisión

| Referencia | Qué se puede revisar en la demo |
| --- | --- |
| RF001–RF004 | Roles, registro de cuentas y empleados, configuración básica de sucursales, horarios y categorías, y alta y edición de flota. La recuperación real requiere un servicio. |
| RF005–RF014 | Seguros ya tienen tabla. Documentos adicionales, traslados, historial integral, tarifas por categoría, temporadas, descuentos, bloqueos y conductores adicionales tienen brechas de esquema. Se pueden editar tarifas por placa, extras, datos del cliente y licencia, y consultar el crédito disponible en el esquema actual. |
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
