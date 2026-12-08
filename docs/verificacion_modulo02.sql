-- SOLO LECTURA. Ejecutar manualmente con autorización.
-- Confirmar estructura, defaults, claves y estado de RLS en la instancia objetivo.
SELECT table_name, column_name, data_type, is_nullable, column_default
FROM information_schema.columns
WHERE table_schema = 'public' AND table_name IN ('sucursal', 'sucursal_telefono', 'sucursal_horario', 'categoria')
ORDER BY table_name, ordinal_position;

SELECT t.relname AS tabla, c.conname, pg_get_constraintdef(c.oid) AS definicion
FROM pg_constraint c JOIN pg_class t ON t.oid = c.conrelid
JOIN pg_namespace n ON n.oid = t.relnamespace
WHERE n.nspname = 'public' AND t.relname IN (
  'sucursal', 'sucursal_telefono', 'sucursal_horario', 'categoria', 'autoruta_audit_event'
)
ORDER BY tabla, c.conname;

SELECT t.relname AS tabla, t.relrowsecurity AS rls
FROM pg_class t JOIN pg_namespace n ON n.oid = t.relnamespace
WHERE n.nspname = 'public' AND t.relname IN ('sucursal', 'sucursal_telefono', 'sucursal_horario', 'categoria', 'autoruta_audit_event');

-- Solo cantidades, sin nombres ni números de teléfono.
WITH duplicados_categoria AS (
  SELECT count(*) AS n FROM public.categoria GROUP BY btrim(nombre) HAVING count(*) > 1
), duplicados_telefono AS (
  SELECT count(*) AS n FROM public.sucursal_telefono
  GROUP BY id_sucursal, regexp_replace(telefono, '[^0-9]', '', 'g') HAVING count(*) > 1
)
SELECT 'categorias_equivalentes_al_recortar' AS control, count(*) AS grupos FROM duplicados_categoria
UNION ALL SELECT 'telefonos_equivalentes_por_sucursal', count(*) FROM duplicados_telefono;

SELECT 'categorias_con_experiencia_negativa' AS control, count(*) AS filas
FROM public.categoria WHERE experiencia_minima_anos < 0
UNION ALL SELECT 'horarios_sin_consistencia_individual', count(*) FROM public.sucursal_horario
WHERE dia_semana NOT BETWEEN 1 AND 7
   OR (cerrado AND (hora_apertura IS NOT NULL OR hora_cierre IS NOT NULL))
   OR (NOT cerrado AND (hora_apertura IS NULL OR hora_cierre IS NULL
       OR hora_apertura = hora_cierre OR hora_apertura = time '24:00:00'));

WITH bounds AS (
  SELECT id_horario, id_sucursal,
    (dia_semana - 1) * 86400 + coalesce(extract(epoch FROM hora_apertura), 0) AS starts,
    (dia_semana - 1) * 86400 + coalesce(extract(epoch FROM hora_cierre), 86400)
      + CASE WHEN hora_cierre < hora_apertura THEN 86400 ELSE 0 END AS ends
  FROM public.sucursal_horario
  WHERE dia_semana BETWEEN 1 AND 7
    AND ((cerrado AND hora_apertura IS NULL AND hora_cierre IS NULL)
      OR (NOT cerrado AND hora_apertura IS NOT NULL AND hora_cierre IS NOT NULL
          AND hora_apertura <> hora_cierre AND hora_apertura <> time '24:00:00'))
), spans AS (
  SELECT id_horario, id_sucursal, numrange(starts, least(ends, 604800), '[)') AS span FROM bounds
  UNION ALL SELECT id_horario, id_sucursal, numrange(0, ends - 604800, '[)') FROM bounds WHERE ends > 604800
)
SELECT count(DISTINCT a.id_sucursal) AS sucursales_con_solapamientos
FROM spans a JOIN spans b
  ON a.id_sucursal = b.id_sucursal AND a.id_horario < b.id_horario AND a.span && b.span;

-- Funciones esperadas tras cada propuesta. Antes de aplicar pueden no aparecer.
SELECT p.proname, pg_get_function_identity_arguments(p.oid) AS argumentos,
  p.prosecdef AS security_definer, p.proconfig AS configuracion,
  has_function_privilege('anon', p.oid, 'EXECUTE') AS anon_ejecuta,
  has_function_privilege('authenticated', p.oid, 'EXECUTE') AS authenticated_ejecuta,
  has_function_privilege('service_role', p.oid, 'EXECUTE') AS servidor_ejecuta
FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
WHERE n.nspname = 'public' AND p.proname IN (
  'autoruta_is_enabled_admin', 'autoruta_append_audit', 'autoruta_audit_allowed_values',
  'autoruta_branch_snapshot', 'autoruta_validate_branch_schedules', 'autoruta_write_branch', 'autoruta_write_category'
)
ORDER BY p.proname;
