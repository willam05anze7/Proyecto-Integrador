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
  active_vehicle integer;
  active_start timestamp;
  next_record record;
  rental_records jsonb;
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
    WHEN 'read_rentals', 'read_rental', 'late_rentals' THEN
      PERFORM public.autoruta_operation_actor(p_actor, p_branch, ARRAY[2,5]);
      SELECT coalesce(jsonb_agg(to_jsonb(records) ORDER BY records.due_at,records.rental_id),'[]'::jsonb)
      INTO rental_records
      FROM (
        SELECT a.id_alquiler AS rental_id,r.id_reserva AS reservation_id,r.id_vehiculo AS vehicle_id,
          r.id_sucursal_recepcion AS receive_branch_id,r.revision::text AS revision,
          a.fecha_alquiler AT TIME ZONE 'America/La_Paz' AS started_at,
          r.fecha_fin AT TIME ZONE 'America/La_Paz' AS due_at,
          r.id_cliente AS customer_id,c.id_contrato AS contract_id,
          CASE WHEN r.estado='en curso' AND d.id_alquiler IS NULL THEN 'activo'
               WHEN r.estado='finalizada' AND d.id_alquiler IS NOT NULL THEN 'cerrado'
               ELSE 'inconsistente' END AS state
        FROM public.alquiler a JOIN public.reserva r USING (id_reserva)
        LEFT JOIN public.devolucion d USING (id_alquiler)
        LEFT JOIN public.contrato c USING (id_alquiler)
        WHERE r.id_sucursal_recepcion=p_branch
          AND (p_rental IS NULL OR a.id_alquiler=p_rental)
          AND (p_action <> 'read_rental' OR p_rental IS NOT NULL)
          AND (p_action <> 'late_rentals' OR r.fecha_fin AT TIME ZONE 'America/La_Paz' < p_now)
          AND (NOT (p_action='late_rentals' OR (p_request->'active' = 'true'::jsonb) IS TRUE)
               OR (r.estado='en curso' AND d.id_alquiler IS NULL))
        ORDER BY due_at,rental_id
        OFFSET CASE WHEN p_action='read_rental' THEN 0 ELSE greatest(0,(p_request->>'offset')::integer) END
        LIMIT CASE WHEN p_action='read_rental' THEN 1 ELSE least(100,greatest(1,(p_request->>'limit')::integer)) END
      ) records;
      RETURN jsonb_build_object('verified',true,'records',rental_records,'record',rental_records->0);
    WHEN 'next_pickup' THEN
      PERFORM public.autoruta_operation_actor(p_actor, p_branch, ARRAY[2,5]);
      SELECT r.id_vehiculo,r.fecha_inicio INTO active_vehicle,active_start
      FROM public.alquiler a JOIN public.reserva r USING (id_reserva)
      WHERE a.id_alquiler=p_rental AND r.id_sucursal_recepcion=p_branch
        AND r.estado='en curso'
        AND NOT EXISTS (SELECT 1 FROM public.devolucion d WHERE d.id_alquiler=a.id_alquiler);
      IF NOT FOUND THEN RETURN jsonb_build_object('verified',false); END IF;
      SELECT r.id_reserva,r.id_sucursal_salida,r.fecha_inicio INTO next_record
      FROM public.reserva r WHERE r.id_vehiculo=active_vehicle AND r.estado='confirmada'
        AND r.fecha_inicio>active_start
      ORDER BY r.fecha_inicio,r.id_reserva LIMIT 1;
      IF NOT FOUND THEN
        RETURN jsonb_build_object('verified',true,'value',jsonb_build_object('verified',true,'pickup',NULL));
      END IF;
      IF next_record.id_sucursal_salida IS DISTINCT FROM p_branch THEN
        RETURN jsonb_build_object('verified',false);
      END IF;
      RETURN jsonb_build_object('verified',true,'value',jsonb_build_object('verified',true,'pickup',
        jsonb_build_object('reservation_id',next_record.id_reserva,'vehicle_id',active_vehicle,
          'starts_at',next_record.fecha_inicio AT TIME ZONE 'America/La_Paz')));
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
