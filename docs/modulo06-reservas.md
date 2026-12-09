# Módulo 06 · Gestión de reservas

Rama `feature/reservas`, basada en `origin/dev` con Clientes y Tarifas. El catálogo, la ficha, el asistente, Mis reservas y el panel de mostrador usan las API reales con `NEXT_PUBLIC_USE_MOCKS=false`. El modo demo existente conserva su comportamiento.

## Fuentes y decisiones

- Fuente primaria revisada: *Documento Oficial Auto Ruta*, RF015–RF019 (p. 8), RN001–RN032 (pp. 12–15), casos de uso (pp. 73–84) y UML «Estados de la Reserva» (p. 125). El DDL conserva `pendiente` como representación de «pendiente de pago». El UML incorpora `no presentada`. Entrega y Devolución conservan las transiciones a `en curso` y `finalizada`.
- RN006–RN008 fijan un anticipo acreditado de al menos el 30 % según el UML, 24 horas desde la creación y un margen de dos horas. RN018–RN020 aplican el 100 % desde 48 horas, el 50 % antes del día de recogida con menos de 48 horas y el 0 % el mismo día o ante inasistencia. El dueño puede autorizar una excepción a este último tramo y se registra su identidad, motivo y fecha. La garantía en custodia se devuelve íntegra. Pagos debe ejecutar las devoluciones por el medio original según RN014.
- Las reservas confirmadas se pueden reprogramar y el personal de mostrador puede reemplazar un vehículo impedido por otro apto de la misma categoría. En curso se permite extender la devolución, con nueva cotización y margen. Se conserva el importe de anticipo pactado después de confirmar. La reserva nueva usa la sucursal del vehículo para ambas operaciones. La reasignación intersucursal, los avisos y el ajuste financiero por cambios quedan para las integraciones correspondientes.
- RF016 admite web, aplicación móvil, mostrador, teléfono, WhatsApp y redes. Los códigos persistidos son `web`, `movil`, `mostrador`, `telefono`, `whatsapp` y `redes`. Los últimos tres se registran desde mostrador. Las reservas históricas conservan su estado y canal. Las que carecen de sucursal o condiciones persistidas requieren conciliación histórica.

