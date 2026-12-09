# AutoRuta · 12 Reportes y auditoría

RF036–RF037 y CU-125–CU-131 asignan reportes, exportación y bitácora al Administrador. RF027–RF028 aportan cartera y caja. El DDL versionado y las ampliaciones 08–11 son propuestas y fuentes de compatibilidad. Los indicadores se publican por sucursal y período local de La Paz con fin exclusivo. Los reportes muestran la falta de autoridad con una nota, y no suplen importes ausentes.

La copia Word y el PDF oficial coinciden en los RD revisados. El Manual conserva RNF001 con una arquitectura AWS y el diagrama de despliegue de referencia, mientras esta ejecución aplica la infraestructura aprobada del repositorio, Supabase y Firebase móvil. El alcance textual de los casos de uso se verificó en el PDF del Manual. No se contrastaron visualmente las figuras UML completas de componentes, despliegue y todos los diagramas de estados; las decisiones de nuevas rutas y actores se apoyan en el texto de requisitos y casos de uso.

## Trazabilidad RD001–RD010

La API usa GET `/reports/{kind}` con `start,end,vehicle,grouping,offset,limit`. El dueño de la sucursal se valida en FastAPI y PostgreSQL. Los cobros se pueden agrupar por día, mes, año, vehículo, empleado o método. Todas las filas monetarias se proyectan como texto a partir de NUMERIC. La pantalla `RemoteDecisions` muestra estado, notas, medidas y filtros. `test_notification_reports.py` verifica sesión, fechas, origen y PDF; las fórmulas SQL quedan sujetas a fixtures de PostgreSQL.

| RD | Fuente y fórmula | Ruta/grupo y estado |
| --- | --- | --- |
| RD001 | Conteo de flota actual por estado y alquileres registrados por fecha efectiva. Cobro bruto es suma acreditada por fecha efectiva y moneda. | dashboard. Parcial. Falta histórico de ocupación, comparación mensual completa, alquiler activo canónico, atrasos y cartera certificada. |
| RD002 | Avisos por fuentes verificadas, incidentes de sucursal y urgencia del historial. | notifications e incidents. Faltan seguros clasificados, alertas de mora y afectaciones de Reservas. |
| RD003 | Costos finales registrados por vehículo y taller. Cobros por vehículo filtrables. | vehicle-profitability. Parcial. No calcula rentabilidad neta ni inventa costos/tiempo fuera de taller. |
| RD004 | Cobros brutos por día dentro del período. Reservas vinculadas a alquileres de la sucursal por estado. | revenue y reservations. Falta versión tarifaria y temporada autorizada para ventas por temporada. |
| RD005 | Conteo actual por estado y sucursal, con filtro de vehículo. | fleet. Falta inventario temporal, categoría histórica e intervalos sin duplicidad. |
| RD006 | Conteo de alquileres registrados por cliente en el período. | customers. Parcial. Falta clasificación cliente frecuente/empresa y monto conciliado. |
| RD007 | Suma de costo final registrado y comparación estimado/cobrado de trabajos completados, por mes, vehículo, taller y moneda. | maintenance y costs. Falta duración completa fuera de servicio. |
| RD008 | El sistema conserva conteos operativos y ajustes efectivos por separado. | Parcial. Cuantificar pérdidas requiere una definición de ingreso contrafactual y fuentes de penalidades e inactividad. |
| RD009 | Diferencia de efectivo es contado menos apertura menos flujo esperado. Auditoría paginada por actor/sucursal. | cash-closings y audit-events. Faltan consolidado multifuente por empleado y descuento por autorizador verificado. |
| RD010 | Cobros brutos acreditados por fecha, ajustes y garantías separados, alquileres, mantenimiento, incidentes y flota. | monthly-summary, PDF y XLSX. Parcial. Cartera neta y conciliación dependen de fuentes financieras autorizadas. |

`ReportService` usa la RPC en [SQL 13](13_reportes_auditoria.sql) y valida el formato y tamaño. El adaptador opcional `autoruta_business_authoritative(actor,branch,kind,filters)` puede incorporar fuentes verificadas. Cartera sin acreditar enumera únicamente importe original de obligaciones registradas cuando la tabla existe, con la incompletitud señalada. La factura y la garantía quedan separadas de ingresos. Un gasto de mantenimiento registrado no demuestra pago al taller. Los gráficos usan aproximación solo entre valores de la misma moneda o unidad y la tabla preserva el texto exacto.

## Exportación y auditoría

GET `/reports/{kind}/export` crea un PDF binario paginado en memoria con los mismos filtros y permisos que GET del reporte. El XLSX reutiliza el generador existente y descarga la página visible con período, fecha, sucursal y notas. Las cadenas se codifican como celdas de texto, incluso si comienzan con signos de fórmula. Las exportaciones respetan los límites de grupos y filas. Falta aprobar si se exige auditoría por cada descarga y exportación completa en un solo archivo.

La bitácora usa `autoruta_audit_event`, `autoruta_append_audit`, `AuditRepository` y GET `/audit-events`. Se ampliaron los campos permitidos y entidades que la API ya puede deserializar de 08–10. La consulta agrega sucursal donde entre los valores filtrados está registrada, tipo de entidad e ID. Los históricos sin sucursal conservan su clasificación. Se mantuvo el acceso histórico de Administrador de la bitácora existente; los reportes nuevos quedan por sucursal. Confirmar el alcance multisucursal antes de ampliar la autorización. Los índices propuestos preservan ACL y filtros existentes. La migración 13 conserva los wrappers acumulativos anteriores y revoca mutaciones directas. Retención, correlación transversal y autoría histórica incompleta requieren decisiones. No se crean eventos ficticios para completar datos.

## RN, RNF y validación

RN021 distingue aptitud de estado; RN022 exige fuente de aceite; RN023/RN024 requieren decisión autorizada sobre responsabilidad. RN031 conserva la separación de factura y cobro. RNF004 exige transacciones concurrentes verificables, RNF005–007 respaldan permisos/privacidad/auditoría, RNF009 deja pendiente la retención, RNF010 respalda traducciones y RNF013–015 sustentan políticas aprobadas, zona y errores explícitos. Los objetivos RNF002–003, RNF008 y RNF016–018 requieren pruebas de disponibilidad, rendimiento, recuperación y operación final. Se preservan los esquemas y RLS previos. El inventario previo y posterior y las pruebas PostgreSQL quedan preparados.
