-- psql: variables hold (segundos) y scenario (claim=true/evaluate=false), vehicle si evaluate.
\set ON_ERROR_STOP on
SELECT current_database() ~ '_synthetic$' AS isolated \gset
\if :isolated
BEGIN;
SET LOCAL lock_timeout='12s';
\if :scenario
  SELECT job->>'job_id' AS synthetic_job
    FROM jsonb_array_elements(public.autoruta_notice_claim(10)) AS jobs(job);
\else
  SELECT public.autoruta_notice_evaluate_vehicle(:vehicle);
\endif
SELECT pg_sleep(:hold);
COMMIT;
\else
  \echo 'Usa una base local sintética.'
  \quit
\endif
