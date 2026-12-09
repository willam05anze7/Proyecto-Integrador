-- Inventario de solo lectura. Ejecutar posteriormente en una instancia autorizada.
BEGIN TRANSACTION READ ONLY;
WITH relations AS (
  SELECT c.oid,c.relname,c.relrowsecurity,c.relforcerowsecurity
  FROM pg_catalog.pg_class c JOIN pg_catalog.pg_namespace n ON n.oid=c.relnamespace
  WHERE n.nspname='public' AND c.relkind IN ('r','p','v','m') AND (
    c.relname IN ('pago','factura','reserva','reserva_extra','alquiler','devolucion',
      'contrato','cliente','usuario','sucursal','rol','extra','temporada','vehiculo')
    OR left(c.relname,9)='autoruta_'
    OR c.relname ~ '(garanti|reembols|liquidaci|cierre_caja|factur|payment|refund|deposit)'
  )
), functions AS (
  SELECT p.oid,p.proname,p.prosecdef,p.proconfig
  FROM pg_catalog.pg_proc p JOIN pg_catalog.pg_namespace n ON n.oid=p.pronamespace
  WHERE n.nspname='public' AND (left(p.proname,9)='autoruta_'
    OR p.proname ~ '(pago|garanti|reembols|liquidaci|factur|payment|refund)')
), payment_rows AS (
  SELECT to_jsonb(p) AS row_data FROM public.pago p
), payment_labels AS (
  SELECT CASE WHEN lower(btrim(row_data->>'tipo_pago')) IN
    ('adelanto','parcial','final','cargo','garantía','garantia','reembolso','reverso')
    THEN lower(btrim(row_data->>'tipo_pago')) ELSE '[otro o ausente]' END AS tipo,
    CASE WHEN lower(btrim(row_data->>'metodo_pago')) IN ('efectivo','tarjeta','transferencia','qr')
    THEN lower(btrim(row_data->>'metodo_pago')) ELSE '[otro o ausente]' END AS metodo
  FROM payment_rows
)
SELECT jsonb_build_object(
  'relations',(SELECT jsonb_agg(jsonb_build_object('name',r.relname,
    'rls',r.relrowsecurity,'force_rls',r.relforcerowsecurity,
    'columns',(SELECT jsonb_agg(jsonb_build_object('name',a.attname,'type',format_type(a.atttypid,a.atttypmod),
      'not_null',a.attnotnull,'identity',a.attidentity,'generated',a.attgenerated,'has_default',a.atthasdef,
      'sequence',pg_get_serial_sequence(format('public.%I',r.relname),a.attname)) ORDER BY a.attnum)
      FROM pg_catalog.pg_attribute a WHERE a.attrelid=r.oid AND a.attnum>0 AND NOT a.attisdropped),
    'constraints',(SELECT jsonb_agg(jsonb_build_object('name',k.conname,'validated',k.convalidated,
      'definition',pg_get_constraintdef(k.oid)) ORDER BY k.conname) FROM pg_catalog.pg_constraint k WHERE k.conrelid=r.oid),
    'indexes',(SELECT jsonb_agg(pg_get_indexdef(i.indexrelid) ORDER BY i.indexrelid)
      FROM pg_catalog.pg_index i WHERE i.indrelid=r.oid),
    'triggers',(SELECT jsonb_agg(t.tgname ORDER BY t.tgname) FROM pg_catalog.pg_trigger t
      WHERE t.tgrelid=r.oid AND NOT t.tgisinternal),
    'policies',(SELECT jsonb_agg(jsonb_build_object('name',x.policyname,'roles',x.roles,
      'command',x.cmd,'permissive',x.permissive) ORDER BY x.policyname)
      FROM pg_catalog.pg_policies x WHERE x.schemaname='public' AND x.tablename=r.relname),
    'grants',(SELECT jsonb_object_agg(g.role_name,jsonb_build_object(
      'select',has_table_privilege(g.role_name,r.oid,'SELECT'),
      'insert',has_table_privilege(g.role_name,r.oid,'INSERT'),
      'update',has_table_privilege(g.role_name,r.oid,'UPDATE'),
      'delete',has_table_privilege(g.role_name,r.oid,'DELETE'),
      'truncate',has_table_privilege(g.role_name,r.oid,'TRUNCATE')))
      FROM unnest(ARRAY['anon','authenticated','service_role']) AS g(role_name))
  ) ORDER BY r.relname) FROM relations r),
  'functions',(SELECT jsonb_agg(jsonb_build_object('name',f.proname,'args',pg_get_function_identity_arguments(f.oid),
    'definer',f.prosecdef,'search_path',(SELECT x FROM unnest(f.proconfig) x WHERE x LIKE 'search_path=%'),
    'anon',has_function_privilege('anon',f.oid,'EXECUTE'),
    'authenticated',has_function_privilege('authenticated',f.oid,'EXECUTE'),
    'service_role',has_function_privilege('service_role',f.oid,'EXECUTE')) ORDER BY f.proname,f.oid) FROM functions f),
  'dependencies',jsonb_build_object(
    'audit',to_regprocedure('public.autoruta_append_audit(jsonb,uuid)') IS NOT NULL,
    'actor_policy',to_regprocedure('public.autoruta_access_blocked(uuid)') IS NOT NULL,
    'finance_authority',to_regprocedure('public.autoruta_finance_authoritative(text,integer,integer,integer,jsonb)') IS NOT NULL,
    'reservation_confirmation',to_regprocedure('public.autoruta_confirm_paid_reservation(integer,integer,integer,text,integer)') IS NOT NULL,
    'operational_charges',to_regclass('public.autoruta_return_charge') IS NOT NULL),
  'operation_roles',(SELECT jsonb_agg(jsonb_build_object('id',id_rol,'role',nombre) ORDER BY id_rol)
    FROM public.rol WHERE id_rol BETWEEN 1 AND 5),
  'payment_types_and_methods',(SELECT jsonb_agg(to_jsonb(x) ORDER BY x.tipo,x.metodo)
    FROM (SELECT tipo,metodo,count(*) AS total FROM payment_labels GROUP BY tipo,metodo) x),
  'duplicate_payment_candidates',(SELECT count(*) FROM (
    SELECT 1 FROM payment_rows GROUP BY row_data->>'id_reserva',row_data->>'tipo_pago',
      row_data->>'metodo_pago',row_data->>'fecha_pago',row_data->>'monto' HAVING count(*)>1
  ) x),
  'duplicate_invoice_numbers',(SELECT count(*) FROM (
    SELECT 1 FROM public.factura GROUP BY numero_factura HAVING count(*)>1
  ) x),
  'payment_integrity',(SELECT jsonb_build_object('rows',count(*),
    'non_positive_or_non_finite',count(*) FILTER (WHERE monto<=0 OR monto::text IN ('NaN','Infinity','-Infinity')),
    'without_invoice',count(*) FILTER (WHERE id_factura IS NULL)) FROM public.pago)
) AS preflight_finance_09;
COMMIT;
