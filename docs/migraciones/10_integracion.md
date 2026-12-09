# AutoRuta · Mantenimiento y talleres

## Alcance y fuentes

RF029, RF030, RF031, RN021, RN022 y CU-097–CU-113. El Manual Técnico usa «Módulo 7» para este grupo. En el repositorio corresponde al módulo 09 y a la migración 10. La figura 2.44 usa programado, vencido y realizado. El ingreso efectivo es un hito con fecha; «en taller» es estado del vehículo. Urgencia es una condición de bloqueo independiente del tipo preventivo o correctivo. Los históricos conservan datos desconocidos. La reposición no documentada, baja lógica de taller, pago a proveedores y envío de notificaciones quedan fuera del flujo actual.

| Regla o caso | Implementación local | Verificación |
| --- | --- | --- |
| RF029, CU-097–100 | Tabla existente `taller`, inventario por sucursal, descuento bloqueado y consulta de stock bajo. Panel Taller y Repuestos. | Permisos aislados. Stock concurrente pendiente en PostgreSQL. |
| RF030, RN022, CU-101–102 | Programación por fecha y objetivo de kilometraje. La fuente del último servicio de aceite calcula vencimiento a 5.000 km y alerta a 4.500 km. Sin hito verificado se devuelve desconocido. | `test_oil_threshold_and_missing_history`. |
| RF031, RN021, CU-103–109 | Ingreso con autorización y lista de reservas verificadas; finalización con costo, kilometraje, resultado; liberación separada cuando falta aptitud. | Exactitud/permiso/fitness aislados. Carrera contra Entrega pendiente en PostgreSQL. |
| CU-110–113 | Historial por vehículo y observaciones de mantenimiento. | Consultas preparadas. Fotos de revisión de mantenimiento pendientes de una asociación propia y permisos CU-111. |

## API, capas y permisos

`WorkshopIncidentService` valida el alcance de sesión, invoca un repositorio RPC y centraliza la proyección de aptitud en `VehicleFitnessService`. `MaintenancePolicy` formula la regla verificada de aceite. Los schemas prohíben campos de actor enviados por el navegador y los costos viajan como `Decimal`, `NUMERIC` y cadenas JSON.

| Ruta bajo /api/v1 | Métodos y permisos |
| --- | --- |
| /workshops y /workshops/{id} | GET para Administrador y Mantenimiento. POST y PATCH para Administrador. Taller histórico sin ámbito revisado es de consulta. |
| /maintenances y /maintenances/{id} | GET para Administrador y Mantenimiento. POST y PATCH para Mantenimiento. |
| /maintenances/{id}/start, /complete y /release | POST para Mantenimiento. |
| /vehicles/{id}/maintenances y /oil-service | GET para Administrador y Mantenimiento. |
| /vehicles/{id}/fitness | GET para Administrador, Mantenimiento y Entrega. |
| /workshop-parts y /workshop-parts/{id}/use | GET para Administrador y Mantenimiento. Alta y descuento para Mantenimiento. |

El proxy Next.js usa sesión y orígenes restringidos, valida métodos y tamaños y conserva la respuesta no disponible. Los paneles usan el modo demo únicamente cuando la configuración lo indica. Reintentar conserva el identificador y la intención en memoria mientras la pantalla permanece abierta.

## Persistencia y orden de instalación

La [migración 10 bloqueada](10_mantenimiento_talleres.sql) reutiliza PK, FK y secuencias; amplía taller y mantenimiento, añade inventario, reservas afectadas y una tabla compartida de comprobantes idempotentes. Registra auditoría en la transacción y conserva las reglas de auditoría anteriores. Habilita RLS y revoca acceso directo a las tablas de la propuesta. Conciliar primero consumidores históricos antes de aplicar esos permisos en una copia autorizada.

