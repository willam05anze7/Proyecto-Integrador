-- Inventario 10 posterior. Solo lectura. Salida de catálogo, sin filas privadas.
BEGIN READ ONLY;
WITH expected(name) AS (VALUES ('taller'),('mantenimiento'),('vehiculo'),('seguro'),('traslado'),('reserva'),('alquiler'),('devolucion'),('autoruta_documento_vehicular'),('autoruta_cleaning_task'),('autoruta_audit_event'),('autoruta_workshop_incident_intent'),('autoruta_workshop_part'),('autoruta_maintenance_affected_reservation')), scoped AS (
  SELECT name,to_regclass(format('public.%I',name)) AS oid FROM expected
)
SELECT s.name,s.oid IS NOT NULL AS present,c.relrowsecurity AS rls,
  (SELECT jsonb_agg(jsonb_build_object('name',a.attname,'type',format_type(a.atttypid,a.atttypmod),
    'identity',a.attidentity,'not_null',a.attnotnull,
    'sequence',pg_get_serial_sequence(format('public.%I',s.name),a.attname)) ORDER BY a.attnum)
    FROM pg_attribute a WHERE a.attrelid=s.oid AND a.attnum>0 AND NOT a.attisdropped) AS columns,
  (SELECT jsonb_agg(jsonb_build_object('definition',pg_get_constraintdef(k.oid),'validated',k.convalidated))
    FROM pg_constraint k WHERE k.conrelid=s.oid) AS constraints,
  (SELECT jsonb_agg(jsonb_build_object('definition',pg_get_indexdef(i.indexrelid),'valid',i.indisvalid))
    FROM pg_index i WHERE i.indrelid=s.oid) AS indexes,
  (SELECT jsonb_agg(t.tgname ORDER BY t.tgname) FROM pg_trigger t WHERE t.tgrelid=s.oid AND NOT t.tgisinternal) AS triggers,
  (SELECT jsonb_object_agg(role_name,jsonb_build_object(
     'read',has_table_privilege(role_name,s.oid,'SELECT'),'write',has_table_privilege(role_name,s.oid,'INSERT, UPDATE, DELETE')))
   FROM unnest(ARRAY['anon','authenticated','service_role']) AS roles(role_name)) AS grants
FROM scoped s LEFT JOIN pg_class c ON c.oid=s.oid ORDER BY s.name;

SELECT p.proname,pg_get_function_identity_arguments(p.oid) AS args,p.prosecdef,p.proconfig,
  has_function_privilege('anon',p.oid,'EXECUTE') AS anon,
  has_function_privilege('authenticated',p.oid,'EXECUTE') AS authenticated,
  has_function_privilege('service_role',p.oid,'EXECUTE') AS service_role
FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace
WHERE n.nspname='public' AND p.proname ~ '^autoruta_(maintenance|vehicle_workshop|vehicle_maintenance|verified_oil|workshop|append_audit|handover)'
ORDER BY p.proname,args;

SELECT count(*) AS historical_maintenance,
  count(*) FILTER (WHERE kilometraje_ingreso<0 OR costo_estimado<0 OR costo_total<0
    OR costo_total::text IN ('NaN','Infinity','-Infinity')) AS invalid_numeric
FROM public.mantenimiento;
SELECT count(*) AS unsupported_vehicle_states FROM public.vehiculo WHERE estado NOT IN
  ('disponible','alquilado','en taller','en limpieza','en traslado','en_traslado','reservado');
SELECT count(*) FILTER (WHERE autoruta_revision IS NULL) AS unverified_history,
  count(*) FILTER (WHERE autoruta_urgent AND autoruta_completed_at IS NULL) AS pending_urgent FROM public.mantenimiento;
SELECT entity_kind,count(*) FROM public.autoruta_audit_event WHERE module IN ('maintenance','incident') GROUP BY entity_kind;
COMMIT;
