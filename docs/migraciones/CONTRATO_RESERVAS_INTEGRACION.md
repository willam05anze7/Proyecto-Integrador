# Contrato de integración · módulo 06 Reservas

La integración consume el módulo del compañero. Este documento define requisitos y nombres propuestos, sin instalar una migración 07 ni crear rutas alternativas de Reservas.

| Requisito | Campo o estado | Fuente actual y obligación |
| --- | --- | --- |
| RF015–019 | `id_reserva`, `id_cliente`, `id_vehiculo`, `fecha_inicio`, `fecha_fin`, `estado`, `fecha_reserva` | Existen en reserva. Acreditar identidad y estados efectivos con revisión. `id_sucursal_recogida`, `id_sucursal_devolucion` deben persistirse o derivarse de fuente inmutable y autorizada. |
| RN001–005/RN012 | Perfil de conductores autorizado, documentos, emisión de licencia y fecha válida hasta regreso, experiencia | Cliente declara nombre, nacimiento, número y vencimiento; faltan emisión acreditada, documento verificado y asignación de todos los conductores. Una fila de cliente no acredita la lista. |
| RF017/RN009–011/RN026–027 | `confirmed_price`, `currency`, `terms_version`, extras con cantidades/importes, descuento y autorización, `deposit_required`, plan y km incluidos, política versionada | Tarifas entrega una cotización prospectiva. Reservas congela las condiciones pactadas, sin recalcular desde el catálogo actual. Los extras históricos de reserva son sólo parte de la fuente. |
| RN006–007 | `advance_required`, `created_at`, `expires_at`, evidencia de acreditación | Fórmula 30% exacto sobre el total confirmado. Vence a las 24 horas de la creación sin adelanto acreditado. Persistir hora efectiva, revisión y evidencia. Política de pago tardío y redondeo requiere autorización. |
| RF018/RN006 | Confirmación y vencimiento | `autoruta_confirm_paid_reservation(integer,integer,integer,text,integer)` es el contrato de 09. Debe consumir acreditación persistida, validar importe, revisión, ventana, disponibilidad y estado bajo el mismo bloqueo. |
| RF019/RN018–020 | Cancelación, no presentación, cambio y extensión | Evento inmutable con hora efectiva, estado anterior/nuevo, revisión, actor y referencia. Pagos determina reembolso según la política, sin provocar la transición. |
| RF015/RN008/RN021/RN030 | Disponibilidad, siguiente reserva, intervalos y bloqueos | Adquirir bloqueo de vehículo antes de confirmar o extender. Respetar disponibilidad, aptitud, conflictos y margen. Consumir la función común de aptitud; una fuente desconocida no autoriza. |
| RF014/RN025 | Crédito, mora, consumo y vigencia | Confirmar empresa habilitada y crédito al reservar bajo el bloqueo compartido del alcance de cartera. Validar límite y plazo aprobados. Un saldo no verificable no constituye saldo cero. |

## Consumidores y aceptación

- **07 Entrega y devolución.** `ReservationForHandover` y `RentalTerms` deben validarse por sucursal y revisión. Reutilizar el contrato `autoruta_handover_authoritative` de 08 y aportar documentos, conductores, horarios pactados y condiciones congeladas. Para devolución entregar próxima reserva confirmada y política vigente del expediente.
- **08 Finanzas.** Mantener `autoruta_finance_authoritative` y la confirmación transaccional con evidencias. Para liquidación aportar estado y revisión, pagos, cargos, autorizador y evidencia; sin respaldo, el escritor rechaza. La numeración fiscal y la conciliación siguen su política propia.
- **09–10 Taller e Incidentes.** Proporcionar lista de reservas afectadas sin mutarlas desde Taller. Atribuir multa por intervalo real, con resultado desconocido si no hay coincidencia única. Verificar vehículo, alquiler y sucursal en la fecha efectiva, no por la reserva vigente hoy.
- **11–12 Notificaciones y Reportes.** Publicar el evento de negocio con destinatarios verificados en la misma transacción, con clave por origen y revisión. Para reportes de reservas aportar sucursal y estado histórico autorizados; no derivarlos de la ubicación actual del vehículo.

El orden global de bloqueo es Vehículo → Reserva → Alquiler → Dependencias. Las acciones revalidan los datos después de bloquear y comparten clave idempotente, huella de intención, comprobante y auditoría en la transacción. Pruebas de aceptación: confirmación simultánea, vencimiento en límite exacto, bloqueo y taller concurrentes, reintento con cambio de huella, descuentos/terminología congelada y reserva en mora.
