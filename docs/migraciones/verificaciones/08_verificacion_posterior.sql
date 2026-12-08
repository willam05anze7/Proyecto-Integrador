-- Solo lectura. Usar exclusivamente después de instalar 08 en la instancia sintética.
BEGIN READ ONLY;

WITH expected_tables(name) AS (
  VALUES ('autoruta_operation_preparation'), ('autoruta_operation_act'),
    ('autoruta_operation_evidence'), ('autoruta_operation_receipt'),
    ('autoruta_return_charge'), ('autoruta_cleaning_task')
), expected_rpc(signature, exposed) AS (
  VALUES
    ('autoruta_confirm_delivery(integer,integer,jsonb,text)', true),
    ('autoruta_confirm_return(integer,integer,integer,jsonb,text,text)', true),
    ('autoruta_complete_cleaning(integer,integer,uuid,uuid,boolean)', true),
    ('autoruta_operation_evidence_preflight(integer,integer,uuid,uuid,text,text,text,text,bigint,text,text)', true),
    ('autoruta_register_operation_evidence(integer,integer,uuid,uuid,text,text,text,text,bigint,text,text,text)', true),
    ('autoruta_operation_evidence_access(integer,integer,uuid)', true),
    ('autoruta_confirm_operation(text,integer,integer,integer,jsonb,text,text)', false),
    ('autoruta_operation_replay(integer,integer,text,uuid,text,text)', false),
    ('autoruta_operation_authority(text,integer,integer,integer,integer,jsonb,jsonb,timestamp with time zone)', false),
    ('autoruta_handover_authoritative(text,integer,integer,integer,integer,jsonb,jsonb,timestamp with time zone)', false)
), table_privileges AS (
  SELECT t.name, coalesce(c.relrowsecurity,false)
    AND NOT EXISTS (
      SELECT 1 FROM unnest(ARRAY['anon','authenticated','service_role']) AS role(name)
      CROSS JOIN unnest(ARRAY['SELECT','INSERT','UPDATE','DELETE','TRUNCATE','REFERENCES','TRIGGER']) AS privilege(name)
      WHERE has_table_privilege(role.name,c.oid,privilege.name)
    ) AS ok
  FROM expected_tables t LEFT JOIN pg_class c ON c.oid=to_regclass('public.' || t.name)
), rpc_privileges AS (
  SELECT e.signature, coalesce(
    NOT has_function_privilege('anon',p.oid,'EXECUTE')
    AND NOT has_function_privilege('authenticated',p.oid,'EXECUTE')
    AND has_function_privilege('service_role',p.oid,'EXECUTE')=e.exposed
    AND (NOT e.exposed OR p.prosecdef)
    AND coalesce(p.proconfig @> ARRAY['search_path=""'],false), false) AS ok
  FROM expected_rpc e LEFT JOIN pg_proc p ON p.oid=to_regprocedure('public.' || e.signature)
), invariants(name, ok) AS (
  SELECT 'alquiler_por_reserva', NOT EXISTS (SELECT 1 FROM public.alquiler GROUP BY id_reserva HAVING count(*) > 1)
  UNION ALL SELECT 'contrato_por_alquiler', NOT EXISTS (SELECT 1 FROM public.contrato GROUP BY id_alquiler HAVING count(*) > 1)
  UNION ALL SELECT 'devolucion_por_alquiler', NOT EXISTS (SELECT 1 FROM public.devolucion GROUP BY id_alquiler HAVING count(*) > 1)
  UNION ALL SELECT 'alquiler_abierto_por_vehiculo', NOT EXISTS (
    SELECT 1 FROM public.alquiler a JOIN public.reserva r USING (id_reserva)
    WHERE NOT EXISTS (SELECT 1 FROM public.devolucion d WHERE d.id_alquiler=a.id_alquiler)
    GROUP BY r.id_vehiculo HAVING count(*) > 1
  )
  UNION ALL SELECT 'vinculo_acta_preparacion', NOT EXISTS (
    SELECT 1 FROM public.autoruta_operation_act a JOIN public.autoruta_operation_preparation p ON p.id=a.preparation_id
    JOIN public.alquiler l ON l.id_alquiler=a.id_alquiler
    LEFT JOIN public.devolucion d ON d.id_devolucion=a.id_devolucion
    WHERE l.id_reserva IS DISTINCT FROM p.id_reserva
      OR (a.id_devolucion IS NULL AND p.phase <> 'delivery')
      OR (a.id_devolucion IS NOT NULL AND
        (p.phase <> 'return' OR p.id_alquiler IS DISTINCT FROM l.id_alquiler OR d.id_alquiler IS DISTINCT FROM l.id_alquiler))
  )
  UNION ALL SELECT 'evidencia_del_acta', NOT EXISTS (
    SELECT 1 FROM public.autoruta_operation_evidence e JOIN public.autoruta_operation_act a ON a.id=e.act_id
    WHERE e.preparation_id IS DISTINCT FROM a.preparation_id
  )
  UNION ALL SELECT 'siete_cargos_y_una_moneda_por_acta_devolucion', NOT EXISTS (
    SELECT 1 FROM public.autoruta_operation_act a
    LEFT JOIN public.autoruta_return_charge c USING (id_devolucion)
    WHERE a.id_devolucion IS NOT NULL
    GROUP BY a.id_devolucion HAVING count(c.id) <> 7 OR count(DISTINCT c.line->>'currency') <> 1
  )
  UNION ALL SELECT 'bucket_privado', coalesce((
    SELECT NOT public AND file_size_limit=5242880
      AND allowed_mime_types @> ARRAY['image/jpeg','image/png','image/webp']
      AND cardinality(allowed_mime_types)=3
    FROM storage.buckets WHERE id='evidencias-operaciones'
  ),false)
  UNION ALL SELECT 'rls_objetos', coalesce((
    SELECT relrowsecurity FROM pg_class WHERE oid=to_regclass('storage.objects')
  ),false)
  UNION ALL SELECT 'filtro_auditoria', public.autoruta_audit_allowed_values(
    '{"estado_vehiculo":"en limpieza","kilometraje_actual":70,"token":"prueba","password":"prueba","signature":"prueba","photo":"prueba","path":"prueba","signed_url":"prueba"}'::jsonb
  ) IS NOT DISTINCT FROM '{"estado_vehiculo":"en limpieza","kilometraje_actual":70}'::jsonb
)
SELECT scope,name,ok FROM (
  SELECT 'table' AS scope,name,ok FROM table_privileges
  UNION ALL SELECT 'rpc',signature,ok FROM rpc_privileges
  UNION ALL SELECT 'domain',name,ok FROM invariants
) checks ORDER BY scope,name;

COMMIT;
