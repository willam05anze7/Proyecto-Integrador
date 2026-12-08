-- Solo lectura. Ejecutar en instancia autorizada después de integrar 05–07.
-- Los agregados de alquiler usan las columnas conocidas del esquema de referencia.
BEGIN READ ONLY;
WITH relations AS (
  SELECT c.oid,n.nspname,c.relname,c.relrowsecurity,c.relforcerowsecurity
  FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace
  WHERE c.relkind IN ('r','p') AND (
    (n.nspname='public' AND (
      c.relname IN ('alquiler','reserva','reserva_extra','extra','temporada','contrato','devolucion','vehiculo',
        'vehiculo_accesorio','sucursal','usuario','rol','cliente','categoria','seguro','taller',
        'mantenimiento','incidente','traslado','pago','factura')
      OR left(c.relname,9)='autoruta_'
    ))
    OR (n.nspname='storage' AND c.relname IN ('buckets','objects'))
    OR (n.nspname='auth' AND c.relname='users')
  )
), functions AS (
  SELECT p.oid,p.proname,pg_get_function_identity_arguments(p.oid) AS arguments,p.prosecdef,p.proconfig
  FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace
  WHERE n.nspname='public' AND left(p.proname,9)='autoruta_'
), open_rentals AS (
  SELECT r.id_vehiculo,r.estado,r.fecha_inicio,r.fecha_fin
  FROM public.alquiler a JOIN public.reserva r USING (id_reserva)
  WHERE NOT EXISTS (SELECT 1 FROM public.devolucion d WHERE d.id_alquiler=a.id_alquiler)
)
SELECT jsonb_build_object(
  'tables', (SELECT jsonb_agg(jsonb_build_object('schema',r.nspname,'name',r.relname,'rls',r.relrowsecurity,
    'force_rls',r.relforcerowsecurity,
    'policies',(SELECT coalesce(jsonb_agg(jsonb_build_object(
      'name',p.policyname,'command',p.cmd,'roles',p.roles,'permissive',p.permissive) ORDER BY p.policyname),'[]'::jsonb)
      FROM pg_policies p WHERE p.schemaname=r.nspname AND p.tablename=r.relname),
    'columns',(SELECT jsonb_agg(jsonb_build_object('name',a.attname,'type',format_type(a.atttypid,a.atttypmod),
      'not_null',a.attnotnull,'identity',a.attidentity,'default',pg_get_expr(d.adbin,d.adrelid),
      'owned_sequence',pg_get_serial_sequence(format('%I.%I',r.nspname,r.relname),a.attname))
      ORDER BY a.attnum) FROM pg_attribute a LEFT JOIN pg_attrdef d ON d.adrelid=a.attrelid AND d.adnum=a.attnum
      WHERE a.attrelid=r.oid AND a.attnum>0 AND NOT a.attisdropped),
    'constraints',(SELECT jsonb_agg(jsonb_build_object('type',k.contype,'definition',pg_get_constraintdef(k.oid)) ORDER BY k.conname)
      FROM pg_constraint k WHERE k.conrelid=r.oid),
    'indexes',(SELECT jsonb_agg(pg_get_indexdef(i.indexrelid) ORDER BY i.indexrelid) FROM pg_index i WHERE i.indrelid=r.oid),
    'select', jsonb_build_object('anon',has_table_privilege('anon',r.oid,'SELECT'),
      'authenticated',has_table_privilege('authenticated',r.oid,'SELECT'),'service_role',has_table_privilege('service_role',r.oid,'SELECT')),
    'write_privileges',(SELECT jsonb_object_agg(role,jsonb_build_object(
      'insert',has_table_privilege(role,r.oid,'INSERT'),'update',has_table_privilege(role,r.oid,'UPDATE'),
      'delete',has_table_privilege(role,r.oid,'DELETE'))) FROM unnest(ARRAY['anon','authenticated','service_role']) AS roles(role))
    ) ORDER BY r.nspname,r.relname) FROM relations r),
  'functions',(SELECT jsonb_agg(jsonb_build_object('name',f.proname,'args',f.arguments,'definer',f.prosecdef,
    'search_path',(SELECT setting FROM unnest(f.proconfig) setting WHERE setting LIKE 'search_path=%'),
    'anon',has_function_privilege('anon',f.oid,'EXECUTE'),'authenticated',has_function_privilege('authenticated',f.oid,'EXECUTE'),
    'service_role',has_function_privilege('service_role',f.oid,'EXECUTE')) ORDER BY f.proname,f.arguments) FROM functions f),
  'dependencies',jsonb_build_object(
    'auditoria',to_regclass('public.autoruta_audit_event') IS NOT NULL,
    'append_audit',to_regprocedure('public.autoruta_append_audit(jsonb,uuid)') IS NOT NULL,
    'access_control',to_regprocedure('public.autoruta_access_blocked(uuid)') IS NOT NULL,
    'authority_08',to_regprocedure('public.autoruta_handover_authoritative(text,integer,integer,integer,integer,jsonb,jsonb,timestamp with time zone)') IS NOT NULL,
    'acta_08',to_regclass('public.autoruta_operation_act') IS NOT NULL,
    'evidence_bucket',(SELECT jsonb_build_object('private',NOT public,'size_limit',file_size_limit,'mime_types',allowed_mime_types)
      FROM storage.buckets WHERE id='evidencias-operaciones'),
    'storage_rls',(SELECT relrowsecurity FROM pg_class WHERE oid=to_regclass('storage.objects'))),
  'reservation_states',(SELECT jsonb_agg(to_jsonb(s)) FROM (SELECT estado,count(*) FROM public.reserva GROUP BY estado) s),
  'operation_roles',(SELECT jsonb_agg(jsonb_build_object('id',id_rol,'name',nombre) ORDER BY id_rol)
    FROM public.rol WHERE id_rol IN (2,4,5)),
  'vehicle_states',(SELECT jsonb_agg(to_jsonb(s)) FROM (SELECT estado,count(*) FROM public.vehiculo GROUP BY estado) s),
  'transfer_states',(SELECT jsonb_agg(to_jsonb(s)) FROM (SELECT estado,count(*) FROM public.traslado GROUP BY estado) s),
  'open_rental_states',(SELECT jsonb_agg(to_jsonb(s)) FROM (SELECT estado,count(*) FROM open_rentals GROUP BY estado) s),
  'open_rentals_without_in_progress_reservation',(SELECT count(*) FROM open_rentals WHERE estado IS DISTINCT FROM 'en curso'),
  'open_rentals_with_invalid_interval',(SELECT count(*) FROM open_rentals WHERE fecha_fin <= fecha_inicio),
  'duplicate_rentals',(SELECT count(*) FROM (SELECT id_reserva FROM public.alquiler GROUP BY 1 HAVING count(*)>1) d),
  'duplicate_contracts',(SELECT count(*) FROM (SELECT id_alquiler FROM public.contrato GROUP BY 1 HAVING count(*)>1) d),
  'duplicate_returns',(SELECT count(*) FROM (SELECT id_alquiler FROM public.devolucion GROUP BY 1 HAVING count(*)>1) d),
  'vehicles_with_multiple_open_rentals',(SELECT count(*) FROM (
    SELECT id_vehiculo FROM open_rentals GROUP BY id_vehiculo HAVING count(*)>1) d)
) AS preflight_08;
COMMIT;
