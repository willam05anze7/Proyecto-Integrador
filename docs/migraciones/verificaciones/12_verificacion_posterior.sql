-- AutoRuta 12, verificación posterior. Inventario de solo lectura y sin datos privados.
BEGIN READ ONLY;
WITH expected(name) AS (VALUES ('usuario'),('cliente'),('vehiculo'),('autoruta_documento_vehicular'),('incidente'),('mantenimiento'),('autoruta_workshop_part'),('autoruta_audit_event'),('autoruta_notice'),('autoruta_notice_event'),('autoruta_notice_attempt'),('autoruta_notice_device'),('autoruta_firebase_customer')),
targets AS (SELECT name,to_regclass(format('public.%I',name)) AS oid FROM expected)
SELECT t.name,t.oid IS NOT NULL AS present,c.relkind,c.relrowsecurity,
  (SELECT jsonb_agg(jsonb_build_object('column',a.attname,'type',format_type(a.atttypid,a.atttypmod),'identity',a.attidentity,
   'not_null',a.attnotnull) ORDER BY a.attnum) FROM pg_attribute a
   WHERE a.attrelid=t.oid AND a.attnum>0 AND NOT a.attisdropped) AS columns,
  (SELECT jsonb_agg(jsonb_build_object('constraint',x.conname,'definition',pg_get_constraintdef(x.oid),'validated',x.convalidated))
   FROM pg_constraint x WHERE x.conrelid=t.oid) AS constraints,
  (SELECT jsonb_agg(jsonb_build_object('index',pg_get_indexdef(i.indexrelid),'valid',i.indisvalid))
   FROM pg_index i WHERE i.indrelid=t.oid) AS indexes,
  (SELECT jsonb_agg(x.tgname ORDER BY x.tgname) FROM pg_trigger x WHERE x.tgrelid=t.oid AND NOT x.tgisinternal) AS triggers,
  (SELECT jsonb_object_agg(role_name,jsonb_build_object(
    'read',has_table_privilege(role_name,t.oid,'SELECT'),'write',has_table_privilege(role_name,t.oid,'INSERT, UPDATE, DELETE')))
    FROM unnest(ARRAY['anon','authenticated','service_role']) AS roles(role_name)) AS grants
FROM targets t LEFT JOIN pg_class c ON c.oid=t.oid ORDER BY t.name;

SELECT p.proname,pg_get_function_identity_arguments(p.oid) AS args,p.prosecdef,p.proconfig,
  has_function_privilege('anon',p.oid,'EXECUTE') AS anon,
  has_function_privilege('authenticated',p.oid,'EXECUTE') AS authenticated,
  has_function_privilege('service_role',p.oid,'EXECUTE') AS service_role
FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace
WHERE n.nspname='public' AND p.proname ~ '^autoruta_(notice|business|append_audit|audit_allowed|finance|verified_oil)'
ORDER BY p.proname,args;

SELECT module,entity_kind,count(*) AS events FROM public.autoruta_audit_event
 GROUP BY module,entity_kind ORDER BY module,entity_kind;
SELECT count(*) FILTER(WHERE n.read_at<e.created_at) AS read_before_creation,
  count(*) FILTER(WHERE num_nonnulls(n.employee,n.customer)<>1) AS invalid_recipient
FROM public.autoruta_notice n JOIN public.autoruta_notice_event e ON e.id=n.event_id;
SELECT count(*) FILTER(WHERE a.outcome IS NULL AND a.leased_until<statement_timestamp()) AS recoverable_lease,
  count(*) FILTER(WHERE (a.lease IS NULL)<>(a.leased_until IS NULL)) AS inconsistent_lease
FROM public.autoruta_notice_attempt a;
SELECT count(*) AS duplicate_events FROM (
  SELECT 1 FROM public.autoruta_notice_event GROUP BY kind,origin,cycle,branch HAVING count(*)>1
) d;
COMMIT;
