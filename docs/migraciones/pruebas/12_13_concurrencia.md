# Ensayo PostgreSQL y FCM para 12–13

Usar una copia local sintética con nombre terminado en _synthetic. En copias temporales fuera del repositorio, aplicar los prerrequisitos verificados y retirar solo la excepción inicial para el ensayo. Las migraciones originales permanecen bloqueadas. No usar Firebase real; las pruebas HTTP aisladas de FCM inyectan un transporte sintético.

| Ensayo | Sesiones / acción | Esperado |
| --- | --- | --- |
| Generación concurrente | A y B ejecutan el evaluador para el mismo vehículo y documento en el mismo ciclo. | Una fila evento y un aviso por destinatario. |
| Workers simultáneos | A reclama con arnés hold=6, B reclama mientras A mantiene su transacción. | IDs de trabajos disjuntos, sin exponer tokens en la salida. |
| Lease recuperable | Comprobar una tarea reclamada antes del vencimiento; simular expiración con fixture controlado; reclamar de nuevo. | No reclamar antes de vencer; nuevo lease y rechazo de finalización antigua. |
| RLS | Dos clientes y un empleado. Intentar lectura de un aviso ajeno y acceso directo desde anon/authenticated. | El aviso ajeno devuelve 404, navegador carece de acceso a tablas o RPC privilegiadas. |
| Rollback | Forzar excepción sintética en append_audit, marcar leído o registrar dispositivo; revertir la excepción. | La fila protegida conserva su estado anterior. |
| Bifurcación de token | Rotar token mientras existe trabajo de la versión anterior. | El token nuevo no se desactiva por respuesta del anterior. |
| RF037 | Dos monedas, pago registrado, pago acreditado, garantía, reembolso y reversión sintéticos. Reportar intervalo exacto. | Sólo los cobros acreditados aparecen como brutos; garantías y ajustes quedan separados y sin suma entre monedas. |
| Mantenimiento e incidentes | El mismo gasto figura como reparación y costo de taller vinculado. | La proyección de costos registra sólo el origen de taller. |
| Límites y navegación | Pasar fin igual a inicio, sucursal ajena, vehículo ajeno y parámetros válidos. | Rechazos de valor/alcance; resultados deterministas dentro de filtros. |

Para el ensayo de informe use `SELECT public.autoruta_business_report(actor,sucursal,'financial','{"start":"2026-12-01","end":"2027-01-01"}')` con identificadores sintéticos y coteje la tabla anterior. Coteje los conteos de auditoría y duplicidad con las verificaciones posteriores 12 y 13.
