# AutoRuta · Incidentes, daños y multas

## Alcance y trazabilidad

RF032–RF034, RN023–RN024 y CU-114–CU-124. El Manual Técnico agrupa los casos en «Módulo 8». El repositorio reserva el módulo 10 y la migración 11. Figuras 2.18 y 2.43 distinguen incidente, accidente, resolución, fotografía y multa. El incidente transita de abierto a cerrado tras registrar una resolución. El esquema histórico representa multa e incidente en la misma tabla; se conserva esa tabla con metadatos y orígenes diferenciados. El alquiler existente permite reportar durante el uso sin inventar una devolución.

| Regla o CU | Código y resultado local | Verificación |
| --- | --- | --- |
| RF032, CU-114–117 | Registro con tipo oficial, alquiler, fecha efectiva, ubicación y descripción. Cliente sobre su alquiler o Vendedor. Fotos con metadatos privados y acceso autorizado. | Permisos, sesión, archivo inválido e idempotencia de intención aislados. Storage y PostgreSQL pendientes. |
| RF033, RN024, CU-118–121 | Seguimiento y cierre por Administrador. Vinculación a reparación correctiva del mismo vehículo. `IncidentAssessment` distingue cobertura y exclusión acreditada. La RPC exige una determinación autorizada para publicar un cargo. | Responsabilidad sin fuente probada en aislamiento; contratos persistidos pendientes. |
| RF034, RN023, CU-122–124 | Cajero o Administrador registra multa. La autoridad financiera futura atribuye según instante de infracción. Ante datos incompletos se conserva la multa con atribución pendiente; la diferencia administrativa requiere política del dueño. | Casos de intervalo y ambigüedad aislados. Escritor de cobro pertenece a Finanzas. |

RN024 exige acreditar licencia vencida, alcohol o conductor no registrado antes de aplicar exclusión. El costo de reparación y la pérdida de ingreso necesitan referencias y versión autorizadas. Un cargo pendiente conserva importe nulo. El monto de la multa documentado no equivale al cargo confirmado. Ni el cierre operacional ni la finalización de un trabajo generan un cobro, una factura o una deducción.

## API, permisos y frontend

| Ruta bajo /api/v1 | Métodos y alcance |
| --- | --- |
| /incidents y /incidents/{id} | GET por sucursal para Administrador y Mantenimiento; Vendedor limitado a sus reportes; Cajero a multas. POST para Vendedor y cliente dueño del expediente autenticado. PATCH para Administrador. |
| /incidents/fines | POST para Cajero y Administrador. |
| /incidents/{id}/resolve | POST para Administrador, revisión vigente y determinación registrada. |
| /incidents/{id}/charges | GET para Administrador y Cajero dentro de su alcance. POST para Administrador y autorización vigente. |
| /incidents/{id}/evidence | GET para Administrador y Vendedor en sus reportes. POST de fotografía para reportante autorizado. |
| /incidents/{id}/evidence/{uuid}/access | GET para lector autorizado; URL temporal de 60 segundos. |
| /vehicles/{id}/incidents y /rentals/{id}/incidents | GET paginado con el mismo ámbito de consulta. |

Los paneles existentes usan `RemoteIncidents` y `remote-workshop.service.ts` en modo real. Se integró el formulario web del cliente en Mis reservas con validación del alquiler desde el servidor, independiente del futuro listado de Reservas. Los resultados no dependen de datos demo. Una escritura incierta conserva la clave mientras permanece la pantalla. La integración móvil Firebase/Kotlin sigue pendiente del canal de identidad y contrato aprobado.

## Persistencia, RPC y evidencias

La [migración 11 bloqueada](11_incidentes_danos_multas.sql) amplía `incidente` y crea seguimiento append-only, referencia única de multa, origen económico UUID y metadatos de evidencia, con RLS y sin acceso directo desde el navegador. Reutiliza la tabla de intenciones del módulo 09 para empleados. La intención de cliente queda ligada al incidente propio con huella y comprobante original; el identificador del cliente no se confunde con el de empleado.

El escritor bloquea vehículo, reservas, alquileres, incidente y sus dependencias. Revalida alcance, revisión y estado. La llamada de auditoría es atómica con la mutación, sin contenido de fotos ni documentos. Se conserva historial anterior y se dejan sin clasificación los registros incompletos.

