-- Catálogo de integración. Ejecutar posteriormente con autorización, sólo lectura.
BEGIN READ ONLY;
WITH wanted(name) AS (VALUES ('cliente'),('categoria'),('vehiculo'),('reserva'),('alquiler'),('pago'),('factura'),
 ('autoruta_audit_event'),('autoruta_tarifa_categoria'),('autoruta_plan_kilometraje'),('autoruta_regla_descuento'),
 ('autoruta_solicitud_descuento'),('autoruta_customer_status_reason'),('autoruta_notice'),('autoruta_incident_charge')),
rels AS (SELECT name,to_regclass('public.'||name) AS oid FROM wanted)
SELECT r.name,r.oid IS NOT NULL AS presente,c.relrowsecurity AS rls,
  (SELECT jsonb_agg(jsonb_build_object('columna',a.attname,'tipo',format_type(a.atttypid,a.atttypmod),
    'no_nulo',a.attnotnull,'identidad',a.attidentity) ORDER BY a.attnum)
   FROM pg_attribute a WHERE a.attrelid=r.oid AND a.attnum>0 AND NOT a.attisdropped) AS columnas,
  (SELECT jsonb_agg(jsonb_build_object('definicion',pg_get_constraintdef(k.oid),'validada',k.convalidated))
   FROM pg_constraint k WHERE k.conrelid=r.oid) AS restricciones,
  (SELECT jsonb_agg(pg_get_indexdef(i.indexrelid)) FROM pg_index i WHERE i.indrelid=r.oid) AS indices,
  (SELECT jsonb_object_agg(role_name,jsonb_build_object('lectura',has_table_privilege(role_name,r.oid,'SELECT'),
    'escritura',has_table_privilege(role_name,r.oid,'INSERT,UPDATE,DELETE')))
   FROM unnest(ARRAY['anon','authenticated','service_role']) AS roles(role_name)) AS permisos
FROM rels r LEFT JOIN pg_class c ON c.oid=r.oid ORDER BY r.name;

SELECT p.proname,pg_get_function_identity_arguments(p.oid) AS firma,p.prosecdef,p.proconfig,
 has_function_privilege('anon',p.oid,'EXECUTE') AS anon,
 has_function_privilege('authenticated',p.oid,'EXECUTE') AS authenticated,
 has_function_privilege('service_role',p.oid,'EXECUTE') AS service_role
FROM pg_proc p JOIN pg_namespace s ON s.oid=p.pronamespace
WHERE s.nspname='public' AND p.proname LIKE 'autoruta_%'
ORDER BY p.proname,firma;
SELECT to_regclass('supabase_migrations.schema_migrations') IS NOT NULL AS tabla_migraciones_disponible;
COMMIT;
