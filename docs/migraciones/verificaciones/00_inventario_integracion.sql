-- Catálogo de integración. Ejecutar posteriormente con autorización, sólo lectura.
BEGIN READ ONLY;
WITH wanted(name) AS (VALUES ('cliente'),('categoria'),('vehiculo'),('reserva'),('alquiler'),('pago'),('factura'),
 ('autoruta_audit_event'),('autoruta_tarifa_categoria'),('autoruta_plan_kilometraje'),('autoruta_regla_descuento'),
 ('autoruta_solicitud_descuento'),('autoruta_customer_status_reason'),('autoruta_notice'),('autoruta_incident_charge'),
 ('autoruta_politica_reserva'),('autoruta_guarantee_movement'),('autoruta_finance_adjustment'),
 ('autoruta_finance_receipt'),('autoruta_receivable'),('autoruta_receivable_payment'),
 ('autoruta_settlement'),('autoruta_invoice_document'),('autoruta_cash_closing')),
rels AS (SELECT name,to_regclass('public.'||name) AS oid FROM wanted)
SELECT r.name,r.oid IS NOT NULL AS presente,c.relrowsecurity AS rls,
  (SELECT jsonb_agg(jsonb_build_object('columna',a.attname,'tipo',format_type(a.atttypid,a.atttypmod),
    'no_nulo',a.attnotnull,'identidad',a.attidentity) ORDER BY a.attnum)
   FROM pg_attribute a WHERE a.attrelid=r.oid AND a.attnum>0 AND NOT a.attisdropped) AS columnas,
  (SELECT jsonb_agg(jsonb_build_object('definicion',pg_get_constraintdef(k.oid),'validada',k.convalidated))
   FROM pg_constraint k WHERE k.conrelid=r.oid) AS restricciones,
  (SELECT jsonb_agg(pg_get_indexdef(i.indexrelid)) FROM pg_index i WHERE i.indrelid=r.oid) AS indices,
  (SELECT jsonb_agg(jsonb_build_object('nombre',t.tgname,'habilitacion',t.tgenabled,
    'funcion',t.tgfoid::regprocedure::text) ORDER BY t.tgname)
   FROM pg_trigger t WHERE t.tgrelid=r.oid AND NOT t.tgisinternal) AS triggers,
  (SELECT jsonb_agg(jsonb_build_object('nombre',p.polname,'comando',p.polcmd,
    'permisiva',p.polpermissive,'roles',p.polroles) ORDER BY p.polname)
   FROM pg_policy p WHERE p.polrelid=r.oid) AS politicas,
  (SELECT jsonb_object_agg(role_name,jsonb_build_object('lectura',has_table_privilege(role_name,r.oid,'SELECT'),
    'insertar',has_table_privilege(role_name,r.oid,'INSERT'),
    'actualizar',has_table_privilege(role_name,r.oid,'UPDATE'),
    'borrar',has_table_privilege(role_name,r.oid,'DELETE')))
   FROM unnest(ARRAY['anon','authenticated','service_role']) AS roles(role_name)) AS permisos
FROM rels r LEFT JOIN pg_class c ON c.oid=r.oid ORDER BY r.name;

SELECT p.proname,pg_get_function_identity_arguments(p.oid) AS firma,p.prosecdef,
 ARRAY(SELECT setting FROM unnest(p.proconfig) AS settings(setting) WHERE setting LIKE 'search_path=%') AS search_path,
 has_function_privilege('anon',p.oid,'EXECUTE') AS anon,
 has_function_privilege('authenticated',p.oid,'EXECUTE') AS authenticated,
 has_function_privilege('service_role',p.oid,'EXECUTE') AS service_role
FROM pg_proc p JOIN pg_namespace s ON s.oid=p.pronamespace
WHERE s.nspname='public' AND p.proname LIKE 'autoruta_%'
ORDER BY p.proname,firma;
SELECT conrelid::regclass::text AS origen, conname, confrelid::regclass::text AS referencia
FROM pg_constraint WHERE contype='f' AND connamespace='public'::regnamespace
ORDER BY origen,conname;
SELECT to_regclass('supabase_migrations.schema_migrations') IS NOT NULL AS tabla_migraciones_disponible;
COMMIT;
