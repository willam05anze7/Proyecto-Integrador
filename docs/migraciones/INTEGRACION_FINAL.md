# AutoRuta · Inventario de integración definitiva

Este inventario corresponde a la rama local. La matriz distingue implementación local, persistencia propuesta y validación real. Los cambios de ramas, instalación y habilitación quedan fuera de esta ejecución.

| Módulo / requerimiento | Backend y frontend | Persistencia/RPC | Autorización y auditoría | Pruebas / estado real | Dependencia, bandera y acción |
| --- | --- | --- | --- | --- | --- |
| 01 Seguridad | Supabase Auth, sesiones, roles y usuarios | 01–02 | Autorización central y auditoría | Integrado en dev según el contexto; suites aisladas | Contrastar sesiones, recuperación, RLS y perfiles en instancia final. |
| 02 Sucursales RF003 | Configuración y horarios | 03 | Administrador y bitácora | Integrado según el contexto | Inventariar sucursales y políticas de ventana. |
| 03 Flota RF004–006 | Vehículo, seguros, documentos y traslado | 04 y contratos operativos | Permisos por acción y trazas | Integrado parcialmente según el contexto | Acreditar seguro obligatorio, vínculo de Storage y autoridad de traslados. |
| 04 Clientes RF008–014 | Directorio y perfil propios en modo real. Proyección parcial para Entrega. | 05 en Git. Enlace correctivo bloqueado. | Sesión propia, alcance de sucursal y proyección de auditoría. | Código y pruebas aisladas. Instalación sin verificar. | Evidencia de identidad, antigüedad, conductores y crédito. |
| 05 Tarifas RF015–016 y RN006 | Catálogo y cotización remota. Adelanto exacto de 30 %. | 06 en Git. Instalación sin verificar. | Acciones y descuentos sujetos a roles. | Código y pruebas aisladas. | Reservas debe congelar precio y moneda. Cargos requieren políticas verificables. |
| 06 Reservas RF015–019 | Backend, catálogo, asistente, Mis reservas y mostrador integrados en `6fbeb82`. | 07/07b en Git. 09a enlaza los movimientos acreditados de 09. | Actor, sucursal, revisión y exclusión por vehículo. | Suites locales aprobadas. Ensayo PostgreSQL de 09a pendiente. | Acreditación externa persistida, plazos, decisión de precisión monetaria y cartera empresarial verificable. |
| 07 Entrega RF020–023 | Entrega, devoluciones, cargos y evidencia locales | 08 bloqueada | Sesión, expediente y bitácora | Aisladas; PostgreSQL/Storage pendientes | Aptitud, confirmación, custodia, evidencia y fuente financiera. Escrituras apagadas. |
| 08 Finanzas RF024–028 | Pagos, garantías, cartera, caja y facturación locales | 09 bloqueada | Roles, idempotencia y auditoría | Aisladas; escritores y PostgreSQL pendientes | Autoridades de acreditación, resoluciones, cierres, sobrantes y fiscal. Escrituras apagadas. |
| 09 Mantenimiento RF029–031 | Taller, repuestos, aptitud y mantenimiento | 10 bloqueada | Roles, concurrencia y auditoría | Aisladas; PostgreSQL pendiente | Autoridades para inicio/liberación, hito de aceite, talleres y stock. Escrituras apagadas. |
| 10 Incidentes RF032–034 | Reporte, evidencia, resolución y multa | 11 bloqueada | Expediente, bucket privado y auditoría | Aisladas; PostgreSQL/Storage pendientes | Póliza, responsabilidad, atribución temporal, cargos, cobro y retención. Escrituras/evidencia apagadas. |
| 11 Notificaciones RF005/022/035 | Campana, bandeja, worker y móvil por contrato | 12 bloqueada | Destinatario, sesión, lease y auditoría | Aisladas y FCM simulado; persistencia sin ejecutar | Firebase/ADC, enlace cliente, autoridades, política de anticipación y cron. Bandera doble desactivada. |
| 12 Reportes RF036–037, RD001–010 | Dashboard, reportes, PDF/XLSX y bitácora | 13 bloqueada | Dueño y sucursal; bitácora central | Aisladas; SQL real pendiente | Certificar cartera, ocupación, reconocimiento de ingresos, datos de 04–06 y cobertura de auditoría. |

## Dependencias y orden propuesto

