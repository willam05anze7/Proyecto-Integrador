# AutoRuta · Módulo 08, registro de pagos y garantías

El Prompt 02 prepara los contratos FastAPI, el registro administrativo y el borrador de persistencia. La [propuesta 09](09_pagos_garantias_propuesta.sql) aborta al comienzo de la transacción. El código de producción llama exclusivamente a RPC. Para habilitarlo hacen falta una instalación autorizada, fuentes persistidas y las pruebas de integración descritas abajo.

La referencia funcional es el documento oficial, RF024–RF026, RF017–RF021 y RF036, y el manual, CU-082–096. RN006 exige 30% del costo total autorizado; RN007 fija 24 horas desde la creación. RN011 congela el precio confirmado y RN012 requiere adelanto y garantía acreditados. RN014 y RN028 separan custodia e ingresos y obligan a conservar el medio original. RN010 y RN032 siguen siendo contratos de Tarifas. RF027 y RF028 permanecen en el alcance financiero posterior.

## HTTP y permisos

| Método y ruta bajo `/api/v1` | Resultado |
| --- | --- |
| GET `/reservations/{reservation_id}/payments` | Historial de comprobantes nuevos, con `offset` y `limit` de 1 a 100. |
| POST `/reservations/{reservation_id}/payments` | Registro administrativo y comprobante interno `P-{id_pago}`. El int de pago utiliza la secuencia existente. |
| GET `/payments/{payment_id}/receipt` | Recuperación del comprobante interno por pago dentro de la sucursal. |
| GET `/reservations/{reservation_id}/guarantee` | Moneda, importe exigido, en custodia acreditada y diferencia pendiente. |
| GET `/reservations/{reservation_id}/guarantee/movements` | Historial paginado de aportes y sus comprobantes. |
| POST `/reservations/{reservation_id}/guarantee/movements` | Registra un aporte de custodia y devuelve comprobante `G-{uuid}`. |

Los POST reciben `amount` como cadena decimal, `currency`, `method`, `effective_at` con zona, `expected_revision`, `idempotency_key` UUID y `reference` operativa opcional. La referencia es un código interno con prefijo `OP-`, de hasta 64 caracteres y con menos de 13 dígitos. Pago añade `kind` con `adelanto`, `parcial`, `final` o `cargo`; este último exige `charge_id` UUID. Los métodos técnicos son `efectivo`, `tarjeta`, `transferencia` y `qr`. La respuesta conserva monto decimal, fechas efectiva y de registro, actor, sucursal, estado de acreditación y número de comprobante. Las referencias operativas quedan fuera de las respuestas y la bitácora. La evidencia de acreditación tiene su propio identificador opaco de servidor.

Permisos de escritura conforme a CU-082 y CU-084. Cajero, Vendedor y Entrega y recepción registran pagos. Cajero y Vendedor registran aportes. Cajero y Administrador tienen consulta dentro de su sucursal como concesión propuesta y restringida. Mantenimiento y clientes carecen de permisos administrativos. El actor y la sucursal proceden del perfil autenticado. El actor debe conservar el rol, el ámbito y el acceso activo al confirmar. El proxy web podrá reenviar estos contratos en Prompt 04.

El servidor distingue 404 de expediente fuera del ámbito o ausente, 409 de conflicto, 422 de entrada inválida y 503 de dependencia o escritura no disponible. Los conflictos incluyen revisión obsoleta, moneda incompatible y reutilización de clave con otra intención. Un reintento exacto devuelve el mismo comprobante y la misma acreditación registrada originalmente.

## Persistencia y decisiones económicas

