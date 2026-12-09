# Reservas · verificaciones dirigidas

Base de revisión: `35562f2`. El merge `6fbeb82` integra 07/07b. Requisitos contrastados con el documento oficial, pp. 12–15.

| Requisito | Implementación y hallazgo | Solución y prueba |
| --- | --- | --- |
| RN001–005 | Cliente, edad, vigencia, antigüedad y bloqueo se consultan en Clientes/07. La licencia del titular no acredita a un conductor adicional. | Falta vincular el expediente documental de cada conductor a la revisión de la reserva. Aceptación con licencias y documentación separadas. |
| RN006–007 | El PDF establece un adelanto equivalente al 30%. Durante la integración se aprobó exigir al menos el 30% y subir exclusivamente una fracción de céntimo al siguiente céntimo. El callback revalida revisión, estado, vehículo y pago. | Python calcula con Decimal y 07c verifica la cotización nueva con numeric. 09a usa el importe persistido para Finanzas y Entrega. Bs 100,00 → 30,00, Bs 100,01 → 30,01, Bs 857,25 → 257,18, Bs 1.500,00 → 450,00. El umbral pactado permanece en reservas históricas. Los límites sobre parciales, excedentes y devoluciones mantienen sus reglas vigentes. |
| RN008 y RN030 | 07 incorpora margen de dos horas, exclusión GiST, bloqueo del vehículo y revisión de extensión. | La prueba de dos sesiones queda pendiente de ejecución. Limpieza, incidentes y mantenimiento requieren validación conjunta sobre el inventario aislado. |
| RN009–011 | Tarifas produce el desglose y 07 conserva revisión, moneda, extras, garantía, plan y términos. | La elección automática del beneficio más alto requiere acreditar qué beneficios aplican a cada cliente y respetar los permisos. No se recalcularon expedientes históricos. |
| RN018–020 | 07 calcula el reembolso previsto con los tramos 100/50/0 y separa custodia. | 09a descuenta reembolsos, devoluciones, deducciones y reversos persistidos que tengan trazabilidad suficiente. El escritor de reembolso efectivo sigue pendiente. |
| RN025 | 07 espera `autoruta_cobranzas_elegibilidad_reserva(integer,integer,numeric)`. Cliente tiene límite y plazo, pero falta una autorización vigente del dueño y la certificación de cartera completa. | Conservar el rechazo ante datos incompletos. Aceptar tras validar crédito, imputaciones acreditadas, mora y reservas concurrentes con el bloqueo compartido de cartera. |
| RN032 | `owner` es el actor de negocio y corresponde al perfil Administrador habilitado en la implementación actual. | Se conserva el permiso existente para publicar términos. |

## Enlace y ensayo

Orden para esta prueba: 01–07c → núcleo 08 → núcleo financiero 09 → enlace 09a → enlace 09b. Las protecciones en los archivos SQL previos se mantienen. El modo opcional instala los núcleos en una base desechable local. Inserta movimientos sintéticos para probar la lectura, el callback y la lista de candidatos en el ámbito de Entrega. La acreditación de un proveedor y el escritor financiero completo requieren otra prueba.

```powershell
$env:AUTORUTA_RUN_ISOLATED_TEST = '1'
$env:AUTORUTA_TEST_FINANCE_LINK = '1'
node .\docs\migraciones\pruebas\07_reservas.cjs
```

El ensayo requiere el [servidor aislado para Windows](pruebas/POSTGRESQL_AISLADO_WINDOWS.md) y el módulo Node `pg`. Crea una base sintética nueva, que se conserva para inspección. Para ejecutar la batería anterior de Reservas, quitar `AUTORUTA_TEST_FINANCE_LINK` de la sesión. La consulta [00_inventario_integracion.sql](verificaciones/00_inventario_integracion.sql) se ejecuta completa en Supabase SQL Editor autorizado y solo consulta el catálogo. Compartir los resultados del catálogo para cotejar firmas, permisos y evidencias de instalación.