`IncidentEvidenceService` reutiliza validación real de imagen y el bucket privado configurado para evidencias operativas, con prefijo propio por incidente. Limita a JPEG, PNG o WebP de hasta 5 MiB y comprueba firma, decodificación, píxeles y hash. La operación consulta permisos antes de escribir en Storage y registra metadatos y auditoría en PostgreSQL posteriormente. Cada intento usa un objeto distinto; se compensa un rechazo confirmado y se conserva el objeto de resultado incierto. Falta aprobar retención, conciliación de huérfanos y formatos documentales. La configuración mantiene desactivada la evidencia y no se creó ni usó un bucket remoto.

## Integración y condiciones

- **Mantenimiento y Flota.** Se vincula mantenimiento correctivo de la misma sucursal y vehículo. Para atribuir costo en Reportes o Finanzas, usar esa referencia como origen y evitar sumar el mismo gasto de reparación dos veces. La política que considera un incidente incompatible con disponibilidad debe estar acreditada.
- **Clientes, Tarifas y Reservas.** Identidad por reserva y alquiler; Finanzas obtiene importe administrativo aprobado y política versionada. `autoruta_fine_rental_authoritative(vehicle,instant)` debe reconstruir el intervalo real y devolver exactamente un alquiler o NULL por ausencia o ambigüedad.
- **Entrega.** El expediente comparte vehículo y alquiler con el acta. La asociación de un daño nuevo con evidencia histórica y la decisión de responsabilidad deben venir de una comparación autorizada. El acta anterior conserva su procedencia.
- **Finanzas.** `FinanceRepository.incident_sources` consume `autoruta_incident_finance_read` por sucursal. La fuente entrega UUID, concepto, monto, estado, revisión y autorización. Para incorporar el cargo al saldo falta un escritor de Finanzas que bloquee ese origen y lo concilie con cargos de devolución. No se debe proyectar el mismo daño por dos fuentes.
- **Notificaciones y Reportes.** Está disponible el hecho persistido de reporte, seguimiento y cargos pendientes o determinados. El envío, la programación móvil y la agregación de reportes pertenecen a módulos posteriores.

`AUTORUTA_INCIDENT_WRITES_ENABLED=false` controla mutaciones. `AUTORUTA_INCIDENT_EVIDENCE_ENABLED=false` mantiene la carga bloqueada hasta autorizar bucket y retención. `autoruta_incident_charge_authoritative(actor,branch,incident,authorization)` debe devolver revisión, política, elegibilidad y componentes exactos a partir de evidencia y decisión del dueño. Con multa devuelve el cargo administrativo. Con daños devuelve reparación y cobertura o, si acredita una exclusión de RN024, reparación y pérdida de ingresos verificadas. SQL calcula el resultado. Falta definir resolución cuando se reabre una responsabilidad ya determinada; el escritor actual bloquea su sustitución. Ejecutar [verificación previa](verificaciones/11_verificacion_previa.sql) y [posterior](verificaciones/11_verificacion_posterior.sql) solo en la instancia autorizada. La prueba de concurrencia, rollback y ACL queda en el [protocolo local](pruebas/10_11_concurrencia.md).

## Matriz de estado y criterios de aceptación

| Flujo | Lógica y persistencia propuestas | API y panel | Autorización/auditoría | Verificación pendiente |
| --- | --- | --- | --- | --- |
| Reporte y seguimiento | Registro durante alquiler; seguimiento append-only; enlace correctivo. | Conectados en portal web de cliente y panel de personal. | Cliente en su expediente, Vendedor y Administrador según la acción; auditoría. | Verificar aislamiento, propiedad, revisiones y rollback en PostgreSQL. |
| Evidencias | Bytes privados, preflight, registro, hash, URL temporal y compensación. | Conectados para fotos. | Alcance antes de cargar, registrar y firmar. | Verificar bucket privado, retención, huérfanos y permisos efectivos en entorno aislado. |
| Multa | Registro y origen económico pendiente; atribución opcional autorizada. | Conectados para los roles oficiales. | Cajero o Administrador; auditoría. | Construir fuente de intervalos y verificar deduplicación. |
| Determinación, resolución y cobro | Cierre y origen UUID preparados; cobro sigue en Finanzas. | Consulta y acciones condicionadas introducidas. | Administrador y fuente de autorización revisada. | Integrar póliza, costos, exclusión, importes y conciliar origen con devolución antes de permitir el cobro. |

La causa de indisponibilidad real se conserva por operación. La lógica, persistencia propuesta y conexión local no sustituyen una integración ejecutada.