- `pago` conserva PK, secuencia y contenido histórico. Sus nuevos metadatos incluyen fechas, sucursal, actor, moneda, acreditación y referencia. Los históricos sin información permanecen identificables y requieren conciliación conforme a un procedimiento aprobado antes de acreditar su expediente. Los historiales de estas rutas proyectan los comprobantes nuevos.
- La garantía usa una tabla de aportes por reserva, con el medio original de cada uno. Basta bloquear la reserva como raíz de la custodia. La propuesta carece de cabecera duplicada con saldo mutable. El saldo vigente se obtiene de aportes acreditados; los importes administrativos o no verificables permanecen visibles como movimientos, fuera de custodia acreditada y de ingresos. Prompt 03 debe extender la proyección con deducciones, devoluciones y reversos vinculados al origen antes de habilitar esos escritores. Debe bloquear y comprobar el saldo disponible en la operación que lo consume.
- Los importes se guardan como `NUMERIC` y se devuelven como cadenas. El máximo técnico es menor que 10¹⁸, con hasta 10 decimales. La escala aplicable viene de la fuente autorizada. Si el 30% exacto no cabe en esa escala, la operación queda indisponible. El porcentaje se toma del precio autorizado en SQL y el chequeo del módulo 07 contrasta el resultado con las mismas condiciones. No se redondea una fracción contable.
- El adelanto exige revisión vigente y un vencimiento autorizado coherente con RN007. La propuesta bloquea registros en o después del vencimiento, incluso si la fecha declarada es anterior. La hora límite exacta, registro de abonos tardíos y conciliación de pagos previos al plazo requieren acuerdo. Varios abonos para el adelanto y excedentes requieren autorización expresa de la política de Reservas/Tarifas; el cálculo utiliza los abonos acreditados previos. El cambio de estado por vencimiento corresponde a Reservas.
- La acreditación se decide por la autoridad persistida. `registrado` indica constancia administrativa, `no_verificable` indica que la evidencia no pudo determinarse y `acreditado` requiere una referencia UUID de evidencia autorizada y única. Una constancia nueva puede registrarse administrativamente sin confirmar reserva. La propuesta conserva esa acreditación y no ofrece un cambio público de estado. La conciliación posterior, las reversas e imputar varios medios de garantía requieren un procedimiento aprobado.
- El pago final exige el saldo autorizado completo. Un pago parcial puede cubrir parte del saldo. Registrar cualquiera de ellos no liquida el expediente. Los comprobantes internos se identifican con el ID asignado por PostgreSQL, carecen de efecto fiscal y se guardan junto con la intención. La deduplicación se basa en la clave, la intención y la evidencia acreditada.

## Interfaces de integración

| Responsable | Fuentes persistidas requeridas |
| --- | --- |
| Clientes 04, paso 05 | Identidad del cliente y expediente, datos de facturación, tipo y crédito autorizado. Para este prompt, solo se requiere la identidad ya vinculada a reserva y la elegibilidad que decida la fuente; datos fiscales y crédito quedan para Prompt 03. |
| Tarifas 05, paso 06 | Condiciones autorizadas, precio total, moneda, escala aprobada, garantía exigida, descuento ya aplicado y versión. |
| Reservas 06, paso 07 | Estado, revisión, cliente, vehículo, fecha de creación, vencimiento y sucursales autorizadas. Confirmación y disponibilidad en la misma transacción de un adelanto acreditado. |
| Entrega y devolución 07, paso 08 | `PaymentVerificationAdapter` llama a `autoruta_finance_verification`, con actor, sucursal, reserva y revisión, y devuelve `PaymentVerification`. La futura rama `payment_verification` de `autoruta_handover_authoritative` usa la misma función interna `autoruta_finance_projection`. `RentalTerms` se conserva. Para cargos se usará la identificación persistida en 08; liquidación seguirá la interfaz `ReturnFinance`/`FinancialClosure`. |

La función de integración pendiente es `public.autoruta_finance_authoritative(text,integer,integer,integer,jsonb)`. Recibe acción, actor, sucursal, reserva y petición. Su dueño debe producir `authorized` y `verified` a partir de la sesión autorizada, sucursal pactada y fuentes persistidas. El rol de navegador y las afirmaciones de la petición carecen de validez como fuente. Para `scope` solo se exige autorización verificada. Para `verification`, `guarantee_balance` y altas, devuelve `revision`, `currency`, `currency_scale`, `confirmed_price`, `deposit_required` e `history_complete`. El resultado debe resolver el expediente exacto. `history_complete` requiere inventario de movimientos y ausencia de reversos fuera de la proyección, además del chequeo local de filas legadas.

Para `record_payment` y `record_guarantee`, la autoridad entrega además `state`, `record_allowed`, `accredited` triestado y `accreditation_source` UUID si es verdadero. Para un adelanto indica `advance_open`, `advance_deadline`, `available_to_confirm` y, cuando la política lo autorice, `allow_partial_advance` y `allow_excess_advance`. Para un cargo devuelve `authorized_charge_id`, `charge_concept` y saldo determinado del cargo. Para parcial o final devuelve `rental_balance`. Estas proyecciones se validan bajo bloqueo. El procedimiento aún pendiente `public.autoruta_confirm_paid_reservation(integer,integer,integer,text,integer)` recibe actor, sucursal, reserva, revisión y pago ya insertado; verifica pago y disponibilidad y confirma en la misma transacción, siguiendo el orden de bloqueo de este documento. Su ausencia aborta una confirmación que de otro modo procedería.

## Despliegue, auditoría y banderas

