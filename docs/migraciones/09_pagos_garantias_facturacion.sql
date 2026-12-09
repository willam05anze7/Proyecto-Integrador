-- BORRADOR. No instalar. Consultar 09_integracion.md.
BEGIN;
DO $$
BEGIN
  RAISE EXCEPTION 'AutoRuta 09 bloqueada: faltan contratos, verificación del esquema y pruebas aisladas';
END;
$$;

-- Los pagos históricos conservan sus datos y carecen del comprobante nuevo.
ALTER TABLE public.pago
  ADD COLUMN autoruta_actor integer REFERENCES public.usuario(id_usuario),
  ADD COLUMN autoruta_branch integer REFERENCES public.sucursal(id_sucursal),
  ADD COLUMN autoruta_currency text,
  ADD COLUMN autoruta_reference text,
  ADD COLUMN autoruta_effective_at timestamptz,
  ADD COLUMN autoruta_registered_at timestamptz,
  ADD COLUMN autoruta_accreditation text,
  ADD COLUMN autoruta_accreditation_source uuid,
  ADD COLUMN autoruta_charge_id uuid,
  ADD CONSTRAINT autoruta_payment_metadata_check CHECK (
    autoruta_registered_at IS NULL OR (
      autoruta_actor IS NOT NULL AND autoruta_branch IS NOT NULL
      AND (autoruta_currency ~ '^[A-Z]{3}$') IS TRUE AND autoruta_effective_at IS NOT NULL
      AND (autoruta_accreditation IN ('registrado','acreditado','no_verificable')) IS TRUE
      AND ((autoruta_accreditation = 'acreditado') = (autoruta_accreditation_source IS NOT NULL))
      AND tipo_pago IN ('adelanto','parcial','final','cargo')
      AND metodo_pago IN ('efectivo','tarjeta','transferencia','qr')
      AND monto > 0 AND monto < 1000000000000000000 AND monto = trunc(monto,10)
      AND ((tipo_pago = 'cargo') = (autoruta_charge_id IS NOT NULL))
    )
  );
CREATE INDEX autoruta_payment_branch_history
  ON public.pago (id_reserva,autoruta_branch,autoruta_registered_at DESC,id_pago DESC)
  WHERE autoruta_registered_at IS NOT NULL;
CREATE UNIQUE INDEX autoruta_payment_accreditation_source
  ON public.pago (autoruta_accreditation_source) WHERE autoruta_accreditation_source IS NOT NULL;

-- Solo se instala la capacidad de aporte. Una fase posterior define deducciones,
-- devoluciones y reversos con FK al origen y balance bajo el bloqueo de reserva.
CREATE TABLE public.autoruta_guarantee_movement (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  id_reserva integer NOT NULL REFERENCES public.reserva(id_reserva),
  id_usuario integer NOT NULL REFERENCES public.usuario(id_usuario),
  id_sucursal integer NOT NULL REFERENCES public.sucursal(id_sucursal),
  nature text NOT NULL CHECK (nature = 'aporte'),
  amount numeric NOT NULL CHECK (amount > 0 AND amount < 1000000000000000000 AND amount = trunc(amount,10)),
  currency text NOT NULL CHECK (currency ~ '^[A-Z]{3}$'),
  method text NOT NULL CHECK (method IN ('efectivo','tarjeta','transferencia','qr')),
  reference text,
  effective_at timestamptz NOT NULL,
  registered_at timestamptz NOT NULL,
  accreditation text NOT NULL CHECK (accreditation IN ('registrado','acreditado','no_verificable')),
  accreditation_source uuid UNIQUE,
  CHECK ((accreditation = 'acreditado') = (accreditation_source IS NOT NULL))
);
CREATE INDEX autoruta_guarantee_history ON public.autoruta_guarantee_movement
  (id_reserva,id_sucursal,registered_at DESC,id DESC);

CREATE TABLE public.autoruta_finance_receipt (
  id_usuario integer NOT NULL REFERENCES public.usuario(id_usuario),
  id_sucursal integer NOT NULL REFERENCES public.sucursal(id_sucursal),
  operation text NOT NULL CHECK (operation IN ('payment','guarantee','refund','guarantee_return','deduction','reversal','settlement','invoice','cash_closing')),
  key uuid NOT NULL,
  id_reserva integer REFERENCES public.reserva(id_reserva),
  scope text CHECK (length(scope) BETWEEN 1 AND 200),
  outcome_id uuid UNIQUE,
  intent text NOT NULL CHECK (intent ~ '^[0-9a-f]{64}$'),
  id_pago integer UNIQUE REFERENCES public.pago(id_pago),
  id_movimiento uuid UNIQUE REFERENCES public.autoruta_guarantee_movement(id),
  accreditation_source uuid UNIQUE,
  receipt jsonb NOT NULL CHECK (jsonb_typeof(receipt) = 'object'),
  PRIMARY KEY (id_usuario,id_sucursal,operation,key),
  CHECK ((operation = 'payment') = (id_pago IS NOT NULL)),
  CHECK ((operation = 'guarantee') = (id_movimiento IS NOT NULL)),
  CHECK (CASE WHEN operation IN ('payment','guarantee')
    THEN id_reserva IS NOT NULL AND scope IS NULL AND outcome_id IS NULL
    ELSE scope IS NOT NULL AND outcome_id IS NOT NULL AND accreditation_source IS NULL END)
);
CREATE INDEX autoruta_finance_receipt_scope ON public.autoruta_finance_receipt
  (id_reserva,id_sucursal,operation);

ALTER TABLE public.autoruta_guarantee_movement ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.autoruta_finance_receipt ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.autoruta_guarantee_movement, public.autoruta_finance_receipt
  FROM PUBLIC, anon, authenticated, service_role;
-- Conciliar grants y consumidores existentes de pago antes de instalar.
ALTER TABLE public.pago ENABLE ROW LEVEL SECURITY;
REVOKE INSERT, UPDATE, DELETE, TRUNCATE ON public.pago FROM PUBLIC, anon, authenticated, service_role;
REVOKE SELECT ON public.pago FROM PUBLIC, anon, authenticated;

