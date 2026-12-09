# AutoRuta · Integración del módulo 07

[08_entrega_devolucion.sql](08_entrega_devolucion.sql) es la propuesta del **paso de migración 08** para el **módulo funcional 07**. El primer bloque aborta la transacción. El inventario recibido del equipo da los pasos 01–04 por instalados. Verifica ese dato en el destino autorizado. Los pasos 05–07 corresponden a Clientes, Tarifas y Reservas. Los borradores de [entrega](borradores/08_entrega_propuesta.sql) y [devolución](borradores/08_devolucion_propuesta.sql) documentan la evolución del diseño.

## Alcance local y contratos pendientes

`DeliveryService` valida requisitos y coordina la entrega. `ContractService` produce el documento preliminar versionado y su huella. `ReturnService` contrasta el expediente, calcula hechos con `InspectionComparator` y determina cargos preliminares con `ReturnChargeCalculator`. `CleaningService` exige el expediente de su sucursal y separa completar la tarea de liberar el vehículo. `OperationEvidence` valida, carga y autoriza evidencias de corta duración. `RentalRepository`, `DeliveryReservations`, `HandoverAdapters` y `OperationEvidenceReader` conectan estas clases con RPC. Los adaptadores tipados están en el código y quedan pendientes sus fuentes y la instalación de las funciones.

| Módulo y contrato | Datos persistidos que debe acreditar el responsable |
| --- | --- |
| 04 Clientes · `CustomerReader.eligibility` | Referencia de `cliente`, estado habilitado, identidad del titular, conductores autorizados, fecha de nacimiento, tipo y vigencia de licencia, antigüedad o fecha de expedición y experiencia exigida por `categoria`. Entregar la fuente acordada para conductores, licencias y experiencia. |
| 05 Tarifas · `TermsReader.confirmed_terms`, `ReturnPolicyReader.for_rental` | Condiciones congeladas de `reserva` y `reserva_extra`, versión, moneda, precio, garantía, extras, plan y cupo de kilómetros, reglas de exceso y política versionada de combustible, llenado, retraso y limpieza especial. Acordar fuentes, conversión, redondeos y base de cálculo. |
| 06 Reservas · `DeliveryReservations`, vistas de alquiler, `UpcomingReservationReader.next_pickup` | ID de `reserva`, cliente, vehículo y categoría, sucursales pactadas de salida y recepción, fechas con zona, revisión, extensiones y transiciones confirmada → en curso → finalizada. Entregar la siguiente reserva confirmada del vehículo y conservar el margen de dos horas. La ubicación de flota tras recepción intersucursal requiere un contrato explícito. |
| 08 Pagos · `PaymentReader.verification`, futuro `ReturnFinance` | Evidencia persistida en la fuente acordada de `pago` y `factura` para adelanto acreditado de al menos 30%, garantía en custodia, moneda, reversos, cargos aprobados, liquidación, eventual facturación y devolución de garantía. El módulo 07 guarda recepción como `no_liquidado`. |
| 09 Mantenimiento y Flota · `VehicleFitnessReader`, `CleaningFitnessReader` | Referencias de `vehiculo`, `seguro`, documentos técnicos, rastreador, `mantenimiento`, `taller` y `traslado`. Acreditar seguro obligatorio vigente, revisión, rastreador, urgencias, taller, traslados, bloqueos y qué escritor puede cambiar ubicación y estado. |
| 10 Incidentes · `ReturnOperations.authorize` junto con Flota, Mantenimiento y Pagos | `incidente`, daños sujetos a revisión y bloqueos físicos. Identificar los daños que impiden alquilar, la resolución autorizada y la remisión a Pagos. La aprobación de una reparación o de un importe corresponde a sus responsables. |
| Firma y evidencias · `OperationEvidenceReader` | El mecanismo de verificación debe ligar identidad del titular, fase, preparación, versión del contrato o acta y huella exacta a una evidencia provisional. El registro del PNG solo almacena su archivo y metadatos. Definir autoridad de firma, evidencia de consentimiento, separación de funciones, vigencia y política de retención. |

La interfaz transaccional acordada en la propuesta es `public.autoruta_handover_authoritative(text,integer,integer,integer,integer,jsonb,jsonb,timestamptz)`. Recibe acción, actor, sucursal, reserva, alquiler, petición, preparación y hora de servidor. Debe comparar la revisión vigente e identidad del expediente y leer fuentes autorizadas con los bloqueos correspondientes. Devuelve un objeto con `verified: true` y las claves tipadas de cada acción. Una función ausente o una decisión sin verificación devuelve `AD503`. El símbolo es un contrato para la integración y su implementación depende de las fuentes anteriores.

