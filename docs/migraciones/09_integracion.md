# AutoRuta · Integración del módulo 08

## Estado del módulo

El Prompt 04 conecta el panel de pagos, garantías, facturas, cuentas por cobrar y cierres con FastAPI mediante un proxy Next.js autenticado. El servicio muestra las proyecciones de liquidación y reembolso cuando existe una autoridad verificable. Las pruebas locales ejercitan los contratos y el manejo de errores. La instalación, la integración con datos persistidos y la habilitación siguen bloqueadas.

`AUTORUTA_FINANCE_WRITES_ENABLED=false` permanece en `backend/.env.example`. Los escritores de pagos y aportes verifican también `AUTORUTA_AUDIT_ENABLED`. El resumen de una reserva expone el estado de ambas condiciones para deshabilitar el formulario. Las autoridades de SQL deben autorizar el expediente, la revisión y cada operación. `NEXT_PUBLIC_USE_MOCKS=false` selecciona el proxy remoto, que no hace fallback al modo demo. El navegador recibe exclusivamente la sesión web, sin claves de Supabase. El despliegue Next usa `API_SERVER_URL` como destino del backend.

## Fuentes oficiales y UML

Se contrastaron `Documento-Oficial.docx`, `Documento-Oficial-Auto-Ruta.pdf` y `Manual_Tecnico_AutoRutaofi.pdf`. Las reglas escritas de adelanto, garantía, pagos, cancelación, factura, cartera y caja coinciden en el material revisado. Se revisaron RF014, RF024–RF028, RF036, RN006–RN014, RN018–RN020 y RN025–RN032. El manual agrupa los requisitos y reglas por tema. La extracción lineal de la tabla puede ubicar varios códigos juntos antes de las descripciones.

Se revisó visualmente el UML del manual, incluyendo la figura 2.16 de clases, la figura 2.27 de casos de uso, las secuencias 2.32–2.34 y 2.36, los estados 2.38–2.40, el DER 3.1 y el modelo relacional 3.2. CU-082 a CU-096 sustentan registro de pagos, custodia, comprobantes y facturación, deuda y cierre. El manual denomina este grupo «Módulo 6». En el repositorio corresponde al módulo 08.

- La regla escrita RN006 exige un adelanto equivalente al 30 %. El diagrama de estados representa un adelanto mayor o igual al 30 %. La aclaración aprobada exige el mínimo de 30 %, con techo al siguiente céntimo cuando hay fracción. Finanzas usa el umbral pactado que persiste Reservas. Excedentes y abonos múltiples siguen sujetos a autorización explícita.
- CU-086 parte de un alquiler finalizado. RN020 también requiere devolver la garantía completa al cancelar, incluso si el alquiler nunca se inició. Los dos flujos requieren fuentes de expediente diferentes.
- La secuencia de devolución muestra una deducción en el flujo operativo. RN014 exige conservar motivo y autorizador. Esa secuencia no determina el rol de autorización, la evidencia ni el momento contable. La recepción física y la liquidación financiera conservan estados independientes.
- CU-089 y la secuencia 2.36 parten de un pago registrado. RN031 establece consolidación empresarial por período para empresas con crédito. Queda pendiente aprobar el procedimiento de facturación previa al cobro. La línea consolidada conserva vehículo, fecha o período y expediente. La fuente deberá suministrar el desglose por vehículo y día que exige RF026.
- El DER muestra una relación de factura a varios pagos y el modelo relacional conserva `pago.id_factura`. El esquema existente admite ese vínculo. El nuevo detalle enlaza cada línea a una fuente única y permite documentar por expediente antes de contar con la referencia de la factura externa. Clientes conserva límite y plazo de crédito. La nueva obligación persiste el vencimiento y deriva el saldo de asignaciones acreditadas.

## API, presentación y permisos

| Recurso bajo /api/v1 | Lectura | Escritura |
|---|---|---|
| /reservations/{id}/finance-summary | Proyección de precio, adelanto, diferencia, vencimiento y estado. | |
| /reservations/{id}/payments | Historial en páginas de hasta 100. | Registro de pago con revisión y clave. |
| /payments/{id}/receipt | Comprobante del pago. | |
| /reservations/{id}/guarantee | Garantía exigida, custodia y falta por aportar. | |
| /reservations/{id}/guarantee/movements | Historial de aportes. | Registro de aporte con revisión y clave. |
| /reservations/{id}/guarantee/deductions | | Contrato bloqueado. |
| /reservations/{id}/guarantee/refunds | | Contrato bloqueado. |
| /payments/{id}/refunds | Historial de devoluciones efectivas. | Contrato bloqueado. |
| /payments/{id}/refund-entitlement | Derecho reconocido, monto pendiente y devuelto. | |
| /rentals/{id}/settlement | Precio y cargos, acreditación, custodia, crédito y obligaciones. | Confirmación bloqueada. |
| /invoices y /invoices/{id} | Listado y detalle de documento interno o factura externa. | Registro interno bloqueado. |
| /receivables | Cartera paginada por cliente y estado. | |
| /cash-closings | Cierres por método y efectivo contado. | Registro de cierre bloqueado. |

