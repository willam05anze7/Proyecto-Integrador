# Entrega del frontend y tareas del backend

- **Fecha:** 2026-12-07
- **Rama:** `feature/tipos-y-servicios`
- **Alcance:** frontend cerrado contra el esquema de 24 tablas. El backend queda pendiente de implementar los endpoints y validaciones descritos aquí.
- **Fuente del esquema:** `docs/esquema_supabase.sql`

---

## 1. Qué se hizo

### 1.1 Esquema y tipos

- Se alineó el frontend con el esquema real de **24 tablas**.
- `frontend/app/models/schema.ts` contiene **un tipo por tabla**, sin campos ni tablas extra.
- Los alias de `frontend/app/models/demo.ts` y los modelos de vehículo usan los mismos nombres del esquema.
- Se migraron las claves de `localStorage` a `auto-card.v2.*` para no reutilizar datos del esquema anterior.

Cambios principales respecto a la versión anterior:

- Se pasó de 21 a 24 tablas. Nuevas: `modelo`, `sucursal_horario` y `traslado`.
- `vehiculo` usa `id_modelo`, `tarifa_dia`, `tarifa_semana`, `tarifa_mes`, `tipo_combustible`, `transmision` e `imagen_url`.
- `vehiculo` ya **no** tiene `id_seguro`; el seguro es 1:N por `seguro.id_vehiculo`.
- `reserva` usa `id_vehiculo`, `fecha_inicio`, `fecha_fin`, `id_temporada` y `descuento`.
- `pago` no tiene `id_usuario`; la factura se enlaza con `pago.id_factura`.
- `cliente` usa `nombre` / `apellido`; `categoria` usa `experiencia_minima_anos`; `modelo` usa `nombre_modelo`; `extra` usa `costo_unitario`.
- `sucursal_horario.dia_semana` va de 1 a 7; los teléfonos viven en `sucursal_telefono`.

### 1.2 Permisos

- `frontend/lib/permissions.ts` es la única fuente de verdad: matriz rol → módulo → `gestiona` | `consulta`.
- De ahí salen el menú, los botones, `middleware.ts` y las pruebas.
- `gestiona` habilita todas las acciones; `consulta` solo permite `read`.
- La cookie `auto-card.role` es **solo para la interfaz**. El backend debe validar permisos en cada endpoint.

### 1.3 Pantallas y funciones cerradas

Se completaron las pantallas que ya tenían tabla pero no tenían interfaz:

- **Seguros y accesorios:** alta y baja desde el detalle de cada vehículo en Flota.
- **Teléfonos de sucursal:** alta, edición y baja en Sucursales y categorías.
- **Temporadas:** alta, edición y baja en Tarifas y extras.
- **Traslados:** registro, validación de sucursales y confirmación de llegada.
- **Reservas:** aplican el porcentaje de temporada al presupuesto y guardan `id_temporada`, tanto al crear como al modificar.
- **Recuperación de contraseña:** pantalla `/recuperar` en modo demo, enlazada desde `/login`.
- **Pantallas sin tabla:** `parts`, `register` y `audit` muestran “Pendiente de definición”, no quedan vacías.

Las nuevas interfaces se integraron en módulos existentes, sin agregar módulos a la matriz de permisos:

| Función | Módulo usado |
|---|---|
| Seguros y accesorios | `fleet` |
| Teléfonos de sucursal | `branches` |
| Temporadas | `pricing` |
| Traslados | `fleet`, acción `transfer` |

### 1.4 Persistencia local de la demo

Mientras `NEXT_PUBLIC_USE_MOCKS` no sea `"false"`, estos datos viven en `localStorage`:

| Tabla | Clave |
|---|---|
| Flota | `auto-card.v2.fleet` |
| Seguros | `auto-card.v2.insurance` |
| Accesorios | `auto-card.v2.accessories` |
| Traslados | `auto-card.v2.transfers` |
| Temporadas | `auto-card.v2.configuration.seasons` |
| Teléfonos de sucursal | `auto-card.v2.configuration.phones` |

### 1.5 Verificación

- `npx tsc --noEmit`: sin errores.
- `npm test`: **21/21 pruebas en verde**.
- `npm run build`: compilación correcta, 12 rutas generadas, sin advertencias.

Las pruebas cubren, entre otras cosas, permisos por rol, validación de fechas, cotización con tarifa semanal y recargo de temporada, adelanto, cargos de devolución, exportación a Excel, seguros/accesorios y traslados.

---

## 2. Qué debe hacer el backend

### 2.1 Prioridad alta

| # | Tarea | Dónde |
|---|---|---|
| 1 | Quitar `vehiculo.id_seguro` del select, del mapeo, del modelo, del schema y de la respuesta de vehículos | `repositories/vehicle_repository.py`, `api/routes/vehicles.py`, `models/vehicle.py`, `schemas/vehicle.py` |
| 2 | Devolver `seguro[]` por vehículo (join por `seguro.id_vehiculo`) | `GET /vehicles` |
| 3 | Al iniciar sesión, enviar la cookie `auto-card.role` con el rol | `/auth/login` |
| 4 | Validar el rol en **cada endpoint** según la matriz de permisos | todas las rutas |
| 5 | Impedir reservas simultáneas del mismo vehículo (transacción o exclusión) | `reserva` |

> Si se quitó `vehiculo.id_seguro` de la base y el backend sigue seleccionándola, `/vehicles` falla.

### 2.2 Contratos que debe respetar

