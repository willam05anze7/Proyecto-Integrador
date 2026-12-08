-- Solo lectura. Ejecutar manualmente en un entorno autorizado.
SELECT table_name, column_name, data_type, is_nullable, column_default
FROM information_schema.columns
WHERE table_schema = 'public' AND table_name IN (
  'vehiculo','modelo','sucursal','categoria','vehiculo_accesorio','seguro','traslado',
  'reserva','alquiler','devolucion','mantenimiento','incidente'
) ORDER BY table_name, ordinal_position;

SELECT t.relname, c.conname, pg_get_constraintdef(c.oid) AS definicion
FROM pg_constraint c JOIN pg_class t ON t.oid=c.conrelid JOIN pg_namespace n ON n.oid=t.relnamespace
WHERE n.nspname='public' AND t.relname IN ('vehiculo','modelo','seguro','traslado','autoruta_audit_event')
ORDER BY t.relname,c.conname;

WITH placas AS (
  SELECT count(*) FROM public.vehiculo GROUP BY upper(btrim(placa)) HAVING count(*) > 1
), modelos AS (
  SELECT count(*) FROM public.modelo GROUP BY lower(btrim(marca)), lower(btrim(nombre_modelo)) HAVING count(*) > 1
), traslados AS (
  SELECT count(*) FROM public.traslado WHERE fecha_llegada IS NULL GROUP BY id_vehiculo HAVING count(*) > 1
)
SELECT 'placas normalizadas' AS control,count(*) AS grupos FROM placas
UNION ALL SELECT 'modelos normalizados',count(*) FROM modelos
UNION ALL SELECT 'traslados sin llegada',count(*) FROM traslados;

SELECT 'vehiculo' AS origen, estado, count(*) FROM public.vehiculo GROUP BY estado
UNION ALL SELECT 'traslado', estado, count(*) FROM public.traslado GROUP BY estado
UNION ALL SELECT 'reserva', estado, count(*) FROM public.reserva GROUP BY estado
ORDER BY origen,estado;

SELECT tipo_seguro,count(*) FROM public.seguro GROUP BY tipo_seguro ORDER BY tipo_seguro;
SELECT tipo_mantenimiento,count(*) FROM public.mantenimiento GROUP BY tipo_mantenimiento ORDER BY tipo_mantenimiento;

SELECT 'vehiculos con importes o kilometraje negativos' AS control,count(*) AS filas FROM public.vehiculo
WHERE kilometraje_actual < 0 OR monto_garantia < 0 OR tarifa_dia < 0 OR tarifa_semana < 0 OR tarifa_mes < 0
UNION ALL SELECT 'seguros con deducible negativo',count(*) FROM public.seguro WHERE deducible < 0
UNION ALL SELECT 'traslados incoherentes',count(*) FROM public.traslado
WHERE id_sucursal_origen = id_sucursal_destino OR fecha_llegada < fecha_salida
   OR (estado='en_traslado' AND fecha_llegada IS NOT NULL);

SELECT schemaname,tablename,indexname,indexdef FROM pg_indexes
WHERE schemaname='public' AND tablename IN ('vehiculo','modelo','traslado');

SELECT n.nspname,t.relname,t.relrowsecurity FROM pg_class t JOIN pg_namespace n ON n.oid=t.relnamespace
WHERE n.nspname='public' AND t.relname IN ('vehiculo','modelo','autoruta_documento_vehicular','autoruta_rastreador_vehiculo');

SELECT p.proname,p.prosecdef,p.proconfig,
  has_function_privilege('anon',p.oid,'EXECUTE') AS anon_ejecuta,
  has_function_privilege('authenticated',p.oid,'EXECUTE') AS authenticated_ejecuta,
  has_function_privilege('service_role',p.oid,'EXECUTE') AS servidor_ejecuta
FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace WHERE n.nspname='public'
AND p.proname IN ('autoruta_fleet_write','autoruta_control_traslado','autoruta_append_audit','autoruta_is_enabled_admin');

-- Verificación de configuración, sin listar objetos ni exponer sus rutas.
SELECT id,public,file_size_limit,allowed_mime_types FROM storage.buckets WHERE id='vehiculos';
