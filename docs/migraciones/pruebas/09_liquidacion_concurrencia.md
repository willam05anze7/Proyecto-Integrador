# Pruebas de concurrencia y rollback del Prompt 03

Estado: diseñadas para una copia PostgreSQL local, con datos sintéticos y las RPC consolidadas instaladas. Falta implementar el enlace y los escritores. Usar dos sesiones del servicio autorizado y una tercera de inspección. Cada escenario se ejecuta primero con A y B en orden y luego en orden inverso, con claves distintas salvo la prueba de idempotencia.

| Escenario | Sesión A | Sesión B mientras A retiene sus bloqueos | Aserción tras confirmar |
|---|---|---|---|
| Reembolso simultáneo | Consume todo el derecho de un pago. | Solicita devolver el mismo saldo. | Un solo movimiento acreditado y un solo comprobante de éxito. |
| Devolución simultánea | Consume un aporte entero. | Pide una segunda devolución del mismo aporte. | Custodia neta cero, un único egreso. |
| Deducción contra devolución | Deduce parte del aporte para un cargo. | Solicita devolver el saldo anterior entero. | La segunda transacción revalida custodia y el saldo queda consistente. |
| Cobro contra deducción | Paga el saldo del cargo. | Pretende deducir el mismo saldo de garantía. | Suma de asignaciones como máximo igual al cargo. |
| Doble facturación | Factura una fuente dentro del período. | Intenta facturar la misma fuente en otro documento. | Una sola línea de factura por identificador de origen. |
| Liquidación concurrente | Confirma con la revisión actual. | Confirma el mismo expediente con la misma revisión. | Una confirmación compatible por revisión. |
| Doble cierre | Cierra la jornada e incluye el movimiento X. | Usa X en otro cierre alcanzable. | Una sola inclusión. |
| Límite de crédito | Confirma un consumo que agota límite en una reserva. | Confirma otra reserva de la empresa en otro expediente. | Consumo agregado dentro del límite. |
| Idempotencia | Confirma una operación sin entregar la respuesta al cliente. | Reintenta clave y huella, luego con otra huella. | Recupera el comprobante original y la intención distinta produce conflicto. |
| Fallo de auditoría | Provoca un error controlado en la llamada a auditoría antes del commit. | Lee después del rollback y reintenta con auditoría restaurada. | Movimientos, autorizaciones consumidas, facturas, comprobantes y asignaciones ausentes tras rollback. Un único éxito tras reintento. |

En cada caso, iniciar A con `BEGIN` y configurar una ventana de espera después de invocar la RPC. Iniciar B antes de que A confirme. Comprobar con `pg_locks` que se esperaba el bloqueo previsto. Configurar tiempo límite local para detectar ciclos. Inspeccionar filas y saldos únicamente en la copia sintética. Repetir con reintento tras rollback, actor no autorizado, sucursal ajena y revisión modificada. Probar que el rol de servicio dispone solo de las RPC aprobadas y que los roles de navegador carecen de acceso directo.