La [propuesta 10](10_integracion.md) incorpora revisión técnica, urgencias y taller a la proyección que consume el adaptador de aptitud. El disparador propuesto protege la transición a alquilado bajo el bloqueo de vehículo. Sigue pendiente conectar la autoridad de confirmación, verificar la póliza obligatoria y validar la concurrencia.

| Acciones de la autoridad | Resultado esperado |
| --- | --- |
| `delivery_candidates`, `read_rentals`, `late_rentals`, `cleaning_queue` | `records` como arreglo, también para una consulta sin filas. Filtrar por sucursal y estado, ordenar antes de paginar y resolver la salida próxima para ordenar limpieza. |
| `read_rental` | `record` tipado o nulo, con contrato y acta original cuando existan. |
| `customer_eligibility`, `rental_terms`, `payment_verification`, `vehicle_fitness`, `return_policy`, `next_pickup`, `return_authorization`, `cleaning_fitness` | `value` conforme a los modelos en `backend/app/models/delivery.py` y `backend/app/models/rental_return.py`. El impacto de retraso queda no verificable si falta la siguiente reserva autorizada. |
| `prepare_delivery`, `prepare_return`, `confirm_delivery` | Validación del estado y revisión vigentes y de los requisitos persistidos. En confirmación, revalidar la asignación, pagos y aptitud bajo el bloqueo compartido del vehículo. |
| `confirm_return` | Estado operativo permitido, autorización explícita de recepción sin liquidar y, si corresponde, autorización para determinaciones pendientes. Devolver siete líneas de cargo con conceptos únicos, moneda pactada, estado e importe solo cuando se determina. Recalcular con la hora efectiva, las reglas autorizadas y el expediente persistido. |
| `complete_cleaning` | Decisión `release` de aptitud actual y revisión de otras retenciones. La RPC comprueba además sucursal, estado, otros alquileres abiertos, traslados y tareas pendientes. |

## API web

FastAPI monta estas rutas en `/api/v1`. El proxy Next.js las sirve bajo `/api/operations` en modo real con cookie de sesión, origen propio para POST, límites de cuerpo y respuestas `Cache-Control: no-store`. Los borradores de integración conservan los antecedentes de [entrega](borradores/08_entrega_integracion.md) y [devolución](borradores/08_devolucion_integracion.md).

| Método y ruta relativa | Permiso y resultado |
| --- | --- |
| GET `/deliveries/candidates`, `/deliveries/candidates/{id}`, `/deliveries/history` | Administrador y Entrega y recepción. Se proyectan requisitos, expedientes e historial de la sucursal. |
| POST `/deliveries/preparations`, `/deliveries` | Entrega y recepción. Reserva y revisión al preparar. Inspección con tanque lleno, fotos, firma verificada, huella e idempotencia al confirmar. Devuelve alquiler, contrato, acta y hora. |
| GET `/rentals`, `/rentals/{id}`, `/rentals/late`, `/rentals/history` | Administrador y Entrega y recepción. Consulta de alquileres, expediente, retraso, impacto e historial de su sucursal. |
| POST `/rentals/{id}/return/preparations`, `/rentals/{id}/return` | Entrega y recepción. Acta comparada y estimación al preparar. La confirmación exige revisión, acta exacta, firma y evidencia vinculada. El comprobante devuelve recepción física y determinación financiera sin liquidar. |
| GET `/cleaning-tasks`, POST `/cleaning-tasks/{id}/complete` | Administrador o Mantenimiento en consulta y Mantenimiento en escritura. Devuelve tarea y decisión de liberación. |
| POST `/operation-evidence`, GET `/operation-evidence/{id}/access` | Carga por Entrega y recepción. Acceso por el propietario de una preparación en su sucursal o por Administrador y Entrega y recepción sobre actas de la sucursal propia. El acceso entre la sucursal de salida y la de recepción requiere un contrato explícito. |

La interfaz conserva el borrador y la clave de reintento en memoria de la pantalla. Una respuesta preliminar carece de efecto operativo y un 503 muestra la indisponibilidad. El servicio devuelve 404 para recursos ajenos al ámbito, 409 para requisitos incumplidos, conflictos de revisión o de intención, y 503 para dependencias indispensables ausentes. Los estados `calculado`, `no_aplicable` y `pendiente` se muestran por línea y la garantía permanece bajo la responsabilidad de Pagos.

## Persistencia y auditoría