El núcleo 10 depende de 01–04 y de las relaciones base de alquiler y reserva. Puede instalarse técnicamente antes de Entrega porque la dependencia de limpieza se consulta condicionalmente. El núcleo 11 usa 10. Las autoridades de Reservas, Entrega, Incidentes y Finanzas pueden consumir el núcleo cuando existan, sin alterar 08 ni 09. Coordinar 05–07 y las APIs autorizadas antes de habilitar escritor alguno. Ejecutar la [verificación previa](verificaciones/10_verificacion_previa.sql) antes de instalar y la [verificación posterior](verificaciones/10_verificacion_posterior.sql) después. Los archivos de despliegue conservan una excepción inicial.

### Aptitud y concurrencia

La proyección SQL lee urgencias, estado de taller, revisión técnica de Flota, traslados incompatibles, alquileres que carecen de devolución y limpieza pendiente cuando existe la tabla del módulo 07. Seguro obligatorio requiere prueba expresa. Estado o historial desconocidos producen una evaluación no verificable. Una condición negativa prevalece sobre otras desconocidas. `HandoverAdapters.fitness` combina esta proyección con el contrato existente de Entrega, que además exige rastreador. El disparador en vehículo impide transicionar a alquilado desde taller o con urgencia pendiente bajo el mismo bloqueo. Reservas debe consumir la proyección en el camino de confirmación y adquisición de la fila de vehículo.

El escritor bloquea vehículo, reservas y alquileres antes del mantenimiento y dependencias. La programación y corrección administrativa pueden preparar un mantenimiento sin forzar su inicio. `autoruta_workshop_entry_authoritative(actor,branch,maintenance,authorization)` debe acreditar vigencia y uso de la autorización, ausencia de alquiler o traslado incompatible y lista completa de reservas afectadas. SQL contrasta incompatibilidades conocidas y almacena los identificadores sin cancelar ni reasignar reservas. La finalización persiste el trabajo aunque siga pendiente la disponibilidad. La liberación exige todas las comprobaciones positivas. Ambas operaciones dependen de la misma proyección.

### Activación y pendientes

`AUTORUTA_MAINTENANCE_WRITES_ENABLED=false` y auditoría activa son condiciones de escritura. La bandera no suministra las autoridades. La póliza obligatoria, condiciones de alquiler y traslado completas, limpieza e incidentes deben proceder de `autoruta_vehicle_fitness_authoritative(integer)`. Para aceite se requiere `autoruta_verified_oil_service(integer)` respaldada por un hito de servicio, nunca por el último mantenimiento genérico. Tarifas aporta solo políticas autorizadas adicionales. Flota conserva identidad, seguros, documentación y estado. Notificaciones podrá consultar urgencias, stock bajo y reservas afectadas. Reportes dispone del costo y tiempo de taller desde las fechas efectivas. Falta probar actores, permisos, RLS, revisiones y carreras del [protocolo local](pruebas/10_11_concurrencia.md).

## Matriz de estado y criterios de aceptación

| Flujo | Lógica y persistencia propuestas | API y panel | Autorización/auditoría | Verificación pendiente |
| --- | --- | --- | --- | --- |
| Talleres e inventario | Altas, edición de taller, uso y mínimo. | Conectados. | Acciones diferenciadas; auditoría en RPC. | Instalar copia sintética, confirmar ACL, escrituras y stock concurrente. |
| Programación e historial | Fechas, objetivo, urgencia y costo trazable. | Conectados; historial por vehículo. | Sucursal, revisión, clave e intención; auditoría. | Confirmar esquema, roles y validez de historial. |
| Inicio y liberación | Escritores atómicos con controles. | Conectados; 503 si falta autoridad. | Revalidación bajo bloqueo. | Implementar autoridad y probar carreras en PostgreSQL. |
| Próxima revisión y observaciones | Consulta RN022 y resultado operativo. | Conectados; kilometraje desconocido explícito. | Consulta restringida. | Acreditar último cambio, política de fechas adicionales y fotos de revisión. |

La autenticación, el enrutado y los cálculos se verifican en suites aisladas. La funcionalidad real y la persistencia no se ejercitaron en una integración con PostgreSQL.