[DDL de referencia](esquema_supabase.sql) · [Notas de frontend](ENTREGA_FRONTEND.md) · [Clientes](modulo04_clientes.md) · [Tarifas](modulo05-tarifas.md) · [Contrato de Entrega y Devolución en su rama](https://github.com/willam05anze7/Proyecto-Integrador/blob/feature/entrega-devolucion/docs/migraciones/08_integracion.md)

## API

Prefijo FastAPI `/api/v1/reservations`. Next.js usa `/api/reservations` con cookie HttpOnly y comprueba el origen de las mutaciones. Los clientes móviles llaman a FastAPI con `Authorization: Bearer <access_token>`. La API deriva el canal de la autenticación y la identidad del cliente de su perfil. Los empleados operan dentro de su sucursal. Administrador y Vendedor gestionan. Entrega y recepción y Cajero consultan.

| Método | Ruta relativa | Entrada y resultado |
| --- | --- | --- |
| GET | `/availability` | `fecha_inicio`, `fecha_fin`, `id_vehiculo`, `id_sucursal` e `id_categoria` opcionales, `offset`, `limit`. Devuelve IDs de vehículos disponibles. Público. |
| GET | `/scope` | Devuelve la sucursal del perfil operativo para el panel. |
| GET | `/` | `q` por ID, fragmento de placa o cliente para personal autorizado. Filtros `estado`, `fecha_desde`, `fecha_hasta`, `offset` y `limit`. Clientes ven sus reservas. Personal ve las de su sucursal de salida. |
| GET | `/{id}` | Devuelve fechas, estado, revisión, extras, condiciones, anticipo y motivo de cancelación. |
| GET | `/terms` | Recupera la versión y el texto vigentes autorizados. |
| POST | `/terms` | Un administrador activo publica `version`, `text` y, si está aprobado, `recargo_diario_joven`. Devuelve 201 con la versión y el texto. Una versión repetida devuelve 409. Requiere el paso 07b. |
| POST | `/quote` | Vehículo, fechas, extras, plan, kilómetros y cliente cuando actúa mostrador. Cotiza con Tarifas e incluye el recargo diario de RN002 cuando corresponde. |
| POST | `/` | Datos de cotización, `huella_cotizacion`, `clave` UUID, `terminos_aceptados: true` y `version_terminos`. Mostrador aporta `id_cliente` y puede seleccionar `canal_mostrador`. Devuelve 201 y el expediente pendiente. |
| PATCH | `/{id}` | Fechas nuevas, `revision` y `huella_cotizacion`. El reemplazo de mostrador incluye `id_vehiculo_reemplazo` y conserva las fechas. |
| POST | `/{id}/confirm` | `revision`. Mostrador confirma tras verificar el anticipo persistido y acreditado dentro del plazo. |
| POST | `/{id}/cancel` | `revision`. Registra el reembolso previsto y la garantía íntegra que corresponda. |
| POST | `/{id}/no-show` | `revision`. Mostrador deja constancia de la inasistencia desde la hora de recogida y libera el periodo. En este método y en cancelación el dueño puede adjuntar `excepcion_reembolso` con `porcentaje` y `motivo` cuando aplica RN020. |

`POST /api/v1/reservations/quote` devuelve `reservation_fingerprint`, que se envía como `huella_cotizacion`. Los importes del expediente proceden del servidor. Una repetición de alta con la misma clave e intención devuelve el expediente actual. La misma clave con otra intención devuelve 409. Una revisión antigua, periodo ocupado o requisito incumplido devuelve 409. Los recursos fuera del ámbito devuelven 404, las fechas inválidas 422 y una fuente imprescindible sin verificar 503.

Las fechas ISO sin zona se interpretan en `America/La_Paz`. Las fechas con zona se convierten a La Paz. La recogida requiere un horario de sucursal abierto. La devolución puede coincidir con el cierre. La consulta cubre jornadas que cruzan medianoche. El rango ocupado incluye dos horas posteriores al fin, con extremo final exclusivo. Pendientes, confirmadas y en curso bloquean el intervalo mientras conservan esos estados. Si una reserva pendiente vence, el proceso de vencimientos consulta Pagos antes de liberar el intervalo.

## PostgreSQL, aptitud y datos operativos

El [paso 07](migraciones/07_reservas.sql) conserva las tablas y PK del esquema. Valida intervalos históricos e instala la exclusión GiST, el control de revisión, las RPC y el registro de reintentos. La exclusión protege también ante inserciones concurrentes fuera de la RPC. Antes de instalar, inspeccionar restricciones de canal y estado y cruces históricos de los estados que bloquean. Las filas con conflicto requieren conciliación antes de aplicar la exclusión.

**Orden compartido de bloqueos:** `SELECT ... FROM public.vehiculo WHERE id_vehiculo = … FOR UPDATE`, luego `reserva FOR UPDATE` y después expediente, pagos y otras fuentes. Las escrituras de Entrega, Mantenimiento, Traslados y Pagos que puedan cambiar una decisión de reserva deben seguir el mismo orden. Pagos debe coordinar este bloqueo al acreditar el anticipo, para serializarlo con cancelación, confirmación y vencimiento.

El paso 07 comprueba estado y sucursal del vehículo, revisión técnica vigente, rastreador activo y traslados abiertos. Un alquiler en curso y al día permite consultar un periodo futuro en la misma sucursal después de la devolución prevista y el margen. La aptitud se revalida al escribir. Clientes comprueba estado, edad y vigencia de licencia. El backend verifica que el perfil consultado conserve la misma versión al escribir y PostgreSQL comprueba además la antigüedad de la licencia.

El paso 07 instala `public.autoruta_reservation_authoritative(text,jsonb)` y lee evidencia persistida. Flota identifica la póliza obligatoria con `seguro.es_obligatorio` y `seguro.vigente_desde`, además de `fecha_vencimiento` existente. Mantenimiento informa `mantenimiento.es_urgente` y `mantenimiento.resuelto_en`. Los registros sin clasificar y sin resolución impiden afirmar aptitud. Clientes respalda la antigüedad con `cliente.fecha_expedicion_licencia`. La configuración de términos y recargo autorizado se publica por versión y fecha de vigencia en `autoruta_politica_reserva`. La migración deja esa tabla vacía. Los responsables deben publicar los términos reales y cargar la evidencia operativa.

Después de instalar el [paso 07b](migraciones/07b_politica_reserva.sql) con el equipo, ingresa como Administrador a **Panel → Reservas → Términos del alquiler** y publica una versión nueva con el texto aprobado. El recargo diario en BOB es opcional. Si queda vacío, la publicación conserva el valor de la política vigente cuando existe. Una vez publicada, la versión queda disponible en el resumen de la reserva web y de mostrador. Las reservas ya registradas conservan el texto y la versión que aceptó el cliente.

| Acción | Entrada | Resultado requerido |
| --- | --- | --- |
| `fitness` | `id_vehiculo`, inicio y fin con zona | `verified` y `eligible` booleanos. Verifica seguro obligatorio, urgencias, taller y demás bloqueos operativos que afecten el periodo. |
| `experience` | Cliente, categoría, años mínimos y comienzo del alquiler | `verified` y `eligible` booleanos. Acredita al menos un año de licencia conforme a RN001 y cualquier mínimo superior de categoría. |
| `payments` | `id_reserva`, `vence_anticipo`, `ahora` | `verified`, `paid`, `timely` y `guarantee`. Importes netos en BOB. Los primeros dos importes identifican adelanto acreditado total y acreditado en plazo. El tercero acredita la garantía que permanece en custodia para cancelación o inasistencia. |
| `terms` | Sin parámetros de negocio | `verified`, `version`, `text`. Fuente de términos vigentes publicada por el responsable. La reserva congela texto, versión y fecha de aceptación. |
| `young_driver` | `fecha_inicio` de recogida | `verified`, `daily`. Tarifa diaria autorizada para conductores de 21 a 24 años. Tarifas aplica el importe a los días facturables. |
| `customer_credit` | Cliente empresa, expediente si existe y total propuesto | `verified`, `eligible`. Consulta el bloqueo de crédito y mora con Clientes y Cuentas por cobrar, según RN025. |

La disponibilidad excluye vehículos cuya aptitud no se pueda acreditar. Cuando falta una fuente indispensable para la operación solicitada, la API responde con 503 y señala la dependencia. El modelo actual de `pago` no acredita, por sí solo, la liquidación efectiva, los reversos ni el origen real.

FastAPI inicia el proceso de expiración cuando las escrituras de Reservas y la bitácora están habilitadas. Revisa las pendientes cada minuto y procesa cada una en su propia transacción. Mantiene una reserva pendiente si ya tiene anticipo suficiente acreditado a tiempo y el aviso de confirmación está pendiente. Si vence con un saldo parcial acreditado, calcula el reembolso previsto con la hora del vencimiento y conserva el cálculo para Pagos. Ante incertidumbre de pagos conserva el estado y registra el error. Para una ejecución puntual, usar `python -m app.services.reservation_expiration` desde `backend/`.

### Integración con Pagos y Cuentas por cobrar

El módulo de Pagos mantiene `public.pago` y expone `public.autoruta_pagos_estado_reserva(integer,timestamptz,timestamptz) RETURNS jsonb`, con el resultado descrito en la tabla. Debe consolidar solo acreditaciones reales y sus reversos. Los importes incluyen el adelanto neto total, la parte acreditada a tiempo y la garantía en custodia. En ausencia del adaptador, cero solo se admite cuando la reserva no tiene ningún registro en `pago`. Cualquier registro sin fuente verificable detiene confirmación, cancelación y vencimiento. Cuentas por cobrar expone `public.autoruta_cobranzas_elegibilidad_reserva(integer,integer,numeric) RETURNS jsonb` para el caso empresarial.

El contrato de la rama [`feature/pagos-garantias`, paso 09](https://github.com/willam05anze7/Proyecto-Integrador/blob/feature/pagos-garantias/docs/migraciones/09_pagos_garantias_facturacion.sql) llama a `public.autoruta_confirm_paid_reservation(p_actor integer,p_branch integer,p_reservation integer,p_revision text,p_payment integer)` en la transacción que registra el pago. El paso 07 implementa esa firma. Valida la revisión, el ámbito, el movimiento persistido y su evidencia de acreditación, y revalida la disponibilidad antes de confirmar. Si falta el adaptador de saldos, este callback puede reutilizar `autoruta_finance_context` y `autoruta_finance_projection` del paso 09 siempre que la proyección pueda acreditar el historial y los adelantos se hayan registrado dentro del plazo. Para componer el contexto financiero, `public.autoruta_reservation_payment_terms(p_actor integer,p_branch integer,p_reservation integer)` devuelve estado, revisión, cliente, vehículo, sucursal, moneda, importe pactado, garantía, anticipo requerido, vencimiento y disponibilidad.

Para un evento acreditado posterior a la transacción de Pagos existe `public.autoruta_confirm_reservation_after_payment(p_reservation integer,p_actor integer DEFAULT NULL)`. El resultado queda pendiente si el anticipo es insuficiente. Un evento automático deja el actor en nulo y usa el adaptador de saldos verificados. Repetir la notificación de una reserva ya confirmada devuelve el expediente sin duplicar la transición. La ruta de mostrador también permite verificar y confirmar una acreditación existente. El servicio calcula el reembolso y la garantía previstos, y Pagos ejecuta la devolución real. Antes de habilitar ambos módulos se debe conciliar la precisión monetaria. Tarifas redondea el 30 % a céntimos de BOB y el borrador 09 exige que el 30 % exacto sea representable en la escala autorizada.

La selección automática del mayor descuento aplicable (RN009), la fuente de conductores adicionales (RN005) y los avisos (RF035) requieren los contratos de sus módulos.

## Contrato para Entrega

`public.autoruta_confirmed_reservations(p_branch, p_reservation, p_vehicle, p_offset, p_limit, p_from DEFAULT NULL)` es una RPC de servidor. Los candidatos se ordenan por recogida e ID. El adaptador de Entrega valida el actor y su sucursal antes de invocarla. Para la próxima recogida se filtra vehículo y `p_from`, con límite 1. La proyección coincide con `ReservationForHandover` y contiene `id`, `revision` (texto), `status`, `customer_id`, `vehicle_id`, `category_id`, `starts_at`, `ends_at`, `pickup_branch_id`, `return_branch_id` y `terms_version`.

El expediente guarda la tarifa congelada, garantía, moneda, temporada, plan y cupo diario cuando corresponda. `reserva_extra` conserva cantidad y precio por unidad. `terms_version` es la versión del texto aceptado por el cliente. Entrega debe complementar los términos con la versión de contrato y las políticas operativas de su módulo. Para confirmar la entrega, Entrega adquiere el bloqueo de vehículo, luego el de reserva, verifica que siga confirmada y compara la revisión entregada antes de avanzar. Las transiciones de Entrega y Devolución actualizan la revisión mediante el trigger del paso 07.

## Verificación y activación

- Backend. Desde `backend/`, ejecutar `python -m unittest discover -s tests`.
- Frontend. Desde `frontend/`, ejecutar `npm run test` y `npm run build` con `NEXT_PUBLIC_USE_MOCKS=false` para verificar la integración real.
- PostgreSQL. La [suite de concurrencia](migraciones/pruebas/07_reservas.cjs) usa `pg` y dos conexiones a una instancia local desechable. Arrancar PostgreSQL de pruebas en `127.0.0.1:55907`, definir `AUTORUTA_RUN_ISOLATED_TEST=1` y ejecutar `node docs/migraciones/pruebas/07_reservas.cjs` desde la raíz con `pg` accesible a Node. Para otro puerto local, usar `AUTORUTA_TEST_PG_PORT`. Aplica 01–07b y verifica publicación de términos, aptitud, permisos, consultas de mostrador, extensiones, concurrencia, vencimiento, confirmación y entrega. La única fuente de pagos de prueba se instala en esa base.
- Activación con el equipo. Revisar primero la compatibilidad del paso 06 con la restricción de bitácora del 02 y aplicar Tarifas antes de Reservas. Verificar horarios por sucursal, tarifas por categoría, seguro obligatorio identificado, revisión técnica vigente, rastreador, fechas de expedición de licencias y publicación de términos. Los responsables de Pagos instalan su adaptador antes de la primera acreditación. Las escrituras requieren `AUTORUTA_RESERVATION_WRITES_ENABLED=true` y `AUTORUTA_AUDIT_ENABLED=true` tras la verificación.
