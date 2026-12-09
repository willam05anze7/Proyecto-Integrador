-- Lecturas del libro financiero, después de 09a.
BEGIN;
DO $$
BEGIN
  RAISE EXCEPTION 'AutoRuta 09c bloqueada: falta validar el enlace en PostgreSQL aislado';
END;
$$;

CREATE FUNCTION public.autoruta_finance_authoritative(
  p_action text,p_actor integer,p_branch integer,p_reservation integer,p_request jsonb
) RETURNS jsonb LANGUAGE plpgsql SET search_path = '' AS $$
BEGIN
  IF p_action = 'scope' THEN
    PERFORM public.autoruta_finance_actor(p_actor,p_branch,ARRAY[1,2]);
    RETURN jsonb_build_object('verified',true,'authorized', EXISTS (
      SELECT 1 FROM public.reserva WHERE id_reserva=p_reservation AND id_sucursal_salida=p_branch
    ));
  END IF;
  RETURN jsonb_build_object('verified',false,'authorized', EXISTS (
    SELECT 1 FROM public.reserva WHERE id_reserva=p_reservation AND id_sucursal_salida=p_branch
  ));
END;
$$;

CREATE FUNCTION public.autoruta_finance_scoped_balance(p_branch integer,p_reservation integer)
RETURNS jsonb LANGUAGE plpgsql STABLE SET search_path = '' AS $$
DECLARE snapshot jsonb;
BEGIN
  SELECT public.autoruta_pagos_estado_reserva(r.id_reserva,r.vence_anticipo,statement_timestamp())
      || jsonb_build_object('state',r.estado,'advance_deadline',r.vence_anticipo)
    INTO snapshot FROM public.reserva r
    WHERE r.id_reserva=p_reservation AND r.id_sucursal_salida=p_branch;
  IF NOT FOUND THEN RAISE EXCEPTION USING ERRCODE='AF404'; END IF;
  IF snapshot->'verified' IS DISTINCT FROM 'true'::jsonb THEN
    RAISE EXCEPTION USING ERRCODE='AF503';
  END IF;
  RETURN snapshot;
END;
$$;

CREATE FUNCTION public.autoruta_reservation_finance_summary(
  p_actor integer,p_branch integer,p_reservation integer
) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE snapshot jsonb;
BEGIN
  PERFORM public.autoruta_finance_actor(p_actor,p_branch,ARRAY[1,2,3,5]);
  snapshot := public.autoruta_finance_scoped_balance(p_branch,p_reservation);
  RETURN jsonb_build_object(
    'reservation_id',p_reservation,'branch_id',p_branch,
    'revision',snapshot->>'revision','state',snapshot->>'state',
    'currency',snapshot->>'currency','agreed_price',snapshot->>'confirmed_price',
    'advance_required',snapshot->>'advance_required','advance_accredited',snapshot->>'paid',
    'advance_pending',greatest(0,(snapshot->>'advance_required')::numeric-(snapshot->>'paid')::numeric)::text,
    'advance_deadline',snapshot->'advance_deadline'
  );
END;
$$;

CREATE OR REPLACE FUNCTION public.autoruta_guarantee_balance(
  p_actor integer,p_branch integer,p_reservation integer
) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE snapshot jsonb;
BEGIN
  PERFORM public.autoruta_finance_actor(p_actor,p_branch,ARRAY[1,2]);
  snapshot := public.autoruta_finance_scoped_balance(p_branch,p_reservation);
  RETURN jsonb_build_object('reservation_id',p_reservation,'currency',snapshot->>'currency',
    'required',snapshot->>'deposit_required','in_custody',snapshot->>'guarantee',
    'outstanding',greatest(0,(snapshot->>'deposit_required')::numeric-(snapshot->>'guarantee')::numeric)::text);
END;
$$;

REVOKE ALL ON FUNCTION public.autoruta_finance_authoritative(text,integer,integer,integer,jsonb),
  public.autoruta_finance_scoped_balance(integer,integer),
  public.autoruta_reservation_finance_summary(integer,integer,integer)
  FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.autoruta_reservation_finance_summary(integer,integer,integer) TO service_role;

COMMIT;