CREATE FUNCTION public.autoruta_finance_actor(p_actor integer,p_branch integer,p_roles integer[])
RETURNS void LANGUAGE plpgsql SET search_path = '' AS $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM public.usuario u JOIN auth.users a ON a.id=u.auth_user_id
    JOIN public.rol r ON r.id_rol=u.id_rol
    WHERE u.id_usuario=p_actor AND u.id_sucursal=p_branch AND u.id_rol=ANY(p_roles)
      AND lower(btrim(r.nombre))=CASE u.id_rol WHEN 1 THEN 'cajero' WHEN 2 THEN 'administrador'
        WHEN 3 THEN 'vendedor' WHEN 5 THEN 'entrega y recepción' END
      AND lower(btrim(u.estado))='activo' AND a.email_confirmed_at IS NOT NULL
      AND (a.banned_until IS NULL OR a.banned_until<=clock_timestamp())
      AND (u.bloqueado_hasta IS NULL OR u.bloqueado_hasta<=clock_timestamp())
      AND NOT public.autoruta_access_blocked(a.id)
      AND NOT EXISTS (SELECT 1 FROM public.cliente c WHERE c.auth_user_id=a.id)
  ) THEN RAISE EXCEPTION USING ERRCODE='AF404'; END IF;
END;
$$;

CREATE FUNCTION public.autoruta_finance_context(
  p_action text,p_actor integer,p_branch integer,p_reservation integer,p_request jsonb
) RETURNS jsonb LANGUAGE plpgsql SET search_path = '' AS $$
DECLARE context jsonb;
BEGIN
  IF to_regprocedure('public.autoruta_finance_authoritative(text,integer,integer,integer,jsonb)') IS NULL
  THEN RAISE EXCEPTION USING ERRCODE='AF503'; END IF;
  EXECUTE 'SELECT public.autoruta_finance_authoritative($1,$2,$3,$4,$5)'
    INTO context USING p_action,p_actor,p_branch,p_reservation,p_request;
  IF jsonb_typeof(context) IS DISTINCT FROM 'object' THEN RAISE EXCEPTION USING ERRCODE='AF503'; END IF;
  IF context->'authorized' IS DISTINCT FROM 'true'::jsonb THEN RAISE EXCEPTION USING ERRCODE='AF404'; END IF;
  IF context->'verified' IS DISTINCT FROM 'true'::jsonb THEN RAISE EXCEPTION USING ERRCODE='AF503'; END IF;
  RETURN context;
END;
$$;

-- La proyección usa solo movimientos nuevos acreditados. La fuente externa
-- certifica historia completa para este expediente. Una fase posterior integra
-- reversos trazables antes de habilitar cualquier escritor de reversión.
CREATE FUNCTION public.autoruta_finance_projection(p_reservation integer,p_context jsonb)
RETURNS jsonb LANGUAGE plpgsql SET search_path = '' AS $$
DECLARE
  result jsonb;
  currency_code text := p_context->>'currency';
  advance numeric := (p_context->>'confirmed_price')::numeric * 0.30;
  deposit numeric := (p_context->>'deposit_required')::numeric;
  scale_limit integer := (p_context->>'currency_scale')::integer;
BEGIN
  IF p_context->'history_complete' IS DISTINCT FROM 'true'::jsonb OR currency_code IS NULL
    OR currency_code !~ '^[A-Z]{3}$' OR advance IS NULL OR deposit IS NULL
    OR NOT (advance >= 0 AND advance < 1000000000000000000 AND deposit >= 0 AND deposit < 1000000000000000000)
    OR EXISTS (SELECT 1 FROM public.pago p WHERE p.id_reserva=p_reservation
      AND (p.autoruta_registered_at IS NULL OR p.autoruta_currency IS DISTINCT FROM currency_code))
    OR EXISTS (SELECT 1 FROM public.autoruta_guarantee_movement g WHERE g.id_reserva=p_reservation
      AND g.currency IS DISTINCT FROM currency_code)
    OR EXISTS (SELECT 1 FROM public.autoruta_finance_adjustment x WHERE x.id_reserva=p_reservation)
  THEN RAISE EXCEPTION USING ERRCODE='AF503'; END IF;
  SELECT jsonb_build_object(
    'currency',currency_code,'revision',p_context->>'revision','advance_required',advance::text,'deposit_required',deposit::text,
    'advance_amount',a.total::text,'advance_accredited',CASE
      WHEN scale_limit IS NULL OR scale_limit NOT BETWEEN 0 AND 10 OR advance<>trunc(advance,scale_limit) THEN NULL
      WHEN a.total>=advance AND jsonb_array_length(a.refs)>0 THEN true
      WHEN a.pending THEN NULL ELSE false END,'advance_references',a.refs,
    'deposit_amount',g.total::text,'deposit_accredited',CASE
      WHEN g.total>=deposit AND jsonb_array_length(g.refs)>0 THEN true
      WHEN g.pending THEN NULL ELSE false END,'deposit_references',g.refs
  ) INTO result FROM (
    SELECT coalesce(sum(p.monto) FILTER (WHERE p.autoruta_accreditation='acreditado'),0) AS total,
      coalesce(jsonb_agg('P-' || p.id_pago ORDER BY p.id_pago)
        FILTER (WHERE p.autoruta_accreditation='acreditado'),'[]'::jsonb) AS refs,
      bool_or(p.autoruta_accreditation<>'acreditado') AS pending
    FROM public.pago p WHERE p.id_reserva=p_reservation AND p.tipo_pago='adelanto'
  ) a CROSS JOIN (
    SELECT coalesce(sum(m.amount) FILTER (WHERE m.accreditation='acreditado'),0) AS total,
      coalesce(jsonb_agg('G-' || m.id ORDER BY m.id)
        FILTER (WHERE m.accreditation='acreditado'),'[]'::jsonb) AS refs,
      bool_or(m.accreditation<>'acreditado') AS pending
    FROM public.autoruta_guarantee_movement m WHERE m.id_reserva=p_reservation
      AND m.nature='aporte'
  ) g;
  RETURN result;
END;
$$;

CREATE FUNCTION public.autoruta_record_finance(
  p_actor integer,p_branch integer,p_reservation integer,p_operation text,p_request jsonb
) RETURNS jsonb LANGUAGE plpgsql SET search_path = '' AS $$
DECLARE
  r public.reserva;
  expected_vehicle integer;
  decision jsonb;
  balances jsonb;
  previous public.autoruta_finance_receipt;
  key_value uuid := (p_request->>'idempotency_key')::uuid;
  amount numeric := (p_request->>'amount')::numeric;
  currency text := p_request->>'currency';
  method text := p_request->>'method';
  reference text := p_request->>'reference';
  kind text := p_request->>'kind';
  concept text;
  charge uuid := (p_request->>'charge_id')::uuid;
  effective_at timestamptz := (p_request->>'effective_at')::timestamptz;
  fingerprint text;
  recorded_at timestamptz;
  due_at timestamptz;
  scale_limit integer;
  accrued numeric;
  required numeric;
  accreditation text;
  source uuid;
  payment_id integer;
  movement_id uuid;
  confirmed boolean := false;
  result jsonb;
  snapshot jsonb;
