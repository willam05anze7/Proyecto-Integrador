# AutoRuta · Prompt 03 del módulo 08

## 1. Contexto y fuentes

El trabajo parte de `feature/pagos-garantias` en `19db67c`, con los cambios locales de los Prompts 01 y 02 conservados. RF014, RF017–RF021, RF024–RF028, RF033–RF034 y RF036–RF037 y RN006–RN014, RN016–RN020 y RN023–RN032 se contrastaron con la copia Word del documento oficial facilitado. El documento técnico en Word aporta contexto general. Los casos de uso se contrastaron con los informes del repositorio. Falta verificar directamente el PDF del manual técnico y los diagramas UML. Los identificadores en inglés de FastAPI son técnicos. La nomenclatura de cartera en UML queda pendiente.

| Área | Implementación local | Dependencia para habilitar |
|---|---|---|
| RF024 y RF025 | Proyecciones, cálculo de derechos, custodia y límites para reembolso, devolución y deducción. | Acreditación, custodia persistida, autorización y escritor atómico. |
| RF026 | Total y detalle por origen, expedientes, vehículo y fechas. Contratos de lista, detalle y solicitud. | Datos fiscales autorizados, consolidación y procedimiento fiscal. |
| RF014 y RF027 | Cálculo de saldo, antigüedad, mora y disponibilidad de crédito. | Autorizaciones de Clientes, inventario completo y enlace con Reservas. |
| RF028 | Agrupación por empleado, sucursal, período, moneda y método. Diferencia de efectivo. | Día operativo, ocurrencia, conciliación y política de correcciones. |
| RF036 | Esquema y procedimiento transaccional de auditoría diseñados. | Extensión de la lista permitida y escritor transaccional. |
| RF037 | La proyección distingue cobros, custodia, salidas y deducciones para futuros reportes. | Consumidor de reportes y criterio de reconocimiento aprobados. |

## 2. Clases y cálculos

- `SettlementService` calcula el importe exigible con el precio pactado neto de descuentos y los cargos determinados, usando el neto de pagos acreditados que ya excluye reembolsos y reversos. Las aplicaciones de cargos incluyen lo pagado y lo deducido. Verifica moneda, suma máxima por cargo y duplicados. Separa custodia, crédito aplicado, saldo y cargos pendientes identificados sin monto. El estado listo para liquidar requiere saldo cero, ausencia de cargos pendientes y ausencia de obligaciones incompatibles. La confirmación final sigue siendo un acto explícito. El origen debe excluir cargos ya incorporados al precio pactado.
- `RefundService` calcula el derecho exacto sobre el adelanto acreditado. Usa tiempo transcurrido en UTC y fecha civil en zona operativa. RN018 aplica desde 48 h inclusive, RN019 por debajo de 48 h antes del día de recogida y RN020 para el mismo día o no presentación. Si el resultado supera la escala aprobada, queda pendiente. Se pasa la zona operativa de fuente autorizada. El calendario local del proyecto usa La Paz. Se bloquean cancelaciones posteriores a la recogida y eventos futuros. Registrar dinero efectivamente devuelto requiere evidencia del medio original, identidad del pago, importe, motivo, versión, autorizador, fechas y comprobante. El adaptador deberá descontar devoluciones netas anteriores por pago y también controlar el tope total por evento cuando existan múltiples adelantos.
- La excepción RN020 requiere autorización del dueño con evento, expediente, motivo, importe, moneda, revisión, vigencia y consumo único. El objeto interno expresa la referencia encontrada. La autoridad persistida comprobará el rol del autorizador y la revisión bajo bloqueo. El cliente HTTP aporta el identificador opaco.
- `GuaranteeService` obtiene custodia del aporte original menos devoluciones, deducciones y reversión neta. La deducción queda limitada por custodia y obligación aún abierta de un cargo determinado. Se conserva método por aporte. La cancelación exige devolución completa según RN020. Para alquiler concluido, se distingue custodia parcial y agotada. Una distribución entre aportes requiere aprobación. La devolución efectiva se concilia antes de derivar el indicador operativo de garantía devuelta.
- La reversión verifica que la operación pueda reducirse por el importe indicado y que carezca de vínculos incompatibles. El diseño persistido preserva el origen y limita reversos anteriores. Facturas, comprobantes fiscales, liquidaciones confirmadas y custodia redistribuida requieren un procedimiento de ajuste, cuya política y rol están pendientes.
- `InvoiceService` suma líneas acreditadas por origen único con razón social e identificación verificadas por Clientes. Valida el período autorizado y la moneda. El documento interno usa su propio identificador y puede apuntar a `factura` cuando exista emisión por el procedimiento aprobado. `numero_factura` conserva su significado fiscal y sus restricciones. La facturación empresarial requiere una solicitud y una factura por período autorizado. El escritor futuro verificará pertenencia de cada línea a la empresa y vigencia del crédito. La política de emisión previa al cobro está pendiente.
- `ReceivableService` deriva el estado vigente, en mora o saldada y la antigüedad en días. Persiste la obligación única y su vencimiento porque puede preceder a una factura consolidada. La factura y el alquiler pueden referenciar el mismo origen. El saldo y la mora se derivan de asignaciones acreditadas. Las asignaciones pago-obligación son N:M porque un cobro empresarial puede cubrir varias obligaciones y una obligación admite pagos parciales. Una tabla pago-factura adicional queda pendiente hasta verificar un caso de uso de asignación fiscal que no pueda seguir esa trazabilidad.
- El crédito conserva la autorización del dueño en Clientes. El cálculo rechaza moneda distinta, falta de autorización o cartera incompleta, mora y exceso del límite. Usa vencimientos materializados conforme al plazo autorizado. El módulo de Reservas integrará la consulta y la repetirá bajo bloqueo al confirmar la operación a crédito. Queda pendiente acordar el alcance global de cartera entre sucursales.
- `CashClosingService` agrupa cobros, custodia, devoluciones, reembolsos, reversos administrativos y deducciones. Una deducción interna carece de movimiento físico. El efectivo se compara con el saldo inicial y el efectivo contado. Tarjeta, transferencia y QR usan el procedimiento de conciliación. Los reversos administrativos se presentan por separado. Falta aprobar cómo ajustar cierres históricos y cuáles reversos afectan una conciliación ya registrada.

