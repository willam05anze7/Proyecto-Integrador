-- Guion psql para fixtures sintéticos. No ejecutar en la base compartida.
\set ON_ERROR_STOP on
\if :{?autoruta_isolated_fixture}
\else
  \echo 'Se requiere confirmar la instancia desechable con autoruta_isolated_fixture.'
  SELECT 1 / 0;
\endif

-- Precondición de permisos y vínculos de las dos RPC de escritura.
DO $$
DECLARE signature text;
BEGIN
  FOREACH signature IN ARRAY ARRAY[
    'public.autoruta_record_payment(integer,integer,integer,jsonb)',
    'public.autoruta_record_guarantee(integer,integer,integer,jsonb)'
  ] LOOP
    IF has_function_privilege('anon',signature,'EXECUTE')
       OR has_function_privilege('authenticated',signature,'EXECUTE')
       OR NOT has_function_privilege('service_role',signature,'EXECUTE')
    THEN RAISE EXCEPTION 'Grants inesperados para %',signature; END IF;
  END LOOP;
  IF (SELECT count(*) FROM pg_constraint
      WHERE conrelid='public.autoruta_finance_receipt'::regclass AND contype='f' AND convalidated) <> 5
  THEN RAISE EXCEPTION 'Faltan FK validadas de los comprobantes financieros'; END IF;
END;
$$;

BEGIN;
SET LOCAL statement_timeout = '30s';
SET LOCAL lock_timeout = '20s';
SET LOCAL ROLE service_role;

\if :guarantee
  SELECT public.autoruta_record_guarantee(:'actor'::integer,:'branch'::integer,
    :'reservation'::integer,:'request'::jsonb) AS receipt \gset
  SELECT public.autoruta_record_guarantee(:'actor'::integer,:'branch'::integer,
    :'reservation'::integer,:'request'::jsonb) IS NOT DISTINCT FROM :'receipt'::jsonb AS replay_ok \gset
\else
  SELECT public.autoruta_record_payment(:'actor'::integer,:'branch'::integer,
    :'reservation'::integer,:'request'::jsonb) AS receipt \gset
  SELECT public.autoruta_record_payment(:'actor'::integer,:'branch'::integer,
    :'reservation'::integer,:'request'::jsonb) IS NOT DISTINCT FROM :'receipt'::jsonb AS replay_ok \gset
\endif
\if :replay_ok
  SELECT pg_sleep(:'hold_seconds'::integer);
  COMMIT;
  SELECT :'receipt'::jsonb AS synthetic_receipt;
\else
  ROLLBACK;
  \echo 'El reintento no recuperó el comprobante original.'
  SELECT 1 / 0;
\endif