BEGIN
  PERFORM public.autoruta_finance_actor(p_actor,p_branch,
    CASE WHEN p_operation='payment' THEN ARRAY[1,3,5] ELSE ARRAY[1,3] END);
  IF jsonb_typeof(p_request) IS DISTINCT FROM 'object' OR key_value IS NULL
    OR (p_request - ARRAY['amount','currency','method','reference','effective_at',
      'expected_revision','idempotency_key','kind','charge_id']) <> '{}'::jsonb
    OR NOT coalesce(amount > 0 AND amount < 1000000000000000000 AND amount=trunc(amount,10),false)
    OR (currency ~ '^[A-Z]{3}$') IS NOT TRUE OR effective_at IS NULL OR NOT isfinite(effective_at)
    OR (method IN ('efectivo','tarjeta','transferencia','qr')) IS NOT TRUE
    OR (reference IS NOT NULL AND (reference !~ '^OP-[A-Za-z0-9][A-Za-z0-9._-]{0,60}$'
      OR length(regexp_replace(reference,'[^0-9]','','g'))>=13))
    OR (p_operation='payment' AND ((kind IN ('adelanto','parcial','final','cargo')) IS NOT TRUE
      OR (kind='cargo') IS DISTINCT FROM (charge IS NOT NULL)))
    OR (p_operation='guarantee' AND (kind IS NOT NULL OR charge IS NOT NULL))
  THEN RAISE EXCEPTION USING ERRCODE='AF409'; END IF;
  fingerprint := encode(sha256(convert_to(jsonb_build_object(
    'reservation',p_reservation,'operation',p_operation,'amount',trim_scale(amount),'currency',currency,
    'method',method,'reference',reference,'effective_at',effective_at AT TIME ZONE 'UTC',
    'revision',p_request->>'expected_revision','kind',kind,'charge_id',charge
  )::text,'UTF8')),'hex');

  SELECT id_vehiculo INTO expected_vehicle FROM public.reserva WHERE id_reserva=p_reservation;
  PERFORM 1 FROM public.vehiculo WHERE id_vehiculo=expected_vehicle FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION USING ERRCODE='AF404'; END IF;
  SELECT * INTO r FROM public.reserva WHERE id_reserva=p_reservation FOR UPDATE;
  IF NOT FOUND OR r.id_vehiculo IS DISTINCT FROM expected_vehicle THEN RAISE EXCEPTION USING ERRCODE='AF412'; END IF;
  PERFORM 1 FROM public.alquiler WHERE id_reserva=p_reservation ORDER BY id_alquiler FOR UPDATE;
  PERFORM pg_advisory_xact_lock(hashtextextended(concat_ws(':','autoruta09',p_actor,p_branch,p_operation,key_value),0));
  PERFORM public.autoruta_finance_actor(p_actor,p_branch,
    CASE WHEN p_operation='payment' THEN ARRAY[1,3,5] ELSE ARRAY[1,3] END);
  SELECT * INTO previous FROM public.autoruta_finance_receipt
    WHERE id_usuario=p_actor AND id_sucursal=p_branch AND operation=p_operation AND key=key_value;
  IF FOUND THEN
    PERFORM public.autoruta_finance_context('scope',p_actor,p_branch,p_reservation,'{}');
    IF previous.id_reserva IS DISTINCT FROM p_reservation OR previous.intent IS DISTINCT FROM fingerprint
    THEN RAISE EXCEPTION USING ERRCODE='AF410'; END IF;
    RETURN previous.receipt;
  END IF;

  recorded_at := clock_timestamp();
  decision := public.autoruta_finance_context('record_' || p_operation,p_actor,p_branch,p_reservation,p_request);
  IF (decision->>'revision') IS DISTINCT FROM (p_request->>'expected_revision')
    OR decision->>'state' IS DISTINCT FROM r.estado THEN RAISE EXCEPTION USING ERRCODE='AF412'; END IF;
  IF decision->'record_allowed' IS DISTINCT FROM 'true'::jsonb OR r.estado='cancelada'
    OR effective_at>recorded_at THEN RAISE EXCEPTION USING ERRCODE='AF409'; END IF;
  IF currency IS DISTINCT FROM decision->>'currency' THEN RAISE EXCEPTION USING ERRCODE='AF422'; END IF;
  scale_limit := (decision->>'currency_scale')::integer;
  IF scale_limit IS NULL OR scale_limit NOT BETWEEN 0 AND 10 OR amount<>trunc(amount,scale_limit)
  THEN RAISE EXCEPTION USING ERRCODE='AF503'; END IF;
  balances := public.autoruta_finance_projection(p_reservation,decision);
  accreditation := CASE decision->'accredited'
    WHEN 'true'::jsonb THEN 'acreditado' WHEN 'false'::jsonb THEN 'registrado' ELSE 'no_verificable' END;
  IF accreditation='acreditado' THEN
    source := (decision->>'accreditation_source')::uuid;
    IF source IS NULL THEN RAISE EXCEPTION USING ERRCODE='AF503'; END IF;
  END IF;
  concept := kind;

  IF kind='adelanto' THEN
    due_at := (decision->>'advance_deadline')::timestamptz;
    required := (balances->>'advance_required')::numeric;
    accrued := (balances->>'advance_amount')::numeric;
    IF due_at IS NULL OR NOT isfinite(due_at)
      OR due_at IS DISTINCT FROM (r.fecha_reserva AT TIME ZONE 'America/La_Paz') + interval '24 hours'
      OR required<=0 OR required<>trunc(required,scale_limit)
    THEN RAISE EXCEPTION USING ERRCODE='AF503'; END IF;
    IF decision->'advance_open' IS DISTINCT FROM 'true'::jsonb
      OR recorded_at>=due_at OR effective_at>=due_at OR r.estado='confirmada'
    THEN RAISE EXCEPTION USING ERRCODE='AF409'; END IF;
    IF ((accrued>0 OR amount<required) AND decision->'allow_partial_advance' IS DISTINCT FROM 'true'::jsonb)
      OR (accrued+amount>required AND decision->'allow_excess_advance' IS DISTINCT FROM 'true'::jsonb)
    THEN RAISE EXCEPTION USING ERRCODE='AF503'; END IF;
    confirmed := accreditation='acreditado' AND accrued+amount>=required;
    IF confirmed AND (
      decision->'available_to_confirm' IS DISTINCT FROM 'true'::jsonb
      OR to_regprocedure('public.autoruta_confirm_paid_reservation(integer,integer,integer,text,integer)') IS NULL
    ) THEN RAISE EXCEPTION USING ERRCODE='AF503'; END IF;
  ELSIF kind='cargo' THEN
    concept := decision->>'charge_concept';
    IF decision->>'authorized_charge_id' IS DISTINCT FROM charge::text
      OR (concept IN ('combustible','llenado','kilometraje','retraso','limpieza','danos','accesorios')) IS NOT TRUE
      OR (decision->>'charge_remaining')::numeric IS NULL
      OR NOT ((decision->>'charge_remaining')::numeric > 0 AND
        (decision->>'charge_remaining')::numeric < 1000000000000000000)
      OR amount>(decision->>'charge_remaining')::numeric
    THEN RAISE EXCEPTION USING ERRCODE='AF503'; END IF;
  ELSIF p_operation='payment' THEN
    required := (decision->>'rental_balance')::numeric;
    IF required IS NULL OR NOT (required > 0 AND required < 1000000000000000000)
    THEN RAISE EXCEPTION USING ERRCODE='AF503'; END IF;
    IF amount>required OR (kind='final' AND amount<>required)
    THEN RAISE EXCEPTION USING ERRCODE='AF409'; END IF;
  ELSE
    required := (balances->>'deposit_required')::numeric;
    accrued := (balances->>'deposit_amount')::numeric;
    IF accrued+amount>required THEN RAISE EXCEPTION USING ERRCODE='AF409'; END IF;
  END IF;

  result := jsonb_build_object('reservation_id',p_reservation,'actor_id',p_actor,'branch_id',p_branch,
    'amount',amount::text,'currency',currency,'method',method,'effective_at',effective_at,
    'registered_at',recorded_at,'accreditation',accreditation);
  IF p_operation='payment' THEN
    INSERT INTO public.pago(id_reserva,concepto,monto,metodo_pago,fecha_pago,tipo_pago,
      autoruta_actor,autoruta_branch,autoruta_currency,autoruta_reference,autoruta_effective_at,
      autoruta_registered_at,autoruta_accreditation,autoruta_accreditation_source,autoruta_charge_id)
    VALUES(p_reservation,concept,amount,method,effective_at AT TIME ZONE 'America/La_Paz',kind,
      p_actor,p_branch,currency,reference,effective_at,recorded_at,accreditation,source,charge)
    RETURNING id_pago INTO payment_id;
    IF confirmed THEN
      IF clock_timestamp()>=due_at THEN RAISE EXCEPTION USING ERRCODE='AF409'; END IF;
      EXECUTE 'SELECT public.autoruta_confirm_paid_reservation($1,$2,$3,$4,$5)'
        USING p_actor,p_branch,p_reservation,p_request->>'expected_revision',payment_id;
      IF NOT EXISTS (SELECT 1 FROM public.reserva WHERE id_reserva=p_reservation AND estado='confirmada')
      THEN RAISE EXCEPTION USING ERRCODE='AF409'; END IF;
    END IF;
    result := result || jsonb_build_object('payment_id',payment_id,'receipt_number','P-' || payment_id,
      'kind',kind,'concept',concept,'reservation_confirmed',confirmed);
  ELSE
    INSERT INTO public.autoruta_guarantee_movement(id_reserva,id_usuario,id_sucursal,nature,
      amount,currency,method,reference,effective_at,registered_at,accreditation,accreditation_source)
    VALUES(p_reservation,p_actor,p_branch,'aporte',amount,currency,method,reference,effective_at,recorded_at,accreditation,source)
    RETURNING id INTO movement_id;
    result := result || jsonb_build_object('movement_id',movement_id,'receipt_number','G-' || movement_id,'nature','aporte');
  END IF;

  INSERT INTO public.autoruta_finance_receipt(id_usuario,id_sucursal,operation,key,id_reserva,intent,
    id_pago,id_movimiento,accreditation_source,receipt)
  VALUES(p_actor,p_branch,p_operation,key_value,p_reservation,fingerprint,payment_id,movement_id,source,result);
  snapshot := jsonb_build_object('id_sucursal',p_branch,'finance_amount',amount,'finance_currency',currency,
    'finance_accreditation',accreditation,'finance_kind',coalesce(kind,'aporte'));
  IF public.autoruta_audit_allowed_values(snapshot) IS DISTINCT FROM snapshot
  THEN RAISE EXCEPTION USING ERRCODE='AF503'; END IF;
  PERFORM public.autoruta_append_audit(jsonb_build_object('module','finance',
    'action',CASE WHEN kind='adelanto' THEN 'record_advance' ELSE 'record_' || p_operation END,
    'result','success','actor_kind','empleado','actor_id',p_actor,
    'entity_kind',CASE WHEN payment_id IS NULL THEN 'movimiento_garantia' ELSE 'pago' END,
    'entity_id',coalesce(payment_id::text,movement_id::text),'after',snapshot));
  PERFORM public.autoruta_append_audit(jsonb_build_object('module','finance','action','issue_receipt',
    'result','success','actor_kind','empleado','actor_id',p_actor,'entity_kind','comprobante_financiero',
    'entity_id',result->>'receipt_number','after',snapshot));
  RETURN result;