- La propuesta modifica las relaciones de `alquiler`, `contrato` y `devolucion` para asegurar una operación por expediente, conserva sus PK y agrega los metadatos de contrato y recepción. Prepara seis tablas compartidas de preparación, acta, evidencia, comprobante, cargos y tareas. Antes de instalar, compara las restricciones equivalentes y revisa duplicados y registros históricos sin atribuirles una sucursal inferida.
- `autoruta_confirm_delivery` y `autoruta_confirm_return` comparten un núcleo. Bloquean vehículo → reserva → alquiler → preparación y evidencia. La clave se serializa por actor, sucursal y operación. La misma intención recupera el comprobante original; otra intención devuelve `AD410`. `autoruta_complete_cleaning` sigue el mismo orden, bloquea la tarea y solo considera liberar con una decisión persistida favorable. Comprobante, cambios de dominio y auditoría se escriben dentro de la transacción.
- La evidencia enlazada debe pertenecer a la preparación del acta. La restricción compuesta lo impone en la misma base. Las RPC de registro aceptan reintentos exactos y rechazan nuevas evidencias sobre un acta concluida. La autoridad de firma todavía debe aplicar su propia restricción de escritura al expediente provisional, con el mismo bloqueo.
- `autoruta_append_audit` conserva su filtro y sus entidades anteriores. La ampliación propuesta habilita alquiler, contrato, devolución, acta, cargo y tarea. Las instantáneas del módulo solo aportan estado y kilometraje de vehículo cuando corresponde. Tokens, claves, identificadores privados de Storage, documentos personales, firmas, fotos y URLs firmadas quedan fuera de las instantáneas. Un error de bitácora debe abortar la confirmación.
- Se conservan `disponible`, `alquilado`, `en limpieza`, `en taller` y estados legados en consultas. La entrega exige tanque lleno, adelanto acreditado y garantía en custodia. La devolución aplica tolerancia económica de una hora, sin retrasar las alertas y sin sustituir el margen operativo de dos horas. Los cargos por combustible/llenado, kilómetros, retraso y limpieza especial usan políticas versionadas. Daños sin determinación autorizada quedan pendientes.

## Storage privado

