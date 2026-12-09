# Ensayo de integración 05–06

Usar exclusivamente una base PostgreSQL local y sintética, con 01–04 y las copias autorizadas de 05, 06 y del enlace. Conservar intacta la excepción de cabecera del archivo de despliegue. Ejecutar primero la verificación de catálogo `00_inventario_integracion.sql` y cotejar el historial de instalación. Estos casos quedan preparados, sin ejecución real.

- Dos estados incompatibles sobre el mismo cliente. En A ejecutar el cambio dentro de BEGIN y retener la fila; en B ejecutar otro cambio con un Administrador sintético. Comprobar orden de estados, consistencia del motivo privado y resultado de la auditoría. En una segunda pasada provoque un fallo de auditoría y compruebe que estado y motivo retroceden.
- Autoedición en copia sintética. Probar rol de navegador sin acceso al RPC y service_role llamando con cliente activo de la sesión. Rechazar campos desconocidos, teléfono inválido, perfil bloqueado y usuario dual.
- Dos actualizaciones de temporadas solapadas. Probar en sesiones simultáneas y cotejar que el mecanismo de exclusión de 06 protege períodos. Probar además una cotización autorizada y rechazar una alternativa con llaves o subtotal modificados.
- Aplicar el enlace, 09, 08, 10, 11, 12 y 13 en el orden aprobado de la copia. Ejecutar lecturas de auditoría por entidades de 05/06 y 07–12. No deben aparecer nombre o número de documento en instantáneas de Cliente. Verificar wrapper, grants, RLS e índices desde el inventario.
- Con autoridad simulada solo en base de prueba, comprobar elegibilidad declarada, licencia vencida, lista incompleta, plan de kilometraje, precio versionado, 30% exacto y garantías separadas. Probar competencia de entrega y mantenimiento con el candado habitual.
