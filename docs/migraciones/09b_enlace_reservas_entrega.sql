-- Proyecciones de lectura respaldadas por 07, 08 y 09a.
BEGIN;
DO $$
BEGIN
  RAISE EXCEPTION 'AutoRuta 09b bloqueada: falta validar el enlace en PostgreSQL aislado';
END;
$$;

DO $$
BEGIN
  IF to_regprocedure('public.autoruta_operation_actor(integer,integer,integer[])') IS NULL
    OR to_regprocedure('public.autoruta_pagos_estado_reserva(integer,timestamptz,timestamptz)') IS NULL
  THEN RAISE EXCEPTION 'AutoRuta 09b requiere Entrega 08 y el enlace financiero 09a'; END IF;
END;
$$;

CREATE FUNCTION public.autoruta_handover_authoritative(
  p_action text, p_actor integer, p_branch integer, p_reservation integer, p_rental integer,
  p_request jsonb, p_preparation jsonb, p_now timestamptz
) RETURNS jsonb LANGUAGE plpgsql SET search_path = '' AS $$
DECLARE
  revision_actual text;
BEGIN
  CASE p_action
    WHEN 'delivery_candidates' THEN
      PERFORM public.autoruta_operation_actor(p_actor, p_branch, ARRAY[2,5]);
      RETURN jsonb_build_object('verified', true, 'records', public.autoruta_confirmed_reservations(
        p_branch, p_reservation, NULL, (p_request->>'offset')::integer, (p_request->>'limit')::integer));
    WHEN 'payment_verification' THEN
      PERFORM public.autoruta_operation_actor(p_actor, p_branch, ARRAY[2,5]);
      SELECT r.revision::text INTO revision_actual FROM public.reserva r
        WHERE r.id_reserva = p_reservation AND r.id_sucursal_salida = p_branch;
      IF NOT FOUND THEN RETURN jsonb_build_object('verified', true, 'value', NULL); END IF;
      RETURN jsonb_build_object('verified', true, 'value',
        public.autoruta_finance_verification(p_actor, p_branch, p_reservation, revision_actual));
    ELSE
      RETURN jsonb_build_object('verified', false);
  END CASE;
EXCEPTION
  WHEN SQLSTATE 'AF404' THEN RAISE EXCEPTION USING ERRCODE = 'AD404';
  WHEN SQLSTATE 'AF412' OR SQLSTATE 'AF503' THEN RETURN jsonb_build_object('verified', false);
END;
$$;

REVOKE ALL ON FUNCTION public.autoruta_handover_authoritative(
  text,integer,integer,integer,integer,jsonb,jsonb,timestamptz
) FROM PUBLIC, anon, authenticated, service_role;

COMMIT;