- `vehiculo`: `id_vehiculo`, `id_modelo`, `id_sucursal`, `id_categoria`, `placa`, `tarifa_dia`, `tarifa_semana`, `tarifa_mes`, `tipo_combustible`, `transmision`, `imagen_url`; **sin `id_seguro`**.
- `seguro`: se envía como arreglo `seguro[]` por vehículo.
- `reserva`: `id_vehiculo`, `fecha_inicio`, `fecha_fin`, `id_temporada`, `descuento`; **sin `placa` ni `id_categoria`**. La aceptación de términos vive en `contrato.terminos_aceptados`.
- `pago`: **sin `id_usuario`**; la factura se enlaza con `pago.id_factura`.
- `cliente`: `nombre` / `apellido` (no `nombres` / `apellido_paterno`).
- `categoria.experiencia_minima_anos` (no `experiencia_requerida`).
- `modelo.nombre_modelo` (no `nombre`).
- `extra.costo_unitario` (no `precio`).
- `sucursal_horario.dia_semana` 1–7 (no `dia_inicio` / `dia_fin`).
- `sucursal.telefono` no existe; los teléfonos van en `sucursal_telefono`.
- `mantenimiento.id_vehiculo` (no `placa`); sin `observaciones`.
- `devolucion.cargos_adicionales` guarda el total; el detalle se muestra en la interfaz.
- `POST /auth/recover` recibe `{ identifier }`. En modo demo no se envía correo.

### 2.3 Endpoints nuevos de la última tanda

| Tabla | Endpoints esperados |
|---|---|
| `seguro` | `GET/POST /vehicles/{id}/insurance`, `DELETE /insurance/{id}` |
| `vehiculo_accesorio` | `GET/POST /vehicles/{id}/accessories`, `DELETE /accessories/{id}` |
| `sucursal_telefono` | `GET/POST/PATCH/DELETE /branches/{id}/phones` |
| `temporada` | `GET/POST/PATCH/DELETE /seasons` |
| `traslado` | `GET/POST /transfers`, `PATCH /transfers/{id}/complete` |

Reglas que el backend debe replicar:

- Una temporada no puede tener fecha final anterior al inicio ni porcentaje negativo.
- El teléfono no puede estar vacío.
- Un traslado exige sucursal de origen distinta del destino, fecha de salida y un vehículo que no esté ya `en_traslado`.
- Al completar el traslado, el vehículo cambia a la sucursal destino y vuelve a `disponible`.

### 2.4 Valores de dominio

| Campo | Valores |
|---|---|
| `vehiculo.tipo_combustible` | `gasolina`, `diesel`, `hibrido`, `electrico` |
| `vehiculo.transmision` | `manual`, `automatica` |

Pendiente de confirmar por backend (el frontend ya los usa):

- `vehiculo.estado`: al menos `disponible`, `alquilado`, `en limpieza`, `en taller`, `en traslado`.
- `traslado.estado`: `en_traslado`, `completado`.
- `reserva.canal`: `web`, `telefono`, `mostrador`.
- `reserva.estado`: `pendiente`, `confirmada`, `en curso`, `finalizada`, `cancelada`.

Se recomienda agregar `CHECK` o `ENUM` en la base para estos campos.

### 2.5 Seguridad y operación

- La cookie de rol del navegador se puede falsificar: la autorización real debe vivir en el backend.
- Las llamadas directas a la API no pasan por el middleware del frontend.
- Falta conectar: catálogo público, disponibilidad, detalle y tarifas, reservas y extras, clientes y perfil, anticipos y demás pagos, doble autenticación, operación de sucursales, documentos, talleres, incidentes, facturas y reportes.
- La entrega y devolución guardan actas, firmas y fotos de demostración en el navegador. En producción hace falta almacenamiento privado, sincronización y un registro verificable.

### 2.6 Pendiente de definición del backend

| Módulo | Estado | Nota |
|---|---|---|
| Bitácora (`audit`) | Sin tabla | Solo lectura; definir estructura y registro |
| Inventario de repuestos (`parts`) | Sin tabla | Existencia, consumo en taller y mínimo para alertas |
| Cierre de caja (`register`) | Sin tabla | Se puede calcular desde `pago` (fecha, sucursal, método) |

También siguen sin estructura: documentos, notificaciones, conductores adicionales, bloqueos de cliente e historial integral.

---

## 3. Reglas provisionales de la demo

- Edad mínima: 21 años.
- Adelanto: 25 % del alquiler.
- Ventana para pagar el adelanto: 24 horas.
- Reembolso del adelanto al cancelar con al menos 48 horas de anticipación.
- Inactividad: 30 minutos; 5 intentos fallidos; bloqueo de 15 minutos.
- Formato de fecha UTC−4 y moneda en bolivianos.
- Temporadas demo: “Temporada alta” del 2026-12-15 al 2027-01-15 (20 %) y “Temporada media” del 2027-04-01 al 2027-04-15 (10 %).
- Valores de devolución ajustables desde Tarifas y extras: 1 hora de tolerancia, Bs. 35 por hora adicional, 200 km por día, Bs. 1,50 por km extra, Bs. 5 por punto de combustible faltante y Bs. 80 por limpieza.

---

## 4. Fuera de alcance

- Cliente empresa (`razon_social`, `nit`).
- Vigencia histórica de sucursales y categorías.
- Doble autenticación real.
- Firma con validez legal.
- Licencia extranjera.

---

## 5. Cómo revisar la demo

Desde `frontend/`:

```powershell
npm run dev
```

Abre `http://localhost:3000` y usa el selector de roles de `/login`.

Comandos de verificación:

```powershell
npx tsc --noEmit
npm test
npm run build
```

El repositorio sigue **sin commitear** en la rama `feature/tipos-y-servicios`; el commit y el merge los realiza el responsable del repositorio.
