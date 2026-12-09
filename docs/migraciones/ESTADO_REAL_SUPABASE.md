# Estado de Supabase · evidencia disponible

## Contraste por MCP

Proyecto confirmado: `Alquiler_Vehiculos` (`lnxcnpggjkqbgubtczrj`), PostgreSQL 17.11. Se ejecutaron 00 y 01 como consultas separadas por conjunto de resultados en transacciones `READ ONLY`, más una ampliación del catálogo. Resultado: 40 tablas públicas, todas con RLS, 49 funciones `autoruta_` y sin `supabase_migrations.schema_migrations`. El alcance confirma estructuras, firmas y permisos visibles, sin afirmar un historial de instalación inexistente.

| Migraciones | Clasificación derivada del catálogo |
| --- | --- |
| 01–04 | Núcleos presentes por marcadores de identidad, bitácora, configuración y flota. La equivalencia completa de cada versión queda sin confirmar. |
| 05 y 06 | Clientes tiene su RPC y trigger de auditoría. Tarifas tiene las cuatro tablas de configuración y las RPC de edición y autorización. Núcleos presentes con equivalencia completa por contrastar. |
| 07 | Núcleo presente: columnas nuevas de expediente, revisión y anticipo, trigger de revisión, índice de exclusión y RPC de disponibilidad y confirmación. |
| 07b y 07c | 07b pendiente: existe la tabla de políticas de 07 y falta la firma de publicación. 07c pendiente: falta `autoruta_bob_advance(numeric)`. |
| 08, 09 y enlaces 09a–09d | Pendientes y protegidos para instalación. Existen alquiler, devolución y pago base. Pago tiene `numeric(10,2)` y carece de las columnas de acreditación de 09. Faltan las tablas del libro financiero y la evidencia de 08, así como las RPC buscadas. |
| 10–13 | Pendientes según marcadores: existen mantenimiento e incidente base, y faltan las estructuras de cargos de incidentes, bandeja y proyecciones consultadas. |

`app_acta` referencia alquiler, devolución, reserva y usuario. `app_incidente` referencia incidente y reserva. `app_sucursal_ubicacion` referencia sucursal. `app_dispositivo` tiene índice de usuario sin FK pública declarada. Las cuatro tienen RLS y carecen de políticas de fila declaradas. El catálogo también muestra que alquiler, devolución y pago solo tienen su índice primario. Estos objetos y sus datos se preservan.

El inventario manual reporta PostgreSQL 17.11, 40 tablas públicas con RLS, 48 funciones `autoruta_` y ausencia de `supabase_migrations.schema_migrations`. Los objetos informados de Identidades, Seguridad, Sucursales, Flota, Clientes, Tarifas y Reservas son evidencia parcial. El inventario no permite deducir qué scripts se ejecutaron completos.

Conservar `app_acta`, `app_dispositivo`, `app_incidente` y `app_sucursal_ubicacion`. Sus dependencias y titularidad móvil todavía se deben contrastar.

## Consulta para ChatGPT

Ejecutar [01_estado_finanzas_entrega.sql](verificaciones/01_estado_finanzas_entrega.sql) completo y devolver las dos tablas de resultados. El script consulta el catálogo dentro de `BEGIN READ ONLY` y devuelve metadatos y huellas de funciones, sin consultar filas de negocio ni mostrar cuerpos.