EXCEPTION WHEN unique_violation THEN
  RAISE EXCEPTION USING ERRCODE='AF409';
END;
$$;

CREATE FUNCTION public.autoruta_record_payment(p_actor integer,p_branch integer,p_reservation integer,p_request jsonb)
RETURNS jsonb LANGUAGE sql SECURITY DEFINER SET search_path = '' AS $$
  SELECT public.autoruta_record_finance(p_actor,p_branch,p_reservation,'payment',p_request);
$$;

CREATE FUNCTION public.autoruta_record_guarantee(p_actor integer,p_branch integer,p_reservation integer,p_request jsonb)
RETURNS jsonb LANGUAGE sql SECURITY DEFINER SET search_path = '' AS $$
  SELECT public.autoruta_record_finance(p_actor,p_branch,p_reservation,'guarantee',p_request);
$$;

CREATE FUNCTION public.autoruta_read_finance(
  p_actor integer,p_branch integer,p_reservation integer,p_operation text,p_offset integer,p_limit integer
) RETURNS jsonb LANGUAGE plpgsql SET search_path = '' AS $$
BEGIN
  PERFORM public.autoruta_finance_actor(p_actor,p_branch,ARRAY[1,2]);
  PERFORM public.autoruta_finance_context('scope',p_actor,p_branch,p_reservation,'{}');
  IF p_offset IS NULL OR p_offset<0 OR p_limit IS NULL OR p_limit NOT BETWEEN 1 AND 100
  THEN RAISE EXCEPTION USING ERRCODE='AF409'; END IF;
  RETURN (SELECT coalesce(jsonb_agg(entries.receipt ORDER BY entries.recorded DESC,entries.number DESC),'[]'::jsonb)
    FROM (SELECT f.receipt,(f.receipt->>'registered_at')::timestamptz AS recorded,f.receipt->>'receipt_number' AS number
      FROM public.autoruta_finance_receipt f
      WHERE f.id_reserva=p_reservation AND f.id_sucursal=p_branch AND f.operation=p_operation
      ORDER BY recorded DESC,number DESC OFFSET p_offset LIMIT p_limit) entries);
