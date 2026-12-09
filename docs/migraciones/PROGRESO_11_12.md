# Progreso · módulos 11 y 12

## Fase A · auditoría iniciada

- Rama verificada `feature/notificaciones-reportes`, HEAD `84a60d1`, árbol de trabajo inicialmente limpio y `git diff --check` sin incidencias.
- Creado este archivo de recuperación. Pruebas de aplicación pendientes.
- Siguiente acción: contrastar RF/RD/CU con los documentos y localizar auditoría, exportación, vistas y fuentes SQL existentes.

## Fases B–D · implementación iniciada

- RF005, RF022, RF035–037, RN022 y RD001–010 contrastados en el PDF oficial. CU-125–131 confirman que el dueño consulta, exporta y audita. El Manual agrupa los avisos como acciones de otros casos.
- Auditoría existente confirmada. El esquema de respuesta omitía entidades de 08–10. Existe generador XLSX con celdas de texto. El modo real aún no conectaba el tablero.
- No apareció aplicación Kotlin ni configuración Firebase en archivos versionados. Se prepararán contratos HTTP y adaptador HTTP v1 inyectable, con despacho deshabilitado.
- Siguiente acción: servicios, rutas, cola con lease y consultas de agregación con alcance por sucursal.

## Backend y SQL · primer corte persistido

- Creados schemas, repositorio RPC, servicio de bandeja/alertas, reportes y despachador FCM por inyección HTTP.
- Rutas registradas para bandeja, contador, lectura y reportes, con permisos del servidor.
- Propuestas SQL 12 y 13 guardadas, ambas bloqueadas. Cola con lease, backoff y límites. Agregación distingue cobros, ajustes y garantías y conserva moneda.
- Siguiente acción: programador ejecutable, adaptación de eventos y auditoría, paneles, exportación y pruebas.

## Fases E–G · enlace local y exportación

- Campana y bandeja en la cabecera, tablero con filtros y gráficas, XLSX de las filas visibles y PDF generado en FastAPI. Proxy con rutas cerradas y sesión.
- Auditoría existente conserva su alcance histórico de Administrador. Se incorporaron entidades de 08–10, valores filtrados y consulta por sucursal registrada/entidad/expediente.
- Adaptador FCM HTTP v1 sin conexión, contratos móviles con token Firebase verificado y enlace único, escritor de dispositivos, evaluación de vehículo y eventos de Incidentes e Inventario en SQL bloqueado.
- Comprobación intermedia: 147 pruebas de backend y TypeScript aprobados antes de la última ampliación.
- Pendientes inmediatos: cobertura de regresión, documentación RD, inventario y verificaciones SQL de solo lectura.

## Fases H–I · pruebas, correcciones e inventario

- Pruebas ejecutadas: backend 157, frontend 48, ESLint de aplicación y pruebas y build real aprobaron en el corte de integración. Se conservan las 193 pruebas anteriores.
- Entregables registrados: migraciones 12/13, cuatro verificaciones de solo lectura, arnés 12–13, guías 12/13 e inventario final con los 12 módulos y cinco escenarios.
- Dependencias pendientes: base PostgreSQL sintética, Storage privado, enlace Firebase verificado, fuentes de 04–06 y autoridades/escritores de 07–10. Las pruebas FCM usaron MockTransport; no se enviaron mensajes.
- Siguiente acción: verificación íntegra del último estado y contraste de PDF binario con el lector local.

## Punto de entrega · verificación local completada

- Estado final verificado: `feature/notificaciones-reportes`, HEAD `84a60d1`, staging vacío y cambios locales de esta ejecución. Migraciones 01–04 y 08–11 preservadas.
- 157 pruebas backend + 48 frontend = 205 aprobadas. TypeScript, ESLint de aplicación/pruebas, build de producción en modo real y `git diff --check` aprobados. Un PDF sintético se leyó con pdftotext y conservó el decimal exacto y la condición desconocida.
- Archivos principales: `notification_reports.py`, `notification_report_service.py`, `firebase_identity.py`, `notification_worker.py`, `report_pdf.py`, campana, panel remoto, proxy business, 12/13, verificaciones y guías. Modificados: autorización, esquema/repositorio de auditoría, configuración de ejemplo, menú/cabecera y pruebas. El detalle de paths queda en `git status --short`.
- Sin errores de compilación o pruebas aisladas pendientes. PostgreSQL, RLS efectivo, Storage y envío FCM requieren entorno de ensayo y autorización. No hubo envíos ni SQL remoto.
- Siguiente acción exacta para integración: realizar revisión de contratos 04–06 con sus responsables según INTEGRACION_FINAL.md, preparar PostgreSQL sintético y ejecutar 12_13_concurrencia.sql y los escenarios antes de evaluar la habilitación.
