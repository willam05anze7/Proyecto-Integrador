# AutoRuta · 11 Notificaciones y alertas

## Alcance y fuentes

RF005 exige aviso anticipado sobre documentos y seguros, sin fijar días. RF018 exige cancelación por falta de adelanto según la autoridad de Reservas. RF022 exige aviso por atraso operativo y efecto en la siguiente reserva. RF035 exige confirmaciones, recordatorios de entrega/devolución, cancelaciones y avisos a responsables. RN022 confirma alerta del aceite a 4.500 km y mantenimiento a 5.000 km desde un hito verificado. CU-100 sustenta stock bajo y CU-117 el aviso de incidentes a dueño y Mantenimiento. En el Manual los avisos aparecen como acciones de sus casos de negocio.

| Fuente | Implementación y superficie | Verificación y habilitación |
| --- | --- | --- |
| RF005, revisión técnica | Evaluador usa el documento técnico más reciente de Flota, con vencido y proximidad cuando hay política aprobada. | Prueba aislada del cálculo. Pendiente catálogo real y `autoruta_notice_approved_lead`. |
| RF005, seguro obligatorio | Contrato de aviso previsto. | Flota debe acreditar cuál póliza es obligatoria y su versión. El nombre del seguro carece de autoridad. |
| RF018, RF035 | Evento idempotente para confirmación, recordatorios y cancelación. | Reservas debe publicar evento y destinatario en la transacción tras validar revisión y acreditación. No hay escritor de confirmación aquí. |
| RF022 | Tipo de aviso preparado. | Entrega y Reservas deben proveer devolución pactada vigente, evidencia de devolución y afectación de la reserva siguiente. La tolerancia económica no se aplica al aviso. |
| RN022 | Evaluación 4.500/5.000 km y urgencias registradas. | Prueba aislada de umbrales. Requiere `autoruta_verified_oil_service` para el último servicio. |
| RF029/RF031 | Disparador de cruce de stock bajo, alertas de urgencia. | Verificar trigger e idempotencia. Aviso de reserva afectada requiere su escritor de ámbito y destinatario. |
| RF032/RF033 | Disparador de incidente registrado y revisión posterior a dueño y personal de Mantenimiento de la sucursal. | Prueba real pendiente de instalar 11 y 12. El aviso omite fotos, deuda y responsabilidad. |
| RF027/RF028 | Contratos para mora y pendientes de garantía o reembolso. | Finanzas acredita cartera, conciliación y alcance. Cierre pendiente y avisos manuales requieren decisión de negocio. |

RD002 enlaza alertas de documentos, urgencias, reserva afectada, incidente, multa, mora y devoluciones. La bandeja consume avisos ya persistidos. Un aviso indica que la condición fue evaluada en ese momento. Flota y Mantenimiento conservan la autoridad de aptitud.

## API, frontend y alcance

Rutas bajo `/api/v1`: GET `/notifications` con límite/offset y filtro de no leídas, GET `/notifications/unread-count`, GET `/notifications/{uuid}`, POST `/notifications/{uuid}/read` y POST `/notifications/read-all`. FastAPI deriva el perfil, verifica sesión y origen en escritura. SQL verifica que el actor esté vigente y que el destinatario coincida. Las lecturas y cambios de estado no enumeran avisos ajenos. La campana carga el contador al entrar y al abrir. La bandeja se actualiza después de la lectura y conserva errores. Los detalles de expedientes permanecen en sus pantallas autorizadas. El modo demo mantiene su flujo aislado.

`NotificationService` coordina acceso y reglas. `NotificationReportRepository` llama RPC con parámetros tipados en el punto de entrada. `NotificationDispatcher` procesa una ejecución acotada. `FirebaseMessagingAdapter` usa HTTP v1 con credencial OAuth inyectada. `firebase_identity.py` verifica token, revocación, destinatario del token, emisor y proyecto con Firebase Admin inicializado por el despliegue. Firebase Admin y Google Auth requieren aprobación e instalación en el futuro entorno si siguen ausentes.

## Integración móvil

No se encontró proyecto Kotlin versionado en esta rama. Para Android, obtener token de identidad Firebase y token FCM por sus SDK autorizados. Enviar POST `/notifications/devices` con `Authorization: Bearer <ID token>` y JSON con `installation_id` UUID persistente en ese dispositivo y `token` FCM. Usar la misma instalación durante rotación. DELETE `/notifications/devices/{installation_id}` la desactiva de forma autenticada, antes de perder el ID token al salir. La API devuelve solo ID y estado. Nunca envíe identidad interna como parámetro. Un proceso administrativo separado debe acreditar el enlace único en `autoruta_firebase_customer`; el alta de enlace carece de ruta pública. El transporte push solo contiene el UUID del aviso. La app debe deduplicar por ese UUID y esperar un mecanismo autenticado de lectura móvil para abrir el expediente. Lang/preferencias por canal y revocación global de sesiones requieren política adicional.

## Persistencia, programación y reintentos

[SQL 12 bloqueado](12_notificaciones.sql) separa evento, aviso, dispositivo e intento. Claves únicas de origen, revisión y destinatario hacen idempotente la publicación. El aviso puede acompañar la transacción propietaria; solo los triggers de incidente e inventario se instalan automáticamente si existen 11 y 10. El despacho reclama con `FOR UPDATE SKIP LOCKED`, versión de dispositivo y lease. Aplica hasta cinco intentos y espera exponencial para fallos temporales. `UNREGISTERED` desactiva únicamente la versión usada. Autorización de proveedor fallida y ausencia de fuente se manejan separadamente; un resultado aceptado es un estado técnico. Una caída entre la aceptación y la confirmación puede causar reenvío. La lectura permanece independiente.

`python -m app.notification_worker --vehicle <id>` evalúa cada vehículo indicado (repetible). `--dispatch` reclama un lote. El programador externo deberá enumerar IDs autorizados en lotes y registrar la última ejecución. Falta aprobar frecuencia, zona y cron disponible. Ningún worker web inicia temporizadores. Las banderas de escritura y despacho quedan `false`; el proyecto Firebase se configura por entorno. La propuesta protege RLS y revoca acceso directo. Los tokens se resguardan en tabla privada; aprobar cifrado/rotación y retención antes de encender FCM.

Referencias de implementación: [HTTP v1 de FCM](https://firebase.google.com/docs/reference/fcm/rest/v1/projects.messages/send), [errores y tokens inválidos](https://firebase.google.com/docs/cloud-messaging/error-codes).