END;
$$;

CREATE FUNCTION public.autoruta_read_payments(p_actor integer,p_branch integer,p_reservation integer,p_offset integer,p_limit integer)
RETURNS jsonb LANGUAGE sql SECURITY DEFINER SET search_path = '' AS $$
  SELECT public.autoruta_read_finance(p_actor,p_branch,p_reservation,'payment',p_offset,p_limit);
$$;

CREATE FUNCTION public.autoruta_read_guarantee(p_actor integer,p_branch integer,p_reservation integer,p_offset integer,p_limit integer)
RETURNS jsonb LANGUAGE sql SECURITY DEFINER SET search_path = '' AS $$
  SELECT public.autoruta_read_finance(p_actor,p_branch,p_reservation,'guarantee',p_offset,p_limit);
$$;

CREATE FUNCTION public.autoruta_payment_receipt(p_actor integer,p_branch integer,p_payment integer)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE item public.autoruta_finance_receipt;
BEGIN
  PERFORM public.autoruta_finance_actor(p_actor,p_branch,ARRAY[1,2]);
  SELECT * INTO item FROM public.autoruta_finance_receipt WHERE id_pago=p_payment AND id_sucursal=p_branch;
  IF NOT FOUND THEN RAISE EXCEPTION USING ERRCODE='AF404'; END IF;
  PERFORM public.autoruta_finance_context('scope',p_actor,p_branch,item.id_reserva,'{}');
  RETURN item.receipt;
END;
$$;

CREATE FUNCTION public.autoruta_guarantee_balance(p_actor integer,p_branch integer,p_reservation integer)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE projection jsonb;
BEGIN
  PERFORM public.autoruta_finance_actor(p_actor,p_branch,ARRAY[1,2]);
  projection := public.autoruta_finance_projection(p_reservation,
    public.autoruta_finance_context('guarantee_balance',p_actor,p_branch,p_reservation,'{}'));
  RETURN jsonb_build_object('reservation_id',p_reservation,'currency',projection->'currency',
    'required',projection->'deposit_required','in_custody',projection->'deposit_amount',
    'outstanding',greatest(0,(projection->>'deposit_required')::numeric-(projection->>'deposit_amount')::numeric)::text);
END;
$$;

CREATE FUNCTION public.autoruta_finance_verification(
  p_actor integer,p_branch integer,p_reservation integer,p_revision text
) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE context jsonb;
BEGIN
  PERFORM public.autoruta_finance_actor(p_actor,p_branch,ARRAY[2,5]);
  context := public.autoruta_finance_context('verification',p_actor,p_branch,p_reservation,'{}');
  IF context->>'revision' IS DISTINCT FROM p_revision THEN RAISE EXCEPTION USING ERRCODE='AF412'; END IF;
  RETURN public.autoruta_finance_projection(p_reservation,context);
END;
$$;

-- Preservar las expresiones instaladas, incluso si 05–08 ya agregaron entidades.
DO $$
DECLARE
  kinds text;
  identifiers text;
