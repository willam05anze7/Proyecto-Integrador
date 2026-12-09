-- psql: ejecutar exclusivamente en una base sintética cuyo nombre termine en _synthetic.
-- Variables: actor, branch, action, record (NULL o entero), payload, hold e incident (true/false).
\set ON_ERROR_STOP on
SELECT current_database() ~ '_synthetic$' AS isolated \gset
\if :isolated
BEGIN;
SET LOCAL lock_timeout='12s';
\if :incident
  SELECT public.autoruta_incident_operation(:actor,:branch,:'action',:record,0,25,:'payload'::jsonb);
\else
  SELECT public.autoruta_maintenance_operation(:actor,:branch,:'action',:record,0,25,:'payload'::jsonb);
\endif
SELECT pg_sleep(:hold);
COMMIT;
\else
  \echo 'Este arnés requiere una base sintética.'
  \quit
\endif
