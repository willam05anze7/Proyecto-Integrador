-- Acreditación manual de adelantos. Ensayar con 07c y 09a–09c.
BEGIN;
DO $$
BEGIN
  RAISE EXCEPTION 'AutoRuta 09d bloqueada: falta validar la acreditación en PostgreSQL aislado';
END;
$$;

CREATE TABLE public.autoruta_payment_accreditation (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  payment_id integer NOT NULL UNIQUE REFERENCES public.pago(id_pago),
  cashier integer NOT NULL REFERENCES public.usuario(id_usuario),
  branch integer NOT NULL REFERENCES public.sucursal(id_sucursal),
  request_key uuid NOT NULL,
  reservation_revision text NOT NULL,
  amount numeric(10,2) NOT NULL CHECK (amount > 0),
  currency text NOT NULL CHECK (currency='BOB'),
  method text NOT NULL CHECK (method IN ('efectivo','tarjeta','transferencia','qr')),
  effective_at timestamptz NOT NULL,
  accredited_at timestamptz NOT NULL CHECK (accredited_at >= effective_at),
  operational_reference text,
  evidence bytea,
  evidence_digest bytea UNIQUE,
  result jsonb NOT NULL DEFAULT '{}'::jsonb,
  UNIQUE (cashier,branch,request_key),
  CHECK ((method='efectivo' AND evidence IS NULL AND evidence_digest IS NULL) OR
    (method<>'efectivo' AND operational_reference IS NOT NULL AND evidence IS NOT NULL
     AND octet_length(evidence) BETWEEN 8 AND 131072 AND evidence_digest IS NOT NULL))
);
ALTER TABLE public.autoruta_payment_accreditation ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.autoruta_payment_accreditation FROM PUBLIC,anon,authenticated,service_role;
CREATE UNIQUE INDEX autoruta_payment_accreditation_reference
  ON public.autoruta_payment_accreditation(method,operational_reference) WHERE method<>'efectivo';

-- El registro inicial es una anotación y produce un comprobante independiente.
CREATE OR REPLACE FUNCTION public.autoruta_finance_authoritative(
  p_action text,p_actor integer,p_branch integer,p_reservation integer,p_request jsonb
) RETURNS jsonb LANGUAGE plpgsql SET search_path = '' AS $$
DECLARE
  r public.reserva;
  balance jsonb;
BEGIN
  IF p_action='scope' THEN
    PERFORM public.autoruta_finance_actor(p_actor,p_branch,ARRAY[1,2,3,5]);
  ELSIF p_action='record_payment' THEN
    PERFORM public.autoruta_finance_actor(p_actor,p_branch,ARRAY[1,3,5]);
  END IF;
  SELECT * INTO r FROM public.reserva WHERE id_reserva=p_reservation AND id_sucursal_salida=p_branch;
  IF NOT FOUND THEN RETURN jsonb_build_object('authorized',false,'verified',false); END IF;
  IF p_action='scope' THEN RETURN jsonb_build_object('authorized',true,'verified',true); END IF;
  IF p_action='record_payment' AND p_request->>'kind'='adelanto' THEN
    balance := public.autoruta_pagos_estado_reserva(p_reservation,r.vence_anticipo,clock_timestamp());
    RETURN jsonb_build_object('authorized',true,'verified',balance->'verified',
      'history_complete',balance->'verified','revision',r.revision::text,'state',r.estado,
      'currency',balance->>'currency','currency_scale',2,'confirmed_price',balance->>'confirmed_price',
      'deposit_required',balance->>'deposit_required','advance_deadline',r.vence_anticipo,
      'record_allowed',r.estado='pendiente' AND (p_request->>'method'='efectivo' OR p_request->>'reference' IS NOT NULL),
      'advance_open',r.estado='pendiente',
      'accredited',false);
  END IF;
  RETURN jsonb_build_object('authorized',true,'verified',false);
END;
$$;

CREATE FUNCTION public.autoruta_accredit_advance(
  p_actor integer,p_branch integer,p_reservation integer,p_payment integer,p_request jsonb
) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  vehicle integer;
  r public.reserva;
  payment public.pago;
  accreditation public.autoruta_payment_accreditation;
  evidence_bytes bytea;
  evidence_hash bytea;
  marked_at timestamptz;
  balance jsonb;
  accreditation_result jsonb;
  event_values jsonb;
  attempt_key uuid := (p_request->>'idempotency_key')::uuid;
