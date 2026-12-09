BEGIN READ ONLY;

WITH wanted(signature) AS (VALUES
  ('public.autoruta_write_reservation(text,integer,text,jsonb)'),
  ('public.autoruta_reservation_payment_terms(integer,integer,integer)'),
  ('public.autoruta_confirm_paid_reservation(integer,integer,integer,text,integer)'),
  ('public.autoruta_confirm_reservation_after_payment(integer,integer)'),
  ('public.autoruta_bob_advance(numeric)'),
  ('public.autoruta_operation_actor(integer,integer,integer[])'),
  ('public.autoruta_finance_actor(integer,integer,integer[])'),
  ('public.autoruta_finance_context(text,integer,integer,integer,jsonb)'),
  ('public.autoruta_finance_projection(integer,jsonb)'),
  ('public.autoruta_record_payment(integer,integer,integer,jsonb)'),
  ('public.autoruta_read_payments(integer,integer,integer,integer,integer)'),
  ('public.autoruta_guarantee_balance(integer,integer,integer)'),
  ('public.autoruta_finance_authoritative(text,integer,integer,integer,jsonb)'),
  ('public.autoruta_pagos_estado_reserva(integer,timestamptz,timestamptz)'),
  ('public.autoruta_finance_verification(integer,integer,integer,text)'),
  ('public.autoruta_handover_authoritative(text,integer,integer,integer,integer,jsonb,jsonb,timestamptz)'),
  ('public.autoruta_reservation_finance_summary(integer,integer,integer)'),
  ('public.autoruta_cobranzas_elegibilidad_reserva(integer,integer,numeric)')
)
SELECT w.signature,p.oid IS NOT NULL AS present,p.prosecdef AS security_definer,md5(p.prosrc) AS body_md5,
       has_function_privilege('anon',p.oid,'EXECUTE') AS anon_execute,
       has_function_privilege('authenticated',p.oid,'EXECUTE') AS authenticated_execute,
       has_function_privilege('service_role',p.oid,'EXECUTE') AS service_execute
FROM wanted w LEFT JOIN pg_proc p ON p.oid=to_regprocedure(w.signature)
ORDER BY w.signature;

WITH wanted(name) AS (VALUES
  ('pago'),('reserva'),('alquiler'),('devolucion'),('app_acta'),('app_dispositivo'),
  ('app_incidente'),('app_sucursal_ubicacion'),('autoruta_guarantee_movement'),
  ('autoruta_finance_authorization'),('autoruta_finance_adjustment'),('autoruta_finance_receipt'),
  ('autoruta_receivable'),('autoruta_receivable_payment'),('autoruta_operation_evidence')
)
SELECT w.name,c.oid IS NOT NULL AS present,c.relrowsecurity AS rls,
       ARRAY(SELECT a.attname || ' ' || format_type(a.atttypid,a.atttypmod)
         FROM pg_attribute a WHERE a.attrelid=c.oid AND a.attnum>0 AND NOT a.attisdropped
         ORDER BY a.attnum) AS columns,
       ARRAY(SELECT k.conname || ' → ' || k.confrelid::regclass::text
         FROM pg_constraint k WHERE k.conrelid=c.oid AND k.contype='f' ORDER BY k.conname) AS outbound_fks,
       ARRAY(SELECT k.conrelid::regclass::text || ' → ' || k.conname
         FROM pg_constraint k WHERE k.confrelid=c.oid AND k.contype='f' ORDER BY k.conname) AS inbound_fks
FROM wanted w LEFT JOIN pg_class c ON c.oid=to_regclass('public.'||w.name)
ORDER BY w.name;

COMMIT;
