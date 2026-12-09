# Pruebas locales de PostgreSQL para 10 y 11

Usar exclusivamente una base sintética aislada. Verificar su nombre, host y procedencia antes de instalar copias de los archivos 10 y 11. Crear las copias fuera del árbol Git y retirar solo la excepción de cabecera en dichas copias. Las migraciones originales mantienen su protección. Inventariar actores sintéticos de cada rol, dos sucursales, un vehículo, una reserva, un alquiler, un taller y un usuario de cada perfil. Las autoridades deben leer fixtures persistidos y verificar identidad/revisión como en producción. Una simulación de fuente se instala solo en la base sintética.

Para cada caso, abrir sesiones A y B antes del commit de A. Ejecutar el arnés `10_11_concurrencia.sql` con distintos JSON y claves, usando `hold=6` en A y `hold=0` en B. Revisar bloqueos desde una tercera conexión. Repetir al invertir el orden. Verificar resultado, auditoría y comprobantes por conteos, con acceso administrativo dentro de la copia.

| Carrera | A / B | Aserción |
| --- | --- | --- |
| Urgencia vs Entrega | Registrar mantenimiento urgente / confirmar entrega del vehículo | El segundo flujo revalida y nunca deja confirmación incompatible con una urgencia previa. |
| Ingreso vs Reservas | Iniciar trabajo / confirmar reserva y leer aptitud | Listado afectado coherente; ninguna reserva reasignada por el escritor de taller. |
| Liberación vs urgencia | Liberar mantenimiento finalizado / registrar una urgencia | El inicio de un nuevo alquiler queda bloqueado por la fuente y el disparador. |
| Doble finalización | Finalizar dos veces con claves diferentes | Una finalización; la revisión vieja devuelve conflicto. |
| Inventario | Descontar dos cantidades cuya suma supera existencia | Stock no negativo, solo un descuento compatible. |
| Doble incidente | Repetir expediente, clave e intención / cambiar la intención | Resultado original en igualdad; conflicto si cambia. |
| Dos autorizaciones | Determinar el mismo cargo usando dos autorizaciones | Un solo origen económico vigente. |
| Evidencia | Dos intentos simultáneos con mismos bytes y clave | Una fila de evidencia, cada intento maneja únicamente su objeto. |
| Fallo de auditoría | Forzar excepción en append_audit / reintentar tras rollback | Operación, revisión, estado y comprobante se revierten juntos. |
| Permisos | Sesiones anon, authenticated y service_role | Roles de navegador no alcanzan tablas ni RPC sensibles, permisos y RLS efectivos. |
| Atribución | Intervalo único, ninguno y solapado en la hora exacta | Una atribución solo si existe coincidencia única; los otros casos quedan pendientes. |