BEGIN
  PERFORM public.autoruta_finance_actor(p_actor,p_branch,ARRAY[1]);
  IF jsonb_typeof(p_request) IS DISTINCT FROM 'object' OR attempt_key IS NULL
    OR nullif(p_request->>'expected_revision','') IS NULL
    OR (p_request - ARRAY['idempotency_key','expected_revision','evidence_pdf']) <> '{}'::jsonb
    OR coalesce(length(p_request->>'evidence_pdf'),0)>174764
  THEN RAISE EXCEPTION USING ERRCODE='AF409'; END IF;
  IF p_request->>'evidence_pdf' IS NOT NULL THEN
    evidence_bytes := decode(p_request->>'evidence_pdf','base64');
    IF octet_length(evidence_bytes) NOT BETWEEN 8 AND 131072
      OR substring(evidence_bytes FROM 1 FOR 5) <> convert_to('%PDF-','UTF8')
    THEN RAISE EXCEPTION USING ERRCODE='AF409'; END IF;
    evidence_hash := sha256(evidence_bytes);
  END IF;
  SELECT id_vehiculo INTO vehicle FROM public.reserva WHERE id_reserva=p_reservation AND id_sucursal_salida=p_branch;
  PERFORM 1 FROM public.vehiculo WHERE id_vehiculo=vehicle FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION USING ERRCODE='AF404'; END IF;
  SELECT * INTO r FROM public.reserva WHERE id_reserva=p_reservation AND id_sucursal_salida=p_branch FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION USING ERRCODE='AF404'; END IF;
  IF r.id_vehiculo IS DISTINCT FROM vehicle THEN RAISE EXCEPTION USING ERRCODE='AF412'; END IF;
  PERFORM 1 FROM public.alquiler WHERE id_reserva=p_reservation ORDER BY id_alquiler FOR UPDATE;
  PERFORM public.autoruta_finance_actor(p_actor,p_branch,ARRAY[1]);
  SELECT * INTO payment FROM public.pago WHERE id_pago=p_payment AND id_reserva=p_reservation
    AND autoruta_branch=p_branch FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION USING ERRCODE='AF404'; END IF;
  SELECT * INTO accreditation FROM public.autoruta_payment_accreditation
    WHERE cashier=p_actor AND branch=p_branch AND request_key=attempt_key;
  IF FOUND THEN
    IF accreditation.payment_id<>p_payment
      OR accreditation.reservation_revision IS DISTINCT FROM p_request->>'expected_revision'
      OR accreditation.evidence_digest IS DISTINCT FROM evidence_hash
    THEN RAISE EXCEPTION USING ERRCODE='AF410'; END IF;
    RETURN accreditation.result;
  END IF;
  IF r.revision::text IS DISTINCT FROM p_request->>'expected_revision' THEN RAISE EXCEPTION USING ERRCODE='AF412'; END IF;
  marked_at := clock_timestamp();
  IF payment.tipo_pago IS DISTINCT FROM 'adelanto' OR payment.autoruta_accreditation IS DISTINCT FROM 'registrado'
    OR r.estado IS DISTINCT FROM 'pendiente' OR (marked_at<r.vence_anticipo) IS NOT TRUE
    OR payment.autoruta_currency IS DISTINCT FROM 'BOB'
    OR (payment.autoruta_effective_at >= r.fecha_reserva AT TIME ZONE 'America/La_Paz'
        AND payment.autoruta_effective_at <= marked_at
        AND payment.autoruta_registered_at <= marked_at) IS NOT TRUE
    OR (payment.metodo_pago='efectivo') IS DISTINCT FROM (evidence_bytes IS NULL)
    OR (evidence_bytes IS NOT NULL AND payment.autoruta_reference IS NULL)
  THEN RAISE EXCEPTION USING ERRCODE='AF409'; END IF;
  balance := public.autoruta_pagos_estado_reserva(p_reservation,r.vence_anticipo,marked_at);
  IF balance->'verified' IS DISTINCT FROM 'true'::jsonb THEN RAISE EXCEPTION USING ERRCODE='AF503'; END IF;
  IF (balance->>'paid')::numeric+payment.monto IS DISTINCT FROM r.anticipo_requerido
    OR (balance->>'timely')::numeric+payment.monto IS DISTINCT FROM r.anticipo_requerido
  THEN RAISE EXCEPTION USING ERRCODE='AF409'; END IF;

  INSERT INTO public.autoruta_payment_accreditation(payment_id,cashier,branch,request_key,
    reservation_revision,amount,currency,method,effective_at,accredited_at,
    operational_reference,evidence,evidence_digest)
  VALUES(p_payment,p_actor,p_branch,attempt_key,r.revision::text,payment.monto,'BOB',
    payment.metodo_pago,payment.autoruta_effective_at,marked_at,payment.autoruta_reference,evidence_bytes,evidence_hash)
  RETURNING * INTO accreditation;
  UPDATE public.pago SET autoruta_accreditation='acreditado',autoruta_accreditation_source=accreditation.id
    WHERE id_pago=p_payment;
  -- Esta operación valida el pago y la revisión bajo bloqueo. El callback sin
  -- id de pago permite que el cajero sea distinto del operador que lo registró.
  PERFORM public.autoruta_confirm_reservation_after_payment(p_reservation,p_actor);
  IF NOT EXISTS (SELECT 1 FROM public.reserva WHERE id_reserva=p_reservation AND estado='confirmada')
  THEN RAISE EXCEPTION USING ERRCODE='AF409'; END IF;

  accreditation_result := jsonb_build_object('payment_id',p_payment,'reservation_id',p_reservation,
    'receipt_number','AC-'||accreditation.id,'actor_id',p_actor,'branch_id',p_branch,
    'amount',accreditation.amount::text,'currency',accreditation.currency,'method',accreditation.method,
    'effective_at',accreditation.effective_at,'accredited_at',accreditation.accredited_at,
    'reservation_confirmed',true);
  event_values := jsonb_build_object('id_sucursal',p_branch,'finance_amount',payment.monto,
    'finance_currency','BOB','finance_accreditation','acreditado','finance_kind','adelanto');
  IF public.autoruta_audit_allowed_values(event_values) IS DISTINCT FROM event_values
  THEN RAISE EXCEPTION USING ERRCODE='AF503'; END IF;
  PERFORM public.autoruta_append_audit(jsonb_build_object('module','finance','action','accredit_payment',
    'result','success','actor_kind','empleado','actor_id',p_actor,'entity_kind','pago',
    'entity_id',p_payment::text,'after',event_values));
  UPDATE public.autoruta_payment_accreditation SET result=accreditation_result
    WHERE id=accreditation.id;
  RETURN accreditation_result;
