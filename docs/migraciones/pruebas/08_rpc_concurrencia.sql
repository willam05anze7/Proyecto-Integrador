-- Ejecutar en psql, solo sobre una copia desechable con fixtures sintéticos aprobados.
-- Véase 08_integracion.md para los parámetros y la coordinación de dos sesiones.
\set ON_ERROR_STOP on
\if :{?autoruta_isolated_fixture}
\else
  \echo 'Falta autoruta_isolated_fixture. Termine esta sesión y use una base sintética desechable.'
  SELECT 1 / 0 AS missing_isolated_fixture;
\endif

BEGIN;
SET LOCAL lock_timeout = '20s';
SET LOCAL statement_timeout = '30s';
SET LOCAL ROLE service_role;

\if :delivery
  SELECT public.autoruta_confirm_delivery(:actor, :branch, :'request'::jsonb, :'intent') AS receipt \gset
  SELECT public.autoruta_delivery_receipt(:actor, :branch,
    (:'request'::jsonb->>'idempotency_key')::uuid, :'intent') IS NOT DISTINCT FROM :'receipt'::jsonb AS same_receipt \gset
\elif :return
  SELECT public.autoruta_confirm_return(:actor, :branch, :resource, :'request'::jsonb, :'intent', :'policy') AS receipt \gset
  SELECT public.autoruta_return_receipt(:actor, :branch, :resource,
    (:'request'::jsonb->>'idempotency_key')::uuid, :'intent') IS NOT DISTINCT FROM :'receipt'::jsonb AS same_receipt \gset
\else
  SELECT public.autoruta_complete_cleaning(:actor, :branch, :'resource'::uuid, :'key'::uuid, true) AS receipt \gset
  SELECT public.autoruta_cleaning_receipt(:actor, :branch, :'resource'::uuid,
    :'key'::uuid) IS NOT DISTINCT FROM :'receipt'::jsonb AS same_receipt \gset
\endif

\if :same_receipt
  -- En A, pause después de calcular el comprobante mientras inicia B.
  SELECT pg_sleep(:hold_seconds);
  COMMIT;
  SELECT :'receipt'::jsonb AS synthetic_receipt;
\else
  ROLLBACK;
  \echo 'El comprobante no se recuperó en la transacción. Prueba fallida.'
  SELECT 1 / 0 AS different_receipt;
\endif