Los 20 endpoints cuentan los 18 previos y dos proyecciones nuevas. Los POST bloqueados devuelven 503. Los GET dependen de la RPC y de sus fuentes. Las proyecciones delegadas mantienen 503 al faltar la autoridad. Las búsquedas de expedientes usan identificadores que FastAPI y SQL revalidan por acción, actor y sucursal. El buscador/listado autorizado de reservas queda como dependencia del módulo 06.

Cajero, Vendedor y Entrega registran pagos conforme a CU-082. Cajero y Vendedor registran aportes conforme a CU-084. Cajero tiene precontrol para devolución de garantía, facturación y cierre. La cartera se consulta por Cajero o Administrador. Se conservaron las lecturas de supervisión del Prompt 03 para Cajero y Administrador dentro de su ámbito. Los actos que requieren política o rol adicional siguen bloqueados. Entrega y Vendedor cuentan con la proyección mínima para el formulario de su operación. Mantenimiento y clientes carecen de acceso administrativo.

`PaymentForm`, `InvoicePanel` y `ReceivablesPanel` eligen la variante real o demo. `RemotePayments`, `RemoteInvoices`, `RemoteReceivables` y `RemoteClosings` usan las clases visuales, navegación y preferencias existentes. El formulario conserva en memoria la revisión, clave, fecha efectiva y contenido completos para el reintento. Ante respuesta incierta se mantiene la misma intención. Después de salir o recargar la pantalla se pierde esa memoria y se debe consultar el comprobante antes de un nuevo intento. Se muestran registrado, no verificable y acreditado según el comprobante recibido. El registro representa dinero recibido por el procedimiento aprobado, sin iniciar pagos externos.

`remoteFinance` transporta montos como cadenas decimales acotadas. `/api/finance/[...segments]` aplica una lista cerrada por método y segmentos, valida origen para POST, limita su cuerpo, reenvía el token de sesión del servidor y preserva el estado HTTP. `FinanceRepository` y `FinanceService` conservan los contratos existentes. `SettlementService`, `RefundService`, `GuaranteeService`, `InvoiceService`, `ReceivableService` y `CashClosingService` conservan las responsabilidades descritas en [el informe de liquidación](borradores/09_liquidacion_facturacion_integracion.md).

## SQL, orden de instalación y auditoría

1. Inventariar 01–04 y las migraciones 05–07 de los compañeros con [la verificación previa de solo lectura](verificaciones/09_verificacion_previa.sql). Confirmar especialmente actores, esquema de reserva, cancelación, fuente de tarifas y auditoría. Conciliar los históricos por procedimiento aprobado.
2. Revisar el [núcleo 09 consolidado](09_pagos_garantias_facturacion.sql). Preserva `pago`, `factura` y sus PK, FK y secuencias. Propone metadatos de acreditación, aportes, ajustes, liquidaciones, autorizaciones, líneas de factura, obligaciones con asignaciones N:M, cierres y un único registro de idempotencia/comprobantes. Las autoridades por operación y las dos configuraciones de escritura son dependencias, no valores recibidos del navegador.
3. Coordinar la instalación autorizada de 08 después del núcleo. Su contrato de acreditación consumirá la proyección financiera común. Mantener el bloqueo original de la migración 08 hasta cumplir sus requisitos, independientemente del orden de los nombres de archivo.
4. Aplicar el [enlace bloqueado propuesto](borradores/09_enlace_entrega_finanzas.sql) después de 08. Añade FK de cargos a su fuente única. Falta implementar la autoridad transaccional que verifique y bloquee la revisión del cargo en ambos flujos. La proyección actual rechaza expedientes con ajustes hasta incorporar su neto de forma consistente. Los borradores 02 y 03 quedan como antecedentes, fuera del orden de instalación.
5. Ejecutar [la verificación posterior de solo lectura](verificaciones/09_verificacion_posterior.sql) en la copia aislada. Inventaría esquema, tipos, restricciones, índices, identidades, ACL, RLS, dependencias, montos, relaciones, duplicidad y conteos de auditoría. Carece de resultados con datos personales o referencias privadas.

Las RPC `autoruta_record_payment` y `autoruta_record_guarantee` se consolidaron con el patrón ya revisado de transacción, clave, huella y comprobante. El resumen de adelanto reutiliza `autoruta_finance_projection`; las nuevas lecturas pasan por `autoruta_read_financial_operation`, con lista permitida y comprobación de rol. Falta implementar `autoruta_finance_authoritative`, `autoruta_finance_read_authoritative`, `autoruta_confirm_paid_reservation` y los escritores de acreditación posterior, reembolso, deducción, devolución, reversión, liquidación, factura y cierre. Son dependencias explícitas. Ninguno de esos escritores responde éxito provisional.