```mermaid
flowchart LR
  A["01–04 base"] --> B["05–07 compañeros"]
  A --> M["10 Mantenimiento"]
  B --> F["09 núcleo financiero"]
  M --> I["11 Incidentes"]
  B --> E["08 Entrega"]
  F --> E
  M --> E
  E --> X["Enlaces de cargos y autoridades"]
  F --> X
  I --> X
  I --> N["12 Notificaciones"]
  M --> N
  X --> R["13 Reportes"]
  N --> R
```

08, 09, 10 y 11 conservan sus bloqueos. 12 usa 01–04 y puede crear la bandeja antes de que existan todos los escritores; instalar después de 10–11 permite habilitar los triggers de origen una vez revisados. 13 puede proyectar flota y alquileres desde la base. Las fuentes financieras y los agregados superiores requieren sus migraciones y autoridades. Los mecanismos de ejecución 08/09/10 conservan su cadena de auditoría acumulativa. Enlaces pendientes deben respetar sus ACL y envoltorios.

## Secuencia de aceptación e instalación

1. Tomar como base la integración de Clientes, Tarifas y Reservas registrada en `6fbeb82` y verificar sus contratos en el entorno aislado.
2. Ejecutar verificaciones previas contra un inventario real autorizado de solo lectura, y preparar una instancia sintética desechable.
3. Conectar las autoridades y terminar los escritores pendientes de entrega, acreditación, custodia, cobros, ajustes y cargos. Confirmar códigos de auditoría y políticas de retención.
4. Revisar el orden topológico y aplicar copias de ensayo autorizadas en instancia aislada; probar RLS, rollback, bloqueos, concurrencia y datos históricos.
5. Verificar Storage privado, integridad y compensación. Verificar enlace Firebase, credenciales ADC, programador y prueba acordada de FCM sin usuarios reales.
6. Revisar secretos, sesiones, permisos y privacidad del payload. Aplicar en Supabase solo con autorización después del ensayo y verificar cada migración.
7. Activar gradualmente por dependencia: lecturas, escritores autorizados, evidencias y luego despacho programado. Ejecutar los cinco escenarios completos y revisar auditoría.

## Escenarios reproducibles para integración definitiva

| Escenario | Recorrido | Aserción |
| --- | --- | --- |
| Alquiler completo | Alta cliente → disponibilidad → reserva/precio → adelanto/acreditación → confirmación → garantía → entrega → devolución/cargos → liquidación → devolución de garantía → comprobante/factura → reportes/auditoría. | Autoridades y actores coinciden; se separan cobros, garantía y factura. |
| Cancelación | Reserva/adelanto → cancelar → determinar reembolso y devolver garantía → registrar devolución efectiva → historial → aviso y auditoría. | Aplicar umbrales RN018–RN020 y método original. Un reembolso pendiente carece de efecto de caja. |
| Mantenimiento | Hito y kilometraje → alerta → programación → ingreso → bloquear operaciones incompatibles → finalizar → aptitud/liberación → costos. | Aviso deduplicado; resultado persiste aunque el vehículo siga bloqueado. |
| Incidente | Alquiler → reporte/evidencia → evaluación → taller si aplica → cargo autorizado → liquidación financiera → avisos, reporte y auditoría. | Evidencia privada y un único origen cobrado. Pendiente conserva importe nulo. |
| Empresa | Crédito autorizado → reserva/alquiler → obligación → factura consolidada si corresponde → pago → saldo/mora → validación de nuevas reservas → reporte. | Cartera completa y autorización vigente, con moneda y vencimiento verificados. |

Escenarios preparados. Carecen de ejecución integral hasta disponer de autoridades, PostgreSQL aislado, Storage y entorno Firebase aprobados.

## Primera fase de integración de Clientes y Tarifas

- [Auditoría RF y RN](AUDITORIA_MODULOS_04_05.md), [contrato de Reservas](CONTRATO_RESERVAS_INTEGRACION.md), [inventario SQL de solo lectura](verificaciones/00_inventario_integracion.sql) y [escenarios PostgreSQL](pruebas/05_06_enlace_escenarios.md).
- El ensayo de los enlaces usa 01–07c → 08 → 09 → 09a → 09b. El enlace correctivo 05/06 conserva su verificación propia. Los pasos 10/11 aportan aptitud y cargos, y 12/13 consumen hechos de esas fuentes. Cada enlace se verifica después de instalar ambos extremos en el entorno aislado.
- Los escritores de Finanzas quedan condicionados a movimientos acreditables, expediente versionado, políticas confirmadas, autorización y bitácora en la misma transacción. El enlace de Clientes está protegido y requiere verificar catálogos, permisos efectivos y rollback antes de activar las escrituras.
