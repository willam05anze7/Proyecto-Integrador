-- Consultas de solo lectura. Revisar las salidas en la instancia aislada.
-- 1. Duplicados por normalización. Solo se devuelven cantidades.
WITH candidatos(campo, valor) AS (
  SELECT 'usuario.email', lower(btrim(email)) FROM public.usuario WHERE email IS NOT NULL
  UNION ALL SELECT 'usuario.usuario', lower(btrim(usuario)) FROM public.usuario
  UNION ALL SELECT 'cliente.email', lower(btrim(email)) FROM public.cliente
  UNION ALL SELECT 'cliente.documento',
    jsonb_build_array(upper(btrim(tipo_documento)), upper(btrim(numero_documento)))::text FROM public.cliente
), grupos AS (
  SELECT campo, count(*) AS n FROM candidatos GROUP BY campo, valor HAVING count(*) > 1
)
SELECT campo, count(*) AS grupos_con_duplicados, sum(n) AS filas_implicadas FROM grupos GROUP BY campo;

SELECT 'email_en_ambos_perfiles' AS comprobacion, count(*) AS coincidencias
FROM (
  SELECT lower(btrim(email)) FROM public.usuario WHERE email IS NOT NULL
  INTERSECT SELECT lower(btrim(email)) FROM public.cliente
) coincidencias
UNION ALL
SELECT 'identidad_en_ambos_perfiles', count(*)
FROM (
  SELECT auth_user_id FROM public.usuario WHERE auth_user_id IS NOT NULL
  INTERSECT SELECT auth_user_id FROM public.cliente WHERE auth_user_id IS NOT NULL
) coincidencias;

-- 2. Índices y disparadores, según la visibilidad del rol que ejecute la consulta.
SELECT schemaname, tablename, indexname, indexdef FROM pg_indexes
WHERE schemaname = 'public' AND tablename IN ('usuario', 'cliente')
ORDER BY tablename, indexname;

SELECT n.nspname AS esquema, c.relname AS tabla, t.tgname AS disparador, pg_get_triggerdef(t.oid) AS definicion
FROM pg_trigger t JOIN pg_class c ON t.tgrelid = c.oid JOIN pg_namespace n ON n.oid = c.relnamespace
WHERE NOT t.tgisinternal AND ((n.nspname = 'auth' AND c.relname = 'users')
  OR (n.nspname = 'public' AND c.relname IN ('usuario', 'cliente')))
ORDER BY esquema, tabla, disparador;

-- 3. Después de la propuesta, comprobar RLS y privilegios efectivos.
SELECT c.relname AS tabla, c.relrowsecurity AS rls,
  has_table_privilege('anon', c.oid, 'SELECT') AS anon_lee,
  has_table_privilege('authenticated', c.oid, 'SELECT') AS authenticated_lee,
  has_table_privilege('service_role', c.oid, 'UPDATE') AS servicio_actualiza,
  has_table_privilege('service_role', c.oid, 'DELETE') AS servicio_elimina
FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
WHERE n.nspname = 'public' AND c.relname LIKE 'autoruta_%' AND c.relkind = 'r';

SELECT p.proname, pg_get_function_identity_arguments(p.oid) AS argumentos, p.prosecdef AS security_definer,
  p.proconfig AS configuracion, has_function_privilege('anon', p.oid, 'EXECUTE') AS anon_ejecuta,
  has_function_privilege('authenticated', p.oid, 'EXECUTE') AS authenticated_ejecuta,
  has_function_privilege('service_role', p.oid, 'EXECUTE') AS servicio_ejecuta
FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
WHERE n.nspname = 'public' AND p.proname LIKE 'autoruta_%'
ORDER BY p.proname;