- `AUTORUTA_HANDOVER_WRITES_ENABLED=false` y `AUTORUTA_HANDOVER_EVIDENCE_ENABLED=false`. Preparaciones, confirmaciones, limpieza y carga comprueban también `AUTORUTA_AUDIT_ENABLED` según las rutas. Las confirmaciones y la carga exigen ambas banderas del módulo. Las consultas y la autorización se validan por separado.
- `AUTORUTA_HANDOVER_EVIDENCE_BUCKET=evidencias-operaciones` es el nombre propuesto. El servidor requiere un bucket privado. Las claves de objeto y de servicio permanecen en el backend.
- Límites técnicos actuales de la propuesta: 5 MiB por fotografía JPEG, PNG o WebP, 1 MiB para la firma PNG, 20 millones de píxeles por imagen y URLs de 60 segundos. Se propone un tope provisional de 25 MiB por preparación en SQL. Documentos genéricos quedan pendientes de formato, límite y autorización. Confirmar límites definitivos, retención y aceptación de firma con el responsable.
- Supabase Free incluye 1 GB de archivos, 5 GB de egreso sin caché y 5 GB de egreso con caché. Cien operaciones de 20 MiB ocupan unos 1,95 GiB y exceden la cuota de archivos por sí solas. Descargarlas una vez transfiere otros 1,95 GiB. El presupuesto debe incluir las fotos del catálogo, el resto de los buckets y el consumo de egreso de la organización. Acordar volumen, seguimiento y retención antes de habilitar. [Cuota de archivos](https://supabase.com/docs/guides/storage/pricing) · [Cuota de egreso](https://supabase.com/docs/guides/platform/manage-your-usage/egress)
- Si falla el registro de un objeto con rechazo confirmado, el servicio intenta compensar solamente su propia subida. Con resultado incierto, conserva el objeto. La conciliación debe consultar expedientes, preparaciones y comprobantes persistidos antes de decidir sobre el objeto.

## Validación antes de habilitar

1. Confirmar 01–04, integrar las fuentes de 05–07 y conciliar los contratos de Pagos, Mantenimiento, Incidentes y Flota. Acordar plantilla y modalidad de firma, acceso intersucursal, retención, precios y recepción física con liquidación pendiente.
2. Ejecutar la [verificación previa](verificaciones/08_verificacion_previa.sql) en un destino sintético. Revisar duplicados, alquileres abiertos, estados, restricciones instaladas, políticas, grants y cobertura efectiva de auditoría. Las discrepancias requieren una decisión explícita de migración que preserve los datos históricos.
3. Implementar y comprobar la autoridad de la sección anterior y la validación de firma con las fuentes reales. Revisar que extensiones, reservas, taller, incidentes y traslados coordinen el mismo bloqueo de vehículo. Probar la propuesta completa en la copia desechable con el dueño del esquema y la aprobación explícita para retirar el bloqueo en ese entorno. Ejecutar la [verificación posterior](verificaciones/08_verificacion_posterior.sql) y la matriz de integración antes de solicitar retirar el bloqueo para una instalación real.
4. Configurar en la instancia aislada el bucket privado con 5 MiB por objeto y los tres MIME de imagen. Evaluar acceso directo por cada rol y caducidad HTTPS de URLs firmadas, y distinguir rechazo confirmado de respuesta perdida. Con esos resultados, solicitar aprobación de instalación y activación por capacidad. Mantener las banderas en `false` hasta esa aprobación.

### Matriz pendiente en una instancia sintética

El [guion psql](pruebas/08_rpc_concurrencia.sql) requiere un operador sintético, sucursal y expedientes preparados con las fuentes anteriores. Para cada caso inicia dos sesiones, configura ambas con `-v autoruta_isolated_fixture=1`, `actor`, `branch`, `hold_seconds`, y los booleanos `delivery` y `return` para elegir la operación. Entrega requiere `request` e `intent`. Devolución requiere además `resource` (alquiler) y `policy` (versión). Limpieza usa `resource` (UUID de tarea) y `key`. Usa el JSON normalizado y la huella generada por el servicio de backend. En A usa `hold_seconds=8`. Tras iniciar A, lanza B con `hold_seconds=0` antes del commit de A. Prepara casos nuevos para cada escenario.

| Caso | Resultado a verificar |
| --- | --- |
| Misma clave, recurso e intención en A y B | Igual comprobante JSON en ambos y en el reintento posterior a una respuesta descartada. Un solo conjunto de escrituras y eventos. |
| Misma clave con intención o recurso distinto | `AD410` y ninguna escritura de B. |
| Dos claves para la misma entrega/devolución, o dos reservas para un vehículo | Una confirmación. Verificar alquiler, contrato, acta, devolución, cargos y tarea según la fase. La otra solicitud se rechaza; prueba también dos tareas o solicitudes sobre un vehículo aún bloqueado. |
| Extensión, mantenimiento urgente, incidente o traslado paralelo | El escritor sigue el orden común. El segundo flujo relee las fuentes y rechaza o conserva el bloqueo según la condición persistida. |
| Rechazo de auditoría y rollback | En la copia desechable, hacer fallar la última inserción de auditoría del fixture. Comparar filas de vehículo, reserva, alquiler, contrato, devolución, acta, evidencia, cargos, tarea y comprobante antes y después. Confirmar que siguen iguales. |
| Seguridad y Storage | Probar `anon`, `authenticated`, `service_role`, consulta administrativa y sucursal ajena. Probar evidencia de otra preparación/fase, un acta finalizada, dos cargas simultáneas, PNG truncado, MIME distinto, foto sobredimensionada, URL HTTPS caducada y conciliación con respuesta perdida. Usar exclusivamente archivos sintéticos. |

### Verificación local de los prompts 04 y 05

- Backend con `python -m unittest discover -s tests` en el entorno virtual existente, 112 pruebas aprobadas.
- Frontend con `npm run test`, 41 pruebas aprobadas. TypeScript y `npm run lint -- .` aprobados, incluida la suite CommonJS.
- `npm run build` aprobado con Node 24.12.0 y Next.js 15.5.29 en modo real. Se usaron `NODE_OPTIONS=--max-old-space-size=2048` y `CIRCLE_NODE_TOTAL=2` solo para ese proceso. El build ejecutó compilación, lint, comprobación de tipos y generación de páginas.
- Estas comprobaciones cubren servicios, contratos HTTP y flujos aislados. La instalación, los casos simultáneos, los permisos efectivos de PostgreSQL y el bucket privado quedan pendientes de prueba en la instancia sintética.

Los [borradores de entrega](borradores/08_entrega_integracion.md) y [de devolución](borradores/08_devolucion_integracion.md) detallan los algoritmos y las decisiones pendientes.

## Fuente parcial de Clientes incorporada en la integración final

HandoverAdapters puede consultar los datos declarados de Clientes en la sucursal de recogida. Una licencia vencida o cuenta bloqueada aporta evidencia negativa. La identidad acreditada, la fecha de emisión inicial, la experiencia, la documentación aplicable y los conductores asociados necesitan las fuentes de [Reservas](CONTRATO_RESERVAS_INTEGRACION.md) y de validación documental. La consulta parcial no habilita la confirmación de entrega.