## 3. Rutas y seguridad

Las seis rutas previas permanecen en el router de pagos y garantías. Las doce rutas nuevas aparecen en OpenAPI bajo `/api/v1`.

| Lectura | Escritura preparada |
|---|---|
| GET `/payments/{payment_id}/refunds` | POST mismo recurso |
| | POST `/reservations/{reservation_id}/guarantee/deductions` |
| | POST `/reservations/{reservation_id}/guarantee/refunds` |
| GET `/rentals/{rental_id}/settlement` | POST mismo recurso |
| GET `/invoices`, GET `/invoices/{invoice_id}` | POST `/invoices` |
| GET `/receivables` | |
| GET `/cash-closings` | POST mismo recurso |

Las listas admiten `offset` y `limit` hasta 100. Las lecturas usan el repositorio original extendido y exigen Cajero o Administrador activo, con sucursal del perfil y validación adicional en la RPC. El borrador bloquea esa RPC. La escritura de devolución de garantía, factura y cierre tiene precontrol de Cajero. Deducción, liquidación y reembolso exigen acceso de consulta como precontrol y devuelven 503 hasta definir autoridad de escritura. El rol que autoriza una deducción sigue pendiente. Vendedor y Entrega conservan los permisos del Prompt 02. Mantenimiento y cliente carecen de acceso a estas rutas. El alcance por expediente y sucursal se debe volver a verificar en PostgreSQL. Las entradas usan identificadores y revisión de fuentes, sin fechas de cancelación ni importes de cargos del navegador. `AUTORUTA_FINANCE_WRITES_ENABLED=false` se conserva como valor de ejemplo y no se inspeccionó el contenido del entorno local.

## 4. Fuentes y migraciones