El registro existente de pagos bloquea vehículo, reserva y alquiler antes de la clave y dependencias. El resto compartirá el orden ascendente por clase y los bloqueos de cargo y autorización. La misma clave, actor, sucursal, operación y huella recuperan el comprobante. Cambiar intención produce conflicto. Pago o aporte, transición autorizada, comprobante y `autoruta_append_audit` deben confirmar juntos. La ampliación SQL conserva filtros anteriores y admite las entidades financieras nuevas y datos acotados. Falta enlazar la auditoría con sus futuros escritores y validar ACL y rollback en PostgreSQL.

## Contratos por módulo

La [propuesta 11](11_integracion.md) incorpora `FinanceRepository.incident_sources` y el origen económico de incidente con UUID, revisión y autorización. El escritor de Finanzas debe bloquear ese origen al imputar un cargo y reconciliarlo con daños de devolución.

### 04 Clientes

Entregar identidad por expediente, datos fiscales verificados, autorización revisada del dueño, límite, plazo y vigencia. Finanzas usa obligaciones verificadas para determinar el crédito utilizado, el saldo disponible y la mora. Un inventario incompleto mantiene la evaluación indisponible.

### 05 Tarifas

Entregar el precio autorizado y congelado, moneda, escala, revisión y conceptos incluidos. Los cargos adicionales verificables mantienen identidad propia. Cualquier redondeo requiere respaldo. El adelanto se deriva exactamente al 30 % de la fuente autorizada.

### 06 Reservas

Entregar sucursales y acceso por expediente, revisión, estado, fecha de creación y vencimiento. Coordinar confirmación y expiración con el mismo bloqueo de vehículo y reserva. Entregar fecha efectiva, recogida y evento de cancelación o no presentación, con su revisión. Consultar la evaluación de empresa y revalidarla dentro de la transacción de reserva. Definir multiabonos, excedentes y revisión de pagos fuera de plazo antes de habilitar.

### 07 Entrega y devolución

`PaymentReader` y `PaymentVerificationAdapter` consumen la acreditación común. `ReturnFinance` y `FinancialClosure` deben consumir los cargos, custodia, saldo y comprobantes persistidos. Proyectar cargos por UUID, revisión, moneda e importe determinado. Usar las mismas fuentes desde FastAPI y SQL. La autorización de recepción física con liquidación pendiente sigue pendiente.

### 10 Incidentes

Entregar únicamente cargos verificables con importe, responsabilidad, evidencia, revisión y vínculo al expediente. Un cargo pendiente de determinación sigue visible y bloquea la liquidación cuando corresponde. Prevenir la doble imputación entre cargos, pagos, deducciones y deuda.

### 12 Reportes y auditoría

Distinguir el flujo de **cobros** acreditados, el **ingreso** según la regla contable aprobada, las **garantías** en custodia, los **reembolsos** que representan salida efectiva, los **reversos** administrativos y la **deuda** vigente, en mora o saldada. Una deducción reduce la custodia y aplica a una obligación, sin generar una nueva entrada de caja. Respetar sucursal y permisos de consulta establecidos. Usar identificadores, importe, fecha y motivo controlado en auditoría, con datos de tarjeta y referencias privadas excluidos.

## Condiciones de habilitación y verificación pendiente

La verificación local aprobó 134 pruebas aisladas de backend y 44 de frontend, conservando las 174 anteriores. También aprobó TypeScript, ESLint de aplicación y pruebas, el build de producción en modo real y `git diff --check`. El build usó `NODE_OPTIONS=--max-old-space-size=2048` y `CIRCLE_NODE_TOTAL=2` en su propio proceso.

Confirmar fuentes persistidas y acceso por expediente. Aprobar reglas de crédito intersucursal, conciliación no efectiva y corrección de caja, distribución de garantía entre aportes, deducciones y reversión, registro de reembolsos, facturación empresarial, emisión anterior al cobro, responsables y procedimientos fiscales. Implementar las autoridades, ampliar el neto de custodia y verificar los escritores. La revisión local no cambia archivos de entorno ni ejecuta SQL en Supabase.

Los [escenarios de pago](pruebas/09_finance_concurrencia.sql) y [escenarios para ajustes y cierre](pruebas/09_liquidacion_concurrencia.md) quedan preparados para una instancia local con datos sintéticos. Se debe verificar concurrencia, expiración, autoridad y permisos efectivos, RLS, idempotencia persistente y rollback de auditoría. No se ejecutó PostgreSQL porque no se identificó una instancia local aislada con los contratos instalados. Antes de habilitar, falta también una comprobación completa del flujo en navegador contra esa instancia.

## Interfaces con Clientes y Tarifas

La cotización actual usa el cálculo compartido de adelanto de 30 %. La acreditación sigue vinculada al importe congelado, moneda, vencimiento y revisión entregados por [Reservas](CONTRATO_RESERVAS_INTEGRACION.md). Los datos declarados de Clientes no certifican identidad fiscal ni autorización de crédito. Los escritores financieros y los procedimientos fiscales conservan sus condiciones de habilitación.
