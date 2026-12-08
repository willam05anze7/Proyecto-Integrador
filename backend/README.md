# Backend

API separada del frontend, construida con FastAPI.

## Configuración

1. Si falta el archivo `backend/.env`, usa `backend/.env.example` como plantilla.
2. Configura `SUPABASE_URL` con la URL canónica del proyecto y `SUPABASE_PUBLISHABLE_KEY` con su clave pública (publishable o anon legado).
3. Usa una clave secreta de servidor en `SUPABASE_SERVICE_ROLE_KEY` para consultar los perfiles operativos desde FastAPI.
4. Incluye el origen de Next.js en `FRONTEND_ORIGINS`. Usa `APP_ENV=production` con HTTPS para el despliegue.
5. Configura `NEXT_PUBLIC_USE_MOCKS=false` y `API_SERVER_URL=http://127.0.0.1:8000` en `frontend/.env.local` para probar el acceso real.

Para Entrega y Devolución, conserva `AUTORUTA_HANDOVER_WRITES_ENABLED=false` y `AUTORUTA_HANDOVER_EVIDENCE_ENABLED=false` mientras el paso 08 esté bloqueado. `AUTORUTA_HANDOVER_EVIDENCE_BUCKET=evidencias-operaciones` corresponde al bucket privado propuesto. Los [contratos, endpoints y pasos de verificación del módulo 07](../docs/migraciones/08_integracion.md) detallan cómo integrar las fuentes y cuándo se pueden habilitar las operaciones.

El archivo `.env` se carga desde la carpeta `backend/`, incluso si ejecutas Uvicorn desde la raíz del repositorio.

El perfil debe estar asociado por `auth_user_id` a una identidad de ese proyecto. Se admite un solo perfil activo, de empleado o cliente. Un empleado requiere rol y sucursal válidos y acceso sin bloqueo vigente.

## Login

- `POST /api/v1/auth/login` recibe `email` y `password`. Supabase valida las credenciales y FastAPI comprueba la identidad y el perfil antes de emitir la cookie `autoruta_session`.
- `GET /api/v1/auth/me` valida de nuevo la sesión con Supabase Auth y devuelve el perfil habilitado.
- `POST /api/v1/auth/logout` borra la cookie e intenta cerrar la sesión actual en Supabase. `proveedor_confirmado` indica si se pudo confirmar ese cierre.
- `POST /api/v1/auth/register` devuelve `501` durante esta etapa.
- `GET /health`: comprobación básica de la API.

## Gestión de usuarios

Next.js reenvía estas operaciones por `/api/auth/login`, `/api/auth/me` y `/api/auth/logout` desde el mismo origen. El navegador usa una cookie `HttpOnly` hasta el vencimiento del JWT. Al vencer se requiere otro inicio de sesión. El flujo real no usa `JWT_SECRET_KEY` ni las columnas de contraseñas legadas.

Las consultas de usuarios requieren un perfil de empleado cuyo rol sea Administrador o Dueño.

- `GET /api/v1/users/options`: devuelve los roles y sucursales actuales.
- `GET /api/v1/users`: lista usuarios sin exponer contraseñas.
- `POST /api/v1/users`: el alta legada devuelve `501` después de comprobar acceso administrativo.

## Catálogo de vehículos

El catálogo usa la tabla `vehiculo` con `placa` como identificador y las columnas `anio`, `color`, `kilometraje_actual`, `monto_garantia`, `sector_estacionamiento`, `estado`, `id_modelo`, `id_sucursal`, `id_categoria`, `id_seguro` e `imagen_url`, según el esquema compartido. Se requiere que modelo, sucursal, categoría y seguro referencien registros existentes.

- `GET /api/v1/vehicles`: lista vehículos para usuarios con sesión.
- `POST /api/v1/vehicles`: registra un vehículo (solo Administrador).
- `PUT /api/v1/vehicles/{plate}`: actualiza los datos excepto la placa (solo Administrador).
- `DELETE /api/v1/vehicles/{plate}`: elimina un vehículo solo si no tiene datos relacionados (solo Administrador). La base de datos bloquea la eliminación cuando existe historial o dependencias.
- `POST /api/v1/vehicles/{plate}/image`: sube una foto JPG, PNG o WebP de hasta 5 MB a Storage y guarda su URL en la tabla (solo Administrador).

La placa debe ser única; el formulario recibe directamente los IDs ya existentes de modelo, sucursal y categoría, más el seguro opcional. El catálogo obtiene marca, modelo, categoría y sucursal desde sus tablas relacionadas.

Para fotos, crea en **Supabase → Storage** un bucket público llamado `vehiculos`, con límite de archivo de al menos 5 MB y tipos permitidos `image/jpeg`, `image/png` e `image/webp`. El endpoint autenticado por rol Administrador sube el archivo al bucket y escribe su URL pública en `vehiculo.imagen_url`; no hace falta una columna nueva ni se envía la clave secreta al navegador. Configura `SUPABASE_VEHICLE_IMAGES_BUCKET=vehiculos` en `backend/.env` si usas otro nombre.

