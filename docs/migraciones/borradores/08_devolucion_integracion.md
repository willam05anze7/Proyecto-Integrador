# Módulo 07 · Devolución, cargos y limpieza

Prompt 03 de AutoRuta. El [borrador de devolución](08_devolucion_propuesta.sql) se consolidará con el [borrador de entrega](08_entrega_propuesta.sql) en Prompt 04. Ambos abortan ante un intento de aplicación accidental. La fuente funcional es Documento-Oficial.docx, incluidos los casos de uso, secuencias y estados revisados durante la auditoría del módulo.

## API, autorización y habilitación

| Ruta | Alcance |
| --- | --- |
| GET /api/v1/rentals?active=true | Entrega y recepción y Administrador, dentro de la sucursal receptora. Filtro exacto opcional rental_id y paginación. Lista sin contrato, datos personales ni evidencias. |
| GET /api/v1/rentals/{rental_id} | Mismo ámbito. Expediente con referencia del cliente, contrato, lecturas e inspección de entrega y referencias privadas. |
| GET /api/v1/rentals/late | Mismo ámbito. Atraso en segundos y posible impacto en la siguiente reserva. |
| POST /api/v1/rentals/{rental_id}/return/preparations | Entrega y recepción. Registra preparación preliminar con acta y estimación. |
| POST /api/v1/rentals/{rental_id}/return | Entrega y recepción. Confirma mediante RPC con revisión, huella, firma, evidencia y clave idempotente. |
| GET /api/v1/cleaning-tasks | Mantenimiento y Administrador, dentro de su sucursal. |
| POST /api/v1/cleaning-tasks/{task_id}/complete | Mantenimiento. Completar tarea y liberar vehículo son resultados distintos. |

Los POST requieren origen web y las banderas existentes AUTORUTA_HANDOVER_WRITES_ENABLED y AUTORUTA_AUDIT_ENABLED. Confirmar devolución requiere además AUTORUTA_HANDOVER_EVIDENCE_ENABLED. Las dos banderas de entrega y devolución conservan el valor false de ejemplo. No se añade una bandera de limpieza. La producción queda sin adaptadores conectados y responde 503 a las operaciones dependientes incluso si se activan las banderas.

## Reglas y decisiones pendientes

- **RF019 y RF021.** Coordinar con 06 la sucursal pactada, revisión y extensiones. La ausencia de devolución es un criterio para detectar alquiler activo, acompañado por la verificación de reserva en curso y consistencia del expediente. Un expediente histórico ambiguo conserva sus registros y bloquea la confirmación.
- **RF022, RN008 y RN030.** El atraso comienza al vencer la hora pactada. El impacto señala si al momento de consultar quedan menos de dos horas para la próxima recogida. Si no hay adaptador o la próxima recogida no puede acreditarse, el impacto queda no verificable. LateRental contiene los IDs, las horas y el impacto para integrar avisos por módulo 11. La consulta no envía avisos.
- **RN013, RN016 y RN027.** Comparar con el nivel de entrega registrado, cobrar combustible solo con conversión acreditada y precio por litro y mantener llenado como línea separada. Plan libre queda sin cargo. Plan limitado usa el límite total pactado y tarifa verificada. No se infiere la duración económica ni se consulta un tarifario vigente para reemplazar el contrato.
- **RN017 y RN032.** Tolerancia de una hora. El cálculo por hora usa el exceso sobre esa tolerancia, con redondeo explícito de política. El salto a un día usa un umbral aprobado y tarifa aplicable. Cuatro horas es un ejemplo. Falta acordar redondeo, tarifa diaria, umbral definitivo y redondeo monetario con 05 y 08.
- **RF023, RN021 y RN029.** El acta diferencia sin limpieza, ordinaria y especial. Solo la especial genera cargo según la fuente autorizada. El caso textual pide bloqueo hasta limpieza, mientras el UML permite disponibilidad si no hay daños ni limpieza y el vehículo está habilitado. Acordar cuándo aplica cada transición, cómo se resuelve la combinación de limpieza y taller y si «hora de salida» significa próxima recogida. La RPC de listado debe ordenar antes de paginar con el criterio aprobado. El cierre de la tarea revalida aptitud. Con condición negativa o desconocida, conserva la indisponibilidad.
- **RN014, RN024 y RN028.** Daños nuevos reportados y accesorios faltantes o cambiados son observaciones. Su imputación queda pendiente de una decisión autorizada. Los cargos pendientes no tienen importe y no cuentan como deuda. El comprobante operativo siempre muestra no liquidado. La recepción física con liquidación pendiente requiere autorización explícita, incluso con todos los cargos determinados. Recibir con cargos aún por determinar es una decisión adicional.
- **RNF004, RNF006–RNF007 y RNF015.** Firma de devolución ligada a cliente, fase, preparación, revisión y huella exacta del acta. El servidor asigna la fecha efectiva. Las estimaciones de atraso antes de confirmar se recalculan dentro de la RPC. Las evidencias quedan privadas y vinculadas al acta. La captura sin conexión y la firma definitiva quedan pendientes.

## Contratos e integración

| Dueño | Adaptador requerido |
| --- | --- |
| 04 Clientes | Acreditación del firmante del expediente sin entregar documentos personales completos. |
| 05 Tarifas | ReturnPolicyReader con versión, moneda, conversiones autorizadas, cantidades pactadas y tarifas. |
| 06 Reservas | Fuente de sucursal pactada, transición de reserva, revisión y próxima salida por UpcomingReservationReader. |
| 08 Pagos | ReturnFinance para consultar garantía, entregar líneas determinadas por referencia idempotente y consultar liquidación, descuentos, devolución y factura. El módulo 07 no ejecuta liquidación ni modifica garantías. |
| 09, 10 y Flota | ReturnOperations acredita odómetro, decisión de estado y permisos de cierre pendiente. CleaningFitnessReader acredita la aptitud y los demás bloqueos. ReturnFacts y las referencias de evidencia suministran el parte de observaciones y daños. |
| Evidencia privada | ReturnEvidenceReader verifica propiedad, expediente, huella, fase y firma. Quedan pendientes Storage, permisos de acceso, retención, cuota y conciliación. |

## Pruebas de PostgreSQL preparadas

Sembrar datos sintéticos en una instancia aislada. Coordinar escritores con el orden vehículo → reserva → alquiler → dependencias. Confirmar esta secuencia y las siguientes pruebas antes de activar las escrituras.

| Caso | Resultado esperado |
| --- | --- |
| Dos devoluciones simultáneas | Un solo expediente final, acta, tarea si corresponde y una línea por concepto. Con clave repetida y misma intención devuelven el mismo comprobante. Otra intención con esa clave devuelve AD410. |
| Devolución frente a extensión o mantenimiento | La RPC relee revisión, odómetro y aptitud bajo el bloqueo y no confirma con una preparación o resolución obsoleta. |
| Limpieza frente a ingreso a taller | La segunda operación relee el vehículo. La tarea puede finalizar sin sobrescribir el estado de taller ni liberar indebidamente el vehículo. |
| Fallo de auditoría | Rollback de devolución, reserva, vehículo, evidencias, cargos, tarea y comprobante. |
| Permisos y evidencias | Comprobar roles SQL individualmente, sucursal ajena, firma de entrega, acta de otro expediente y pérdida de respuesta tras confirmar. |

Las pruebas anteriores quedan pendientes de ejecutar. El borrador propone compartir preparaciones, actas, evidencias y comprobantes con Entrega. El adaptador RPC final recalcula con hora de recepción de servidor y verifica revisión, disponibilidad y vínculo de evidencia dentro de la transacción.
