-- Solo lectura. Ejecutar después del núcleo en una copia autorizada.
BEGIN TRANSACTION READ ONLY;

WITH expected(name) AS (VALUES
  ('pago'),('factura'),('autoruta_guarantee_movement'),('autoruta_finance_receipt'),
  ('autoruta_finance_authorization'),('autoruta_finance_adjustment'),('autoruta_settlement'),
  ('autoruta_invoice_document'),('autoruta_invoice_line'),('autoruta_receivable'),
  ('autoruta_receivable_payment'),('autoruta_cash_closing'),('autoruta_cash_closing_line'),
  ('autoruta_cash_closing_method'),('autoruta_audit_event')
), relations AS (
  SELECT name,to_regclass(format('public.%I',name)) AS oid FROM expected
)
SELECT r.name,r.oid IS NOT NULL AS present,c.relrowsecurity AS rls,
  (SELECT jsonb_agg(jsonb_build_object(
     'name',a.attname,'type',format_type(a.atttypid,a.atttypmod),'identity',a.attidentity,
     'sequence',pg_get_serial_sequence(format('public.%I',r.name),a.attname),
     'not_null',a.attnotnull) ORDER BY a.attnum)
   FROM pg_attribute a WHERE a.attrelid=r.oid AND a.attnum>0 AND NOT a.attisdropped) AS columns,
  (SELECT jsonb_agg(jsonb_build_object('definition',pg_get_constraintdef(k.oid),'validated',k.convalidated))
   FROM pg_constraint k WHERE k.conrelid=r.oid) AS constraints,
  (SELECT jsonb_agg(jsonb_build_object('definition',pg_get_indexdef(i.indexrelid),'valid',i.indisvalid))
   FROM pg_index i WHERE i.indrelid=r.oid) AS indexes,
  (SELECT jsonb_object_agg(role_name,jsonb_build_object(
     'select',has_table_privilege(role_name,r.oid,'SELECT'),
     'insert',has_table_privilege(role_name,r.oid,'INSERT'),
     'update',has_table_privilege(role_name,r.oid,'UPDATE'),
     'delete',has_table_privilege(role_name,r.oid,'DELETE')))
   FROM unnest(ARRAY['anon','authenticated','service_role']) AS roles(role_name)) AS grants
FROM relations r LEFT JOIN pg_class c ON c.oid=r.oid ORDER BY r.name;

SELECT p.proname,pg_get_function_identity_arguments(p.oid) AS arguments,p.prosecdef,p.proconfig,
  has_function_privilege('anon',p.oid,'EXECUTE') AS anon,
  has_function_privilege('authenticated',p.oid,'EXECUTE') AS authenticated,
  has_function_privilege('service_role',p.oid,'EXECUTE') AS service_role
FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace
WHERE n.nspname='public' AND p.proname ~ '^autoruta_(finance|record_finance|record_payment|record_guarantee|read_finance|read_financial|read_payments|read_guarantee|payment_receipt|guarantee_balance|append_audit|audit_allowed|confirm_paid|handover_authoritative)'
ORDER BY p.proname,arguments;

SELECT jsonb_build_object(
  'legacy_payments_without_reconciliation',
    (SELECT count(*) FROM public.pago WHERE autoruta_registered_at IS NULL),
  'invalid_new_amounts',
    (SELECT count(*) FROM public.pago WHERE autoruta_registered_at IS NOT NULL AND
       (NOT(monto > 0 AND monto < 1000000000000000000) OR monto <> trunc(monto,10))),
  'duplicate_idempotent_keys',
    (SELECT count(*) FROM (SELECT 1 FROM public.autoruta_finance_receipt
      GROUP BY id_usuario,id_sucursal,operation,key HAVING count(*)>1) duplicated),
  'duplicate_invoiced_sources',
    (SELECT count(*) FROM (SELECT 1 FROM public.autoruta_invoice_line
      GROUP BY source_id HAVING count(*)>1) duplicated),
  'incompatible_original_contributions',
    (SELECT count(*) FROM public.autoruta_finance_adjustment x JOIN public.autoruta_guarantee_movement g
      ON g.id=x.original_contribution WHERE x.id_reserva<>g.id_reserva OR x.currency<>g.currency OR x.method<>g.method),
  'financial_audit_events',
    (SELECT coalesce(jsonb_object_agg(event_scope.entity_kind,event_scope.total),'{}'::jsonb) FROM (
      SELECT entity_kind,count(*) AS total FROM public.autoruta_audit_event
      WHERE module='finance' AND entity_kind IS NOT NULL GROUP BY entity_kind
    ) event_scope),
  'audit_available',to_regprocedure('public.autoruta_append_audit(jsonb,uuid)') IS NOT NULL,
  'finance_authority',to_regprocedure('public.autoruta_finance_authoritative(text,integer,integer,integer,jsonb)') IS NOT NULL,
  'read_authority',to_regprocedure('public.autoruta_finance_read_authoritative(text,integer,integer,integer,integer,integer,jsonb)') IS NOT NULL,
  'reservation_confirmation',to_regprocedure('public.autoruta_confirm_paid_reservation(integer,integer,integer,text,integer)') IS NOT NULL,
  'charge_links',(SELECT count(*) FROM pg_constraint WHERE convalidated AND conname IN (
      'autoruta_payment_return_charge_fk','autoruta_adjustment_return_charge_fk'))
) AS finance_integrity;
COMMIT;