1. Inventariar 01–04 y confirmar la instalación de 05–07 en copia aislada. Clientes entrega identidad, datos fiscales y crédito revisado. Tarifas entrega precio, moneda, escala, versión y desglose. Reservas entrega estado, sucursal, revisión y evento de cancelación/no presentación autenticado por expediente. Para incidentes y multas se requieren obligaciones verificadas del flujo responsable.
2. Consolidar núcleo 09 con pago, aporte, comprobante e idempotencia del Prompt 02, más las estructuras nuevas en el [SQL bloqueado](09_liquidacion_facturacion_propuesta.sql). Los identificadores existentes se conservan. El registro provisional de comprobantes nuevos ilustra el ámbito para operaciones sin reserva única. En la consolidación, extender el registro único del Prompt 02 y conservar las comprobaciones de acreditación.
3. Instalar 08 después del núcleo, cuando exista autorización. El enlace posterior añade la FK de cargo a `autoruta_return_charge` y proyecta su UUID, revisión y línea existente. Reutiliza `ReturnChargeCalculator` en su origen, `PaymentVerificationAdapter` para acreditaciones y `ReturnFinance` / `FinancialClosure` para devolución. `SettlementService.closure` permite expresar una liquidación confirmada y sus pendientes. Falta el adaptador persistido que implemente el contrato, devuelva custodia y referencias y revalide revisiones. El enlace deberá usar la misma proyección para SQL y FastAPI. La recepción física con liquidación pendiente sigue pendiente de autorización. Se conservan los bloqueos de 08.
4. Revalidar `scope`, rol, actor, revisión, acreditación, política y fuentes en cada lectura privilegiada o escritor. Completar el escritor y el enlace antes de otorgar EXECUTE al rol de servicio. Las tablas nuevas tienen RLS y revocación de acceso directo. Los roles de navegador no tienen acceso directo a RPC ni a tablas. El borrador aborta antes del DDL y también declara rollback final.

## 5. Transacción, idempotencia y auditoría

El orden propuesto es vehículo → reserva → alquiler → dependencias financieras. Para varios expedientes se adquieren todos los bloqueos de cada clase por identificador ascendente antes de pasar a la clase siguiente. Después se bloquean orígenes, cargos, autorizaciones, obligaciones, facturas y cierres con el mismo orden entre operaciones. Crédito entre expedientes requiere serializar el límite y la cartera de la empresa dentro de la confirmación atómica. Los escritores de pagos de cargo, deducciones y devoluciones comparten el bloqueo de custodia y cargo que corresponda.

Cada RPC de escritura tendrá una huella canónica con actor, sucursal, operación, expediente o conjunto, revisión e intención. Mismo actor, sucursal, operación y clave con la misma huella recuperan el comprobante original. Otra intención o expediente produce conflicto. El comprobante se inserta junto con movimiento, asignaciones y auditoría usando `autoruta_append_audit`. El éxito requiere que todo confirme. Un fallo de auditoría revierte mutación y comprobante. La lista permitida conservará entidades anteriores y añadirá devoluciones, deducciones, reversiones, liquidación, factura, obligación, crédito, cierre y autorización. Solo se guardan identificadores, importe, moneda, fechas, resultado, motivo controlado y cambios permitidos. Se excluyen datos de tarjeta, documentos completos, datos bancarios y secretos.

La RPC de lectura está definida como contrato bloqueado. Las RPC atómicas de escritura y la ampliación ejecutable de auditoría quedan pendientes de políticas y fuentes verificadas. Los [escenarios PostgreSQL](../pruebas/09_liquidacion_concurrencia.md) son diseños para fixtures sintéticos y requieren esa implementación.

## 6. Consumidores y aprobación pendiente

PaymentForm conserva sus contratos de registro. InvoicePanel y el panel financiero deberán distinguir comprobante, documento interno y factura fiscal. Los paneles de cartera, caja, garantía, reembolso y liquidación consumirán proyecciones paginadas, montos decimales en cadena y estados 503 ante falta de fuente. El cableado visual corresponde al Prompt 04.

Aprobar el rol y procedimiento de deducción, reversión, validación de liquidación y registro de reembolsos. Confirmar custodia por medio múltiple, conciliación y distribución de reembolsos entre orígenes, escala y zona operativa, tratamiento de excedentes, obligaciones posteriores, procedimiento fiscal, periodicidad empresarial, cierres corregidos y crédito intersucursal. Validar los contratos de los compañeros. Mantener apagada la escritura hasta completar las pruebas aisladas de PostgreSQL.
