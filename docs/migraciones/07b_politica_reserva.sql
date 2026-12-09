-- Instalar después de 07_reservas.sql. El administrador publica el texto aprobado desde Reservas.
BEGIN;

CREATE OR REPLACE FUNCTION public.autoruta_publish_reservation_terms(
  p_actor integer, p_version text, p_text text, p_daily numeric
) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  published_at timestamptz;
  previous_daily numeric;
BEGIN
  IF NOT public.autoruta_is_enabled_admin(p_actor) THEN
    RAISE EXCEPTION USING ERRCODE = 'RS403';
  END IF;
  IF p_version IS NULL OR length(btrim(p_version)) NOT BETWEEN 1 AND 100 OR p_version !~ '[^[:space:]]'
     OR p_text IS NULL OR length(p_text) > 20000 OR p_text !~ '[^[:space:]]'
     OR (p_daily IS NOT NULL AND (p_daily NOT BETWEEN 0 AND 9999999999.99 OR p_daily <> round(p_daily, 2))) THEN
    RAISE EXCEPTION USING ERRCODE = 'RS422', MESSAGE = 'Revisa la versión, el texto y el recargo diario.';
  END IF;

  LOCK TABLE public.autoruta_politica_reserva IN SHARE ROW EXCLUSIVE MODE;
  published_at := clock_timestamp();
  SELECT recargo_diario_joven INTO previous_daily
  FROM public.autoruta_politica_reserva WHERE vigente_desde <= published_at
  ORDER BY vigente_desde DESC LIMIT 1;

  INSERT INTO public.autoruta_politica_reserva (version, vigente_desde, terminos, recargo_diario_joven)
  VALUES (btrim(p_version), published_at, p_text, coalesce(p_daily, previous_daily))
  ON CONFLICT (version) DO NOTHING;
  IF NOT FOUND THEN
    RAISE EXCEPTION USING ERRCODE = 'RS409', MESSAGE = 'Esta versión ya está publicada. Usa una versión nueva.';
  END IF;

  PERFORM public.autoruta_append_audit(jsonb_build_object(
    'module', 'reservations', 'action', 'publish_terms', 'result', 'success',
    'actor_kind', 'empleado', 'actor_id', p_actor
  ));
  RETURN jsonb_build_object('version', btrim(p_version), 'text', p_text);
END;
$$;

REVOKE ALL ON FUNCTION public.autoruta_publish_reservation_terms(integer,text,text,numeric) FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.autoruta_publish_reservation_terms(integer,text,text,numeric) TO service_role;
NOTIFY pgrst, 'reload schema';

COMMIT;
