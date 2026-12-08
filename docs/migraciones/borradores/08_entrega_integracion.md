# Módulo 07 · Entrega e inicio del alquiler

El Prompt 02 implementa las rutas, los contratos tipados, la evaluación de requisitos, la preparación preliminar y la coordinación de confirmación. Las únicas implementaciones simuladas están en pruebas. La composición de producción carece deliberadamente de adaptadores instalados y devuelve 503. Ninguna bandera conecta por sí sola el repositorio de escritura.

## API y dependencias

| Ruta | Alcance y respuesta |
| --- | --- |
| `GET /api/v1/deliveries/candidates` | Administrador y Entrega y recepción, dentro de su sucursal. Lista confirmadas con paginación y requisitos `verificado`, `incumplido` o `no_verificable`. |
| `GET /api/v1/deliveries/candidates/{reservation_id}` | Mismo alcance. Una reserva visible en otro estado aparece con su requisito incumplido. Los expedientes fuera de sucursal devuelven 404. |
| `POST /api/v1/deliveries/preparations` | Entrega y recepción. Recibe reserva y revisión esperada. Guarda preparación preliminar con versión y huella cuando exista el adaptador real. |
| `POST /api/v1/deliveries` | Entrega y recepción. Recibe revisión, preparación, acta, referencias opacas de fotos y firma, huella y UUID idempotente. Devuelve IDs y fecha del comprobante. |

Los GET no incluyen identidad personal, valores de pago ni metadatos privados. Los POST requieren origen web autorizado. El backend obtiene actor y sucursal de la sesión. Un requisito incumplido produce 409 y la falta de una fuente verificable produce 503. Si una evaluación tiene ambas cosas, el 409 conserva la lista de requisitos, incluidos los no verificables.

- **04 Clientes.** Implementar `CustomerReader.eligibility` con el titular y la lista completa de conductores, identidad y documentos verificados, fechas de licencia y experiencia de la categoría. El servicio contrasta edad y antigüedad con la fecha de inicio pactada y vigencia con el fin pactado, en la convención local UTC−4 usada por Flota. Validar esa interpretación con Clientes.
- **05 Tarifas.** Implementar `TermsReader.confirmed_terms` con moneda, condiciones congeladas, garantía requerida, extras, plan y referencia de política de devolución. Acordar plantilla oficial, identificador de versión, términos y presentación al firmar. El JSON preliminar enlaza estas condiciones a la reserva y sirve como insumo de la futura formalización. El hash SHA-256 se calcula sobre JSON ordenado y codificado en UTF-8. No se genera PDF.
- **06 Reservas.** Implementar `ReservationReader` con consulta por sucursal pactada, revisión, cliente, vehículo, categoría, sucursales y fechas. Toda asignación y transición debe coordinarse con el bloqueo de vehículo. Acordar los valores técnicos definitivos para confirmada y en curso.
- **08 Pagos.** Implementar `PaymentReader.verification` con moneda, importes, referencias, acreditación y consulta de reversos. Las verificaciones aplican 30% de adelanto y garantía pactada. La entrega no depende de un saldo total pagado como condición general.
- **Flota y 09 Mantenimiento.** Implementar `VehicleFitnessReader.fitness` con accesorios, odómetro y estado operativo, disponibilidad de la reserva, rastreador, seguro obligatorio de tipo acreditado, revisión técnica, urgencias abiertas, alquileres activos y traslados. Acordar el criterio de alquiler activo. La ausencia de devolución es una opción condicionada a la unicidad y a que Reservas defina el cierre. Los registros legados `reservado` permanecen bloqueados para entrega.
- **Evidencia y firma.** Implementar `EvidenceReader.for_preparation` con registros de servidor para la preparación y referencias solicitadas. La firma se comprueba contra el cliente y la huella exacta de la versión. Las fotos requieren presencia según RF020. La cantidad operativa adicional, captura, firma y almacenamiento privado se definen en el Prompt 04.
- **Persistencia.** `RentalRepository` llama las RPC propuestas. Se debe coordinar vigencia de preparación, inmutabilidad y retención, procedencia de autorizaciones y revalidación de revisiones o fuentes bajo el bloqueo. El adaptador obtiene la fecha operativa de servidor al confirmar. El acta vincula sus referencias a la reserva, vehículo y alquiler sin replicar sus lecturas de kilometraje y combustible.