EXCEPTION
  WHEN unique_violation THEN RAISE EXCEPTION USING ERRCODE='AF410';
  WHEN invalid_parameter_value THEN RAISE EXCEPTION USING ERRCODE='AF409';
  WHEN SQLSTATE 'RS409' OR SQLSTATE 'RS422' THEN RAISE EXCEPTION USING ERRCODE='AF409';
  WHEN SQLSTATE 'RS403' OR SQLSTATE 'RS404' THEN RAISE EXCEPTION USING ERRCODE='AF404';
  WHEN SQLSTATE 'RS503' THEN RAISE EXCEPTION USING ERRCODE='AF503';
END;
$$;

REVOKE ALL ON FUNCTION public.autoruta_accredit_advance(integer,integer,integer,integer,jsonb)
  FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.autoruta_accredit_advance(integer,integer,integer,integer,jsonb) TO service_role;

-- La anotación y su comprobante se conservan. El listado muestra el estado actual.
CREATE OR REPLACE FUNCTION public.autoruta_read_payments(
  p_actor integer,p_branch integer,p_reservation integer,p_offset integer,p_limit integer
) RETURNS jsonb LANGUAGE sql SECURITY DEFINER SET search_path = '' AS $$
  SELECT coalesce(jsonb_agg(entry.receipt || jsonb_build_object(
    'accreditation',coalesce(p.autoruta_accreditation,entry.receipt->>'accreditation'),
    'reservation_confirmed',coalesce((a.result->>'reservation_confirmed')::boolean,
      (entry.receipt->>'reservation_confirmed')::boolean,false)
  ) ORDER BY entry.position),'[]'::jsonb)
  FROM jsonb_array_elements(public.autoruta_read_finance(
    p_actor,p_branch,p_reservation,'payment',p_offset,p_limit
  )) WITH ORDINALITY AS entry(receipt,position)
  LEFT JOIN public.pago p ON p.id_pago=(entry.receipt->>'payment_id')::integer
    AND p.id_reserva=p_reservation AND p.autoruta_branch=p_branch
  LEFT JOIN public.autoruta_payment_accreditation a ON a.payment_id=p.id_pago;
$$;

COMMIT;