BEGIN
  SELECT pg_get_expr(conbin,conrelid) INTO STRICT kinds FROM pg_constraint
  WHERE conrelid='public.autoruta_audit_event'::regclass AND conname='autoruta_audit_event_entity_kind_check';
  SELECT pg_get_expr(conbin,conrelid) INTO STRICT identifiers FROM pg_constraint
  WHERE conrelid='public.autoruta_audit_event'::regclass AND conname='autoruta_audit_event_entity_id_check';
  ALTER TABLE public.autoruta_audit_event DROP CONSTRAINT autoruta_audit_event_entity_kind_check,
    DROP CONSTRAINT autoruta_audit_event_entity_id_check;
  EXECUTE format('ALTER TABLE public.autoruta_audit_event ADD CONSTRAINT autoruta_audit_event_entity_kind_check
    CHECK ((%s) OR entity_kind IN (''pago'',''movimiento_garantia'',''comprobante_financiero'',''reembolso'',''deduccion'',''devolucion_garantia'',''reversion'',''liquidacion'',''factura'',''credito'',''cuenta_por_cobrar'',''cierre_caja'',''autorizacion_financiera''))',kinds);
  EXECUTE format('ALTER TABLE public.autoruta_audit_event ADD CONSTRAINT autoruta_audit_event_entity_id_check
    CHECK (CASE WHEN entity_kind IN (''pago'',''factura'') THEN entity_id ~ ''^[1-9][0-9]{0,9}$''
      WHEN entity_kind IN (''movimiento_garantia'',''reembolso'',''deduccion'',''devolucion_garantia'',''reversion'',''liquidacion'',''credito'',''cuenta_por_cobrar'',''cierre_caja'',''autorizacion_financiera'') THEN entity_id ~ ''^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$''
      WHEN entity_kind=''comprobante_financiero'' THEN entity_id ~
        ''^(P-[1-9][0-9]{0,9}|G-[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12})$''
      ELSE (%s) END)',identifiers);
END;
$$;

ALTER FUNCTION public.autoruta_audit_allowed_values(jsonb) RENAME TO autoruta_audit_values_before_finance;
CREATE FUNCTION public.autoruta_audit_allowed_values(p_data jsonb)
RETURNS jsonb LANGUAGE sql IMMUTABLE SET search_path = '' AS $$
  SELECT nullif(coalesce(public.autoruta_audit_values_before_finance(p_data),'{}'::jsonb) ||
    jsonb_strip_nulls(jsonb_build_object(
      'finance_amount', CASE WHEN jsonb_typeof(p_data->'finance_amount')='number' THEN
        CASE WHEN (p_data->>'finance_amount')::numeric BETWEEN 0 AND 1000000000000000000 THEN p_data->'finance_amount' END END,
      'finance_currency', CASE WHEN p_data->>'finance_currency' ~ '^[A-Z]{3}$' THEN p_data->'finance_currency' END,
      'finance_authorizer_id', CASE WHEN p_data->>'finance_authorizer_id' ~ '^[1-9][0-9]{0,9}$' THEN
        CASE WHEN (p_data->>'finance_authorizer_id')::bigint <= 2147483647
          THEN (p_data->>'finance_authorizer_id')::integer END END,
      'finance_accreditation', CASE WHEN p_data->>'finance_accreditation' IN ('registrado','acreditado','no_verificable')
        THEN p_data->'finance_accreditation' END,
      'finance_kind', CASE WHEN p_data->>'finance_kind' IN ('adelanto','parcial','final','cargo','aporte','reembolso','deduccion','devolucion_garantia','reversion','liquidacion','factura','credito','cuenta_por_cobrar','cierre_caja','autorizacion_financiera')
        THEN p_data->'finance_kind' END
    )), '{}'::jsonb);
$$;
REVOKE ALL ON FUNCTION public.autoruta_audit_allowed_values(jsonb), public.autoruta_audit_values_before_finance(jsonb)
  FROM PUBLIC, anon, authenticated, service_role;
-- Recompilar la definición efectiva para preservar la interfaz y sus ACL.
DO $$
BEGIN
  EXECUTE pg_get_functiondef('public.autoruta_append_audit(jsonb,uuid)'::regprocedure);
END;
$$;

REVOKE ALL ON FUNCTION public.autoruta_finance_actor(integer,integer,integer[]),
  public.autoruta_finance_context(text,integer,integer,integer,jsonb),
  public.autoruta_finance_projection(integer,jsonb),
  public.autoruta_record_finance(integer,integer,integer,text,jsonb),
  public.autoruta_read_finance(integer,integer,integer,text,integer,integer)
  FROM PUBLIC, anon, authenticated, service_role;

REVOKE ALL ON FUNCTION
  public.autoruta_record_payment(integer,integer,integer,jsonb),
  public.autoruta_record_guarantee(integer,integer,integer,jsonb),
  public.autoruta_read_payments(integer,integer,integer,integer,integer),
  public.autoruta_read_guarantee(integer,integer,integer,integer,integer),
  public.autoruta_payment_receipt(integer,integer,integer),
  public.autoruta_guarantee_balance(integer,integer,integer),
  public.autoruta_finance_verification(integer,integer,integer,text)
  FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION
  public.autoruta_record_payment(integer,integer,integer,jsonb),
  public.autoruta_record_guarantee(integer,integer,integer,jsonb),
  public.autoruta_read_payments(integer,integer,integer,integer,integer),
  public.autoruta_read_guarantee(integer,integer,integer,integer,integer),
  public.autoruta_payment_receipt(integer,integer,integer),
  public.autoruta_guarantee_balance(integer,integer,integer),
  public.autoruta_finance_verification(integer,integer,integer,text)
  TO service_role;

-- Núcleo de liquidación y facturación. El enlace a cargos se instala después de 08.
CREATE DOMAIN public.autoruta_operation_amount AS numeric
  CHECK (VALUE > 0 AND VALUE < 1000000000000000000 AND VALUE = trunc(VALUE, 10));

CREATE TABLE public.autoruta_finance_authorization (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  purpose text NOT NULL CHECK (purpose IN ('refund_exception','deduction','reversal')),
  id_reserva integer NOT NULL REFERENCES public.reserva(id_reserva),
  id_sucursal integer NOT NULL REFERENCES public.sucursal(id_sucursal),
  authorizer integer NOT NULL REFERENCES public.usuario(id_usuario),
  source_id uuid NOT NULL,
  source_revision text NOT NULL,
  policy_revision text NOT NULL,
  reason_code text NOT NULL,
  amount public.autoruta_operation_amount NOT NULL,
  currency text NOT NULL CHECK (currency ~ '^[A-Z]{3}$'),
  approved_at timestamptz NOT NULL,
  expires_at timestamptz CHECK (expires_at > approved_at),
  UNIQUE (id, id_reserva)
);

-- Los aportes originales conservan su tabla y su método. Cada ajuste apunta a su origen.
CREATE TABLE public.autoruta_finance_adjustment (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  operation text NOT NULL CHECK (operation IN ('refund','guarantee_return','deduction','reversal')),
  id_reserva integer NOT NULL REFERENCES public.reserva(id_reserva),
  id_sucursal integer NOT NULL REFERENCES public.sucursal(id_sucursal),
  actor integer NOT NULL REFERENCES public.usuario(id_usuario),
  original_payment integer REFERENCES public.pago(id_pago),
  original_contribution uuid REFERENCES public.autoruta_guarantee_movement(id),
  original_adjustment uuid REFERENCES public.autoruta_finance_adjustment(id),
  charge_id uuid, -- FK y revisión de cargo en el enlace posterior a 08.
  source_revision text NOT NULL,
  authorization_id uuid UNIQUE,
  evidence_id uuid UNIQUE,
  policy_revision text NOT NULL,
  reason_code text NOT NULL,
  amount public.autoruta_operation_amount NOT NULL,
  currency text NOT NULL CHECK (currency ~ '^[A-Z]{3}$'),
  method text NOT NULL CHECK (method IN ('efectivo','tarjeta','transferencia','qr')),
  effective_at timestamptz NOT NULL,
  registered_at timestamptz NOT NULL DEFAULT statement_timestamp(),
  FOREIGN KEY (authorization_id, id_reserva)
    REFERENCES public.autoruta_finance_authorization(id, id_reserva),
  CHECK (num_nonnulls(original_payment, original_contribution, original_adjustment) = 1),
  CHECK (operation <> 'refund' OR (original_payment IS NOT NULL AND evidence_id IS NOT NULL)),
  CHECK (operation <> 'guarantee_return' OR (original_contribution IS NOT NULL AND evidence_id IS NOT NULL)),
  CHECK (operation <> 'deduction' OR (original_contribution IS NOT NULL AND charge_id IS NOT NULL)),
  CHECK (operation NOT IN ('deduction','reversal') OR authorization_id IS NOT NULL),
  CHECK (operation = 'deduction' OR charge_id IS NULL),
  CHECK (original_adjustment IS DISTINCT FROM id)
);
CREATE INDEX autoruta_adjustment_payment ON public.autoruta_finance_adjustment(original_payment);
CREATE INDEX autoruta_adjustment_contribution ON public.autoruta_finance_adjustment(original_contribution);
CREATE INDEX autoruta_adjustment_origin ON public.autoruta_finance_adjustment(original_adjustment);
CREATE INDEX autoruta_adjustment_charge ON public.autoruta_finance_adjustment(charge_id);
CREATE INDEX autoruta_adjustment_scope ON public.autoruta_finance_adjustment(id_sucursal,id_reserva,registered_at,id);

CREATE TABLE public.autoruta_settlement (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  id_alquiler integer NOT NULL REFERENCES public.alquiler(id_alquiler),
  id_sucursal integer NOT NULL REFERENCES public.sucursal(id_sucursal),
  actor integer NOT NULL REFERENCES public.usuario(id_usuario),
  revision text NOT NULL,
  registered_at timestamptz NOT NULL DEFAULT statement_timestamp(),
  projection jsonb NOT NULL CHECK (jsonb_typeof(projection) = 'object'),
  UNIQUE (id_alquiler, revision)
);

-- Los borradores internos tienen identidad independiente de factura.numero_factura.
CREATE TABLE public.autoruta_invoice_document (
  id integer GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  fiscal_invoice integer UNIQUE REFERENCES public.factura(id_factura),
  request_id uuid NOT NULL UNIQUE,
  id_cliente integer NOT NULL REFERENCES public.cliente(id_cliente),
  id_sucursal integer NOT NULL REFERENCES public.sucursal(id_sucursal),
  actor integer NOT NULL REFERENCES public.usuario(id_usuario),
  kind text NOT NULL CHECK (kind IN ('individual','empresarial')),
  period_start date,
  period_end date,
  currency text NOT NULL CHECK (currency ~ '^[A-Z]{3}$'),
  registered_at timestamptz NOT NULL DEFAULT statement_timestamp(),
  CHECK ((kind = 'empresarial') = (period_start IS NOT NULL AND period_end IS NOT NULL)),
  CHECK ((period_start IS NULL) = (period_end IS NULL)),
  CHECK (period_end >= period_start)
);
CREATE INDEX autoruta_invoice_scope ON public.autoruta_invoice_document(id_sucursal,registered_at,id);
CREATE TABLE public.autoruta_invoice_line (
  source_id uuid PRIMARY KEY,
  document_id integer NOT NULL REFERENCES public.autoruta_invoice_document(id),
  id_reserva integer NOT NULL REFERENCES public.reserva(id_reserva),
  id_vehiculo integer NOT NULL REFERENCES public.vehiculo(id_vehiculo),
  starts_on date NOT NULL,
  ends_on date NOT NULL CHECK (ends_on >= starts_on),
  concept text NOT NULL,
  subtotal public.autoruta_operation_amount NOT NULL,
  discount numeric NOT NULL CHECK (discount >= 0 AND discount <= subtotal AND discount = trunc(discount,10))
);
CREATE INDEX autoruta_invoice_lines_document ON public.autoruta_invoice_line(document_id);

-- El crédito autorizado pertenece a Clientes. La obligación registra el vencimiento
-- pactado y su origen único, incluso si la factura se consolida después.
CREATE TABLE public.autoruta_receivable (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  source_id uuid NOT NULL UNIQUE,
  credit_authorization uuid NOT NULL,
  credit_revision text NOT NULL,
  id_reserva integer NOT NULL REFERENCES public.reserva(id_reserva),
  id_sucursal integer NOT NULL REFERENCES public.sucursal(id_sucursal),
  currency text NOT NULL CHECK (currency ~ '^[A-Z]{3}$'),
  amount public.autoruta_operation_amount NOT NULL,
  originated_on date NOT NULL,
  due_on date NOT NULL CHECK (due_on >= originated_on)
);
CREATE INDEX autoruta_receivable_scope ON public.autoruta_receivable(id_sucursal,due_on,id);

CREATE TABLE public.autoruta_receivable_payment (
  obligation_id uuid REFERENCES public.autoruta_receivable(id),
  payment_id integer REFERENCES public.pago(id_pago),
  amount public.autoruta_operation_amount NOT NULL,
  PRIMARY KEY (obligation_id, payment_id)
);

CREATE TABLE public.autoruta_cash_closing (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  employee integer NOT NULL REFERENCES public.usuario(id_usuario),
  responsible integer NOT NULL REFERENCES public.usuario(id_usuario),
  id_sucursal integer NOT NULL REFERENCES public.sucursal(id_sucursal),
  business_day date NOT NULL,
  starts_at timestamptz NOT NULL,
  ends_at timestamptz NOT NULL CHECK (ends_at > starts_at),
  currency text NOT NULL CHECK (currency ~ '^[A-Z]{3}$'),
  reconciliation_id uuid NOT NULL UNIQUE,
  opening_cash numeric CHECK (opening_cash >= 0 AND opening_cash < 1000000000000000000 AND opening_cash = trunc(opening_cash,10)),
  counted_cash numeric CHECK (counted_cash >= 0 AND counted_cash < 1000000000000000000 AND counted_cash = trunc(counted_cash,10)),
  observations_code text,
  registered_at timestamptz NOT NULL DEFAULT statement_timestamp(),
  UNIQUE (employee,id_sucursal,business_day,currency),
  CHECK ((opening_cash IS NULL) = (counted_cash IS NULL))
);
CREATE TABLE public.autoruta_cash_closing_method (
  closing_id uuid REFERENCES public.autoruta_cash_closing(id),
  method text CHECK (method IN ('efectivo','tarjeta','transferencia','qr')),
  expected_flow numeric NOT NULL CHECK (
    abs(expected_flow) < 1000000000000000000 AND expected_flow = trunc(expected_flow,10)
  ),
  reconciliation_reference uuid,
  PRIMARY KEY (closing_id, method),
  CHECK ((method = 'efectivo') = (reconciliation_reference IS NULL))
);
CREATE TABLE public.autoruta_cash_closing_line (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  closing_id uuid NOT NULL REFERENCES public.autoruta_cash_closing(id),
  payment_id integer UNIQUE REFERENCES public.pago(id_pago),
  contribution_id uuid UNIQUE REFERENCES public.autoruta_guarantee_movement(id),
  adjustment_id uuid UNIQUE REFERENCES public.autoruta_finance_adjustment(id),
  CHECK (num_nonnulls(payment_id,contribution_id,adjustment_id) = 1)
);
CREATE INDEX autoruta_cash_closing_lines ON public.autoruta_cash_closing_line(closing_id);


DO $$
DECLARE relation text;
BEGIN
  FOREACH relation IN ARRAY ARRAY[
    'autoruta_finance_authorization','autoruta_finance_adjustment','autoruta_settlement',
    'autoruta_invoice_document','autoruta_invoice_line','autoruta_receivable','autoruta_receivable_payment',
    'autoruta_cash_closing','autoruta_cash_closing_method','autoruta_cash_closing_line'
  ] LOOP
    EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY', relation);
    EXECUTE format('REVOKE ALL ON TABLE public.%I FROM PUBLIC, anon, authenticated, service_role', relation);
  END LOOP;
END $$;
REVOKE ALL ON SEQUENCE public.autoruta_invoice_document_id_seq, public.autoruta_cash_closing_line_id_seq
  FROM PUBLIC, anon, authenticated, service_role;

-- Lista permitida y autoridad de lectura. Los importes de las proyecciones
-- externas tienen que salir como cadenas decimales.
CREATE FUNCTION public.autoruta_read_financial_operation(
  p_actor integer, p_branch integer, p_operation text,
  p_record integer, p_offset integer, p_limit integer, p_filters jsonb
) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  decision jsonb;
  projection jsonb;
  verified_data jsonb;
  reservation_state text;
  required_advance numeric;
  accredited_advance numeric;
BEGIN
  IF p_operation IS NULL OR p_operation NOT IN (
    'reservation_summary','refunds','refund_entitlement','settlement','invoices','invoice','receivables','cash_closings'
  ) OR p_offset IS NULL OR p_offset < 0 OR p_limit IS NULL OR p_limit NOT BETWEEN 1 AND 100
    OR jsonb_typeof(p_filters) IS DISTINCT FROM 'object'
    OR (p_operation = 'receivables' AND p_filters - ARRAY['customer_id','status'] <> '{}'::jsonb)
    OR (p_operation <> 'receivables' AND p_filters <> '{}'::jsonb)
  THEN RAISE EXCEPTION USING ERRCODE='AF409'; END IF;

  IF p_operation = 'reservation_summary' THEN
    PERFORM public.autoruta_finance_actor(p_actor,p_branch,ARRAY[1,2,3,5]);
    decision := public.autoruta_finance_context('reservation_summary',p_actor,p_branch,p_record,'{}'::jsonb);
    SELECT r.estado INTO reservation_state FROM public.reserva r WHERE r.id_reserva=p_record;
    IF reservation_state IS NULL OR reservation_state IS DISTINCT FROM decision->>'state'
      OR nullif(decision->>'revision','') IS NULL OR NOT decision ? 'advance_deadline'
    THEN RAISE EXCEPTION USING ERRCODE='AF503'; END IF;
    projection := public.autoruta_finance_projection(p_record,decision);
    required_advance := (projection->>'advance_required')::numeric;
    accredited_advance := (projection->>'advance_amount')::numeric;
    IF (decision->>'currency_scale') IS NULL OR (decision->>'currency_scale')::integer NOT BETWEEN 0 AND 10
      OR required_advance <> trunc(required_advance,(decision->>'currency_scale')::integer)
    THEN RAISE EXCEPTION USING ERRCODE='AF503'; END IF;
    RETURN jsonb_build_object('reservation_id',p_record,'branch_id',p_branch,'revision',decision->>'revision',
      'state',reservation_state,'currency',projection->>'currency','agreed_price',decision->>'confirmed_price',
      'advance_required',required_advance::text,'advance_accredited',accredited_advance::text,
      'advance_pending',greatest(required_advance-accredited_advance,0)::text,
      'advance_deadline',decision->>'advance_deadline');
  END IF;

  PERFORM public.autoruta_finance_actor(p_actor,p_branch,ARRAY[1,2]);
  IF to_regprocedure('public.autoruta_finance_read_authoritative(text,integer,integer,integer,integer,integer,jsonb)') IS NULL
  THEN RAISE EXCEPTION USING ERRCODE='AF503'; END IF;
  EXECUTE 'SELECT public.autoruta_finance_read_authoritative($1,$2,$3,$4,$5,$6,$7)'
    INTO decision USING p_operation,p_actor,p_branch,p_record,p_offset,p_limit,p_filters;
  IF jsonb_typeof(decision) IS DISTINCT FROM 'object' THEN RAISE EXCEPTION USING ERRCODE='AF503'; END IF;
  IF decision->'authorized' IS DISTINCT FROM 'true'::jsonb THEN RAISE EXCEPTION USING ERRCODE='AF404'; END IF;
  IF decision->'verified' IS DISTINCT FROM 'true'::jsonb THEN RAISE EXCEPTION USING ERRCODE='AF503'; END IF;
  verified_data := decision->'data';
  IF jsonb_typeof(verified_data) IS DISTINCT FROM
    (CASE WHEN p_operation IN ('refund_entitlement','settlement','invoice') THEN 'object' ELSE 'array' END)
  THEN RAISE EXCEPTION USING ERRCODE='AF503'; END IF;
  RETURN verified_data;
END;
$$;
REVOKE ALL ON FUNCTION public.autoruta_read_financial_operation(integer,integer,text,integer,integer,integer,jsonb)
  FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.autoruta_read_financial_operation(integer,integer,text,integer,integer,integer,jsonb)
  TO service_role;

COMMIT;