## Borrador y habilitación

[08_entrega_propuesta.sql](08_entrega_propuesta.sql) contiene las estructuras sugeridas y el orden transaccional de la confirmación. Un bloqueo explícito al inicio aborta una aplicación accidental. Antes de consolidarlo, repetir la consulta agrupada del informe de auditoría del módulo 07 sobre el esquema objetivo. Revisar especialmente duplicados, constraints existentes, revisión de reservas, definición de alquiler activo y entidades admitidas por la bitácora.

- `AUTORUTA_HANDOVER_WRITES_ENABLED=false`. Requiere adaptadores reales, permisos de sucursal, firma y contrato versionados, RPC transaccional de la migración definitiva, más `AUTORUTA_AUDIT_ENABLED=true` una vez verificada la ampliación de auditoría.
- `AUTORUTA_HANDOVER_EVIDENCE_ENABLED=false`. Requiere vinculación del expediente, comprobación privada de firma y fotos, y pruebas de permisos y conciliación de Storage. Se comprueba además de la bandera de escritura para confirmar.
- La misma clave idempotente y la misma intención recuperan el comprobante por actor y sucursal. La RPC debe resolver carreras aunque la consulta previa no haya encontrado un comprobante. Clave con huella distinta devuelve AD410. Preparación o revisión obsoleta se rechaza antes de escribir. Configurar la conservación de comprobantes junto a la política de retención.

## Pruebas de PostgreSQL preparadas para el entorno aislado

Sembrar datos sintéticos con un operador de rol 5, otro de distinto ámbito, reserva y revisión confirmadas, vehículo apto, constancias financieras, preparación, firma y fotos privadas. Los actores y recursos deben ser independientes de la base compartida.

| Caso | Ejecución y resultado esperado |
| --- | --- |
| Dos entregas de una reserva | En dos sesiones iniciar la RPC con dos claves distintas mientras una mantiene el bloqueo del vehículo. Liberar el bloqueo y comprobar un solo alquiler, contrato y acta. La segunda RPC retorna conflicto de estado o revisión. |
| Dos reservas del mismo vehículo | Repetir con reservas distintas sobre el mismo vehículo y una primera entrega confirmada. La segunda falla aunque su reserva siga confirmada. |
| Reintento simultáneo y pérdida de respuesta | Repetir la misma solicitud y clave desde dos sesiones. Desechar la primera respuesta e invocar de nuevo. Verificar un solo conjunto de escrituras y el mismo comprobante. Reutilizar clave con un odómetro distinto produce AD410. |
| Cambio de reserva, traslado o taller | Mantener el bloqueo compartido y cambiar el dato en una segunda transacción. Verificar que la confirmación posterior relee los campos y rechaza una preparación o aptitud obsoleta. |
| Error de auditoría o evidencia | Forzar un fallo en la última escritura de auditoría en una instancia de prueba y luego simular firma ajena o evidencia ya vinculada. Verificar que se revierte el conjunto completo: vehículo, reserva, alquiler, contrato, acta, evidencia y comprobante. |
| Permisos | Probar `anon`, `authenticated` y `service_role` por separado. Verificar ausencia de escritura directa, sucursal incorrecta, rol de consulta y privacidad de evidencias y de denegaciones. |

La cobertura aislada de Python verifica decisiones, validaciones, respuestas HTTP, alcance y que el repositorio emite una sola RPC de confirmación. Los escenarios anteriores requieren la RPC definitiva y sus adaptadores. En este prompt no se ejecutan en PostgreSQL.