El contrato de flota anterior conserva las incompatibilidades del esquema anotadas en la auditoría. La etapa actual cubre el inicio de sesión de RF002 y la resolución de rol y perfil. Recuperación, MFA, permisos completos, gestión de cuentas y bitácora quedan pendientes.

Para desarrollo en Windows, desde la raíz del proyecto:

```powershell
cd backend
.\.venv\Scripts\Activate.ps1
uvicorn app.main:app --reload
```

La API estará en `http://127.0.0.1:8000` y su documentación automática en `/docs`.

Consulta la [guía vigente de integración](../docs/migraciones/README.md) para el orden SQL, las pruebas y las banderas. Los apartados de los prompts conservan el contexto de la implementación.

## Prompt 02 · Gestión de cuentas

En modo real, Next.js entrega los formularios a FastAPI. Las consultas de empleados requieren una sesión de Administrador. Las altas, las ediciones, el cambio de estado y la aceptación de invitaciones responden con 503 mientras `AUTORUTA_ACCOUNT_WRITES_ENABLED` esté deshabilitado.

El [SQL de identidades y seguridad](../docs/migraciones/README.md) requiere revisión y autorización. Conserva las columnas existentes, permite omitir las credenciales locales y las licencias en el alta inicial, y hace que la inserción de la identidad y del perfil compartan una transacción de PostgreSQL. Los índices propuestos consideran equivalentes los correos y nombres de usuario que difieren solo en mayúsculas o espacios exteriores. El documento se compara por tipo y número normalizados. Inspecciona posibles colisiones históricas y alinea el catálogo de tipos documentales antes de aplicar índices en una instancia aislada.

### Prueba manual en una instancia aislada

1. Configura un proyecto de prueba con SMTP, confirmación de correo y la URL pública de Next.js como Site URL. Rota las credenciales previamente expuestas. Para la plantilla de invitación, dirige el enlace a `{{ .SiteURL }}/invitacion#token_hash={{ .TokenHash }}`. El fragmento permite que el navegador entregue el valor por POST a Next.js, sin pasarlo en el URL solicitado al servidor.
2. Aplica los pasos 1 y 2 consolidados después de su autorización en ese entorno y habilita `AUTORUTA_ACCOUNT_WRITES_ENABLED=true` allí. Usa datos sintéticos y `NEXT_PUBLIC_USE_MOCKS=false` para los formularios. Ejecuta primero una prueba con la bandera deshabilitada y comprueba el 503.
3. Con una cuenta administradora de prueba, abre `/panel/employees`. Busca un empleado, invita uno con rol y sucursal válidos, acepta la invitación en el correo y verifica que puede iniciar sesión con su rol real. Edita su nombre y asignación con otra cuenta administradora, desactívalo y verifica la denegación de su sesión. Comprueba el rechazo del último administrador activo y recuperable y de los nombres de usuario o correos duplicados.
4. Usa `/registro` con una identidad nueva. Verifica que no haya sesión antes de confirmar el correo, que el vínculo en `cliente.auth_user_id` sea correcto y que la cuenta confirmada carezca de privilegios de empleado. Intenta repetir el registro, cambiar el tipo a empresa y enviar un rol o crédito en la solicitud.
5. En el proyecto de prueba, provoca una restricción de perfil y prueba dos altas paralelas con el mismo documento. Verifica el rollback conjunto y que solo pueda existir un perfil. Simula una interrupción al recibir la respuesta y verifica que un reintento no genere otra identidad. La repetición de un registro público devuelve el mismo acuse genérico que la primera solicitud aceptada.
6. Activa el modo demo y verifica que el formulario y el panel vuelvan a usar exclusivamente sus datos locales.

La ruta de invitación valida un enlace de un solo uso. Si Auth lo consume y luego rechaza la actualización de contraseña, hace falta asistencia administrativa en Supabase. El reenvío o la recuperación de esa invitación queda pendiente. Tras un cierre abrupto del backend, una solicitud temporal puede conservar datos hasta que se limpie al preparar otra alta. La retención de solicitudes técnicas debe revisarse antes del despliegue. Los eventos emitidos en el backend preparan la bitácora del Prompt 03.

## Prompt 03 · Recuperación, sesiones y bitácora

Las banderas nuevas se mantienen deshabilitadas hasta verificar las dependencias. Consulta la [guía de identidades, auditoría y sesiones](../docs/migraciones/README.md) para parámetros, plantillas de Auth, inspección de SQL, pruebas aisladas y reversión.

## Módulo 02 · Sucursales y Configuración

Las lecturas administrativas usan las tablas de referencia. Las escrituras requieren la auditoría transaccional habilitada y la aprobación de la migración del módulo 02. Consulta la [guía de configuración](../docs/migraciones/README.md) para el contrato de horarios, comprobaciones manuales y reversión.