1. Revisar 01–04 en la instancia de prueba. Aplicar 05–07 tras comprobar sus contratos y ejecutar el [inventario previo 09](../verificaciones/09_verificacion_previa.sql). Conciliar índices, identificadores, estados, RLS, ACL, auditoría y datos legados. La revisión debe incluir consumidores existentes de `pago` antes de retirar escrituras directas.
2. Preparar el núcleo financiero de 09 sin FK ni referencias obligatorias a tablas nuevas de 08. Integrar en la copia sintética la autoridad de Clientes/Tarifas/Reservas y el coordinador de confirmación. Mantener las banderas en falso.
3. Integrar 08 y el enlace entre su autoridad y la proyección financiera. Instalar el enlace de cargos después de que existan y se validen las tablas de 08. Si el mecanismo de despliegue exige orden por nombre de archivo, acordar con el equipo una fase de núcleo previa o un enlace posterior con numeración aprobada. El borrador conserva el nombre futuro `09_pagos_garantias_facturacion.sql` y el bloqueo de 08.
4. Aprobar el esquema y ejecutar las pruebas de abajo. Solo con resultados de la instancia aislada y autorización se puede aprobar una instalación y habilitar las escrituras.

`AUTORUTA_FINANCE_WRITES_ENABLED=false` controla conjuntamente pagos y aportes porque comparten la autoridad, el núcleo transaccional y la auditoría. FastAPI también exige `AUTORUTA_AUDIT_ENABLED` para escribir. La RPC debe contar con los adaptadores autorizados, permisos y bitácora. Las lecturas dejan un error controlado si falta la RPC o su autoridad. No hace falta una nueva variable para acceder desde Entrega.

El núcleo toma bloqueos en orden **vehículo → reserva → alquiler → clave idempotente y dependencias financieras**. El registro del comprobante, mutación de dominio, confirmación de reserva cuando aplica y bitácora forman una sola transacción. La extensión propuesta conserva el filtro y los identificadores de auditoría anteriores, e incluye registro de pago/adelanto, aporte y comprobante, con importe, moneda, estado y sucursal. La función de auditoría genera fecha y actor. Una operación que no puede auditarse se revierte. Los motivos de autorización de deducción, reembolso o reverso deberán ser controlados y añadirse en Prompt 03. Los registros financieros se corrigen con movimientos vinculados, preservando los existentes.

## Verificación PostgreSQL pendiente

Ejecutar el [guion psql 09](../pruebas/09_finance_concurrencia.sql) con datos sintéticos después de verificar el borrador y los contratos. Usar variables `autoruta_isolated_fixture=1`, `actor`, `branch`, `reservation`, `request`, `hold_seconds` y `guarantee` (booleano). El JSON sigue el contrato HTTP. Ejecutar A con `hold_seconds=8` y B con `hold_seconds=0` antes del commit de A.

| Caso | Evidencia de aceptación |
| --- | --- |
| Misma clave en dos sesiones y respuesta perdida | Mismo comprobante y una sola fila de pago o de custodia. Cambiar importe o expediente con la misma clave devuelve conflicto. |
| Dos pagos independientes y una evidencia reutilizada | Claves distintas con importe igual pueden ser válidas. Una misma evidencia de acreditación admite un único movimiento, incluso entre pago y garantía. |
| Adelanto y vencimiento | Una coordinación de estado y pago. Probar 30% exacto, fecha anterior, igual y posterior al vencimiento, precio o revisión ausente, exceso, abonos y carril de revisión tras un pago tardío. El escritor de vencimiento debe usar el mismo orden de bloqueos. |
| Aportes concurrentes | Dos montos cuyo total excede la garantía exigida deben dejar un solo movimiento acreditado compatible. Validar custodia y separación del saldo de alquiler. |
| Auditoría y FK | Inducir fallo en el evento de comprobante y verificar rollback de pago, aporte, comprobante y transición. Probar actor o expediente ajeno, FK inexistente y acceso por `anon`, `authenticated` y `service_role`. |
| Reversos y enlace 07 | Casos pendientes de la fase de reversión. Verificar que el neto devuelto por la autoridad reste reversos y que Entrega rechace faltantes, cruces de sucursal y revisiones obsoletas. |

Prompt 03 prepara reembolso del 100%, 50% o 0%, excepciones del dueño, deducciones, devolución por medio original, liquidación, consumo idempotente de cargos, facturación individual y consolidada, crédito, cuentas por cobrar y mora (RF027) y cierre por empleado/sucursal (RF028). La integración visual corresponde a Prompt 04.
