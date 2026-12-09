-- Política aprobada: mínimo del 30%, con techo al céntimo de BOB.
BEGIN;

CREATE FUNCTION public.autoruta_bob_advance(p_total numeric)
RETURNS numeric LANGUAGE sql IMMUTABLE STRICT SET search_path = '' AS $$
  SELECT round(ceil(p_total * 30) / 100, 2);
$$;

REVOKE ALL ON FUNCTION public.autoruta_bob_advance(numeric) FROM PUBLIC, anon, authenticated, service_role;

-- Cambia únicamente la comprobación de una cotización nueva. Las filas existentes
-- y los flujos que consultan el umbral persistido conservan sus importes.
DO $$
DECLARE
  definition text := pg_get_functiondef('public.autoruta_write_reservation(text,integer,text,jsonb)'::regprocedure);
  previous text := '(terms->>''advance'')::numeric IS DISTINCT FROM round((terms->>''total'')::numeric * 0.30, 2)';
  parts text[];
BEGIN
  parts := string_to_array(definition, previous);
  IF cardinality(parts) <> 2 THEN
    RAISE EXCEPTION 'AutoRuta 07c requiere el validador de cotización del paso 07';
  END IF;
  EXECUTE parts[1] || '(terms->>''total'')::numeric <> trunc((terms->>''total'')::numeric, 2)
    OR (terms->>''advance'')::numeric IS DISTINCT FROM public.autoruta_bob_advance((terms->>''total'')::numeric)' || parts[2];
END;
$$;

COMMIT;