| Objetos | Motivo y resultado esperado |
| --- | --- |
| `autoruta_write_reservation`, `autoruta_reservation_payment_terms`, `autoruta_confirm_paid_reservation` | Confirmar las firmas reportadas y si existe el cálculo 07c. Si hay diferencias, solicitar a ChatGPT la definición exacta únicamente de la función discrepante para contrastarla antes de preparar cambios. |
| `pago`, `autoruta_finance_receipt`, `autoruta_guarantee_movement`, `autoruta_finance_adjustment`, `autoruta_finance_authorization`, proyección y callback | Saber si el núcleo 09 existe completo o si hace falta una corrección dirigida. Se esperan columnas de acreditación, ajustes y custodia antes de habilitar 09a. |
| `autoruta_operation_actor`, `autoruta_operation_evidence`, `autoruta_handover_authoritative` | Contrastar 08 y el consumidor de 09b. Verificar ámbitos de ejecución y existencia de las tablas de evidencias. |
| `autoruta_finance_authoritative`, `autoruta_reservation_finance_summary`, `autoruta_cobranzas_elegibilidad_reserva` | Distinguir las nuevas lecturas de 09c y la autoridad crediticia aún pendiente. Nunca sobreescribir objetos remotos existentes sin comparar la definición. |
| Las cuatro tablas `app_*` | Identificar dependencias entrantes y salientes por FK y preservar sus datos. Solicitar al responsable móvil cualquier dependencia externa que el catálogo no refleje. |

## Enlace 09c preparado

[09c_lecturas_financieras.sql](09c_lecturas_financieras.sql) depende de 09 y 09a. Usa 09a para el resumen neto de adelanto y custodia. Conecta el ámbito para listar movimientos y consultar comprobantes del núcleo 09. Las RPC comprueban rol y sucursal. El flujo queda cerrado ante un alcance ajeno o una proyección no verificable.

**Verificación previa.** Ejecutar la consulta anterior y comparar firmas, ACL, estado de 09/09a y ausencia de los nuevos símbolos. Examinar también los consumidores de `autoruta_guarantee_balance`. Si falta un objeto requerido, preparar una corrección dirigida según las diferencias del catálogo.

**Riesgo.** El backend actualizado llama a la RPC nueva para el resumen. Desplegarlo antes de verificar dicha RPC deja esa lectura indisponible. Los movimientos históricos sin datos verificables pueden producir indisponibilidad legítima.

**Verificación posterior.** Volver a ejecutar el inventario. La RPC de resumen debe estar disponible para `service_role`, con las funciones internas sin acceso directo de roles de aplicación. Ejecutar el ensayo aislado para verificar saldo neto, aislamiento por sucursal y permisos efectivos.

**Autorización.** El archivo conserva un bloqueo de instalación. La aplicación remota exige cotejar el catálogo, completar el ensayo aislado y obtener autorización expresa para el SQL resultante.

## Escritor de acreditación aprobado y preparado

[09d_acreditacion_pagos.sql](09d_acreditacion_pagos.sql) crea la tabla privada de evidencias y comprobantes `autoruta_payment_accreditation`, enlaza la autoridad de registro con la anotación inicial y agrega `autoruta_accredit_advance`. El endpoint y formulario de Cajero envían la revisión, una clave idempotente y el PDF de conciliación para métodos digitales. Para efectivo el escritor genera el comprobante de caja persistido. El documento digital se limita a 128 KiB, se conserva fuera del alcance de los roles de aplicación y su huella se usa junto a la referencia operativa para evitar duplicados. El flujo cubre adelantos por el importe pactado, con revisión y plazo válidos. Parciales, excedentes, correcciones y reversiones mantienen sus restricciones.

**Orden técnico.** Completar 07b y 07c mediante scripts separados previa comparación. Después ensayar 08 → 09 → 09a → 09b → 09c → 09d, conservando las tablas móviles y conciliando los objetos existentes. Antes de autorizar el SQL final de 09d, comprobar la firma del callback, las ACL, el contrato del rol Cajero en 09, el tamaño y escala de pago, el esquema de bitácora y la custodia de documentos de conciliación.

**Riesgo y verificación posterior.** El despliegue de aplicación debe coordinarse con las RPC. Los pagos legados conservan su historial y requieren conciliación previa si impiden una proyección verificable. Verificar en catálogo RLS y ACL de la evidencia y la firma del escritor. Ejecutar en PostgreSQL aislado el caso registro por Vendedor → rechazo de acreditación por Vendedor → acreditación por Cajero → confirmación → reintento, y probar además expiración, colisión de evidencias, pago ajeno y rollback. Los scripts conservan sus bloqueos y quedan sujetos a autorización individual después del ensayo.
