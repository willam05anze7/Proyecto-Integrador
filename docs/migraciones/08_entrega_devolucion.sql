-- Propuesta consolidada. NO APLICAR. Consultar 08_integracion.md.
BEGIN;
DO $$
BEGIN
  RAISE EXCEPTION 'AutoRuta 08 bloqueada: faltan verificaciones y contratos de integración';
END;
$$;

-- Confirmar en el esquema objetivo que estas relaciones 1:1 no están ya protegidas.
ALTER TABLE public.alquiler ADD CONSTRAINT autoruta_rental_reservation_once UNIQUE (id_reserva);
ALTER TABLE public.contrato ADD CONSTRAINT autoruta_contract_rental_once UNIQUE (id_alquiler);
ALTER TABLE public.contrato ADD COLUMN autoruta_version text,
  ADD COLUMN autoruta_sha256 text CHECK (autoruta_sha256 ~ '^[a-f0-9]{64}$');
ALTER TABLE public.devolucion ADD CONSTRAINT autoruta_return_rental_once UNIQUE (id_alquiler),
  ADD COLUMN id_usuario_recepcion integer REFERENCES public.usuario(id_usuario),
  ADD COLUMN id_sucursal_recepcion integer REFERENCES public.sucursal(id_sucursal);

CREATE TABLE public.autoruta_operation_preparation (
  id uuid PRIMARY KEY,
  phase text NOT NULL CHECK (phase IN ('delivery','return')),
  id_reserva integer NOT NULL REFERENCES public.reserva(id_reserva),
  id_alquiler integer REFERENCES public.alquiler(id_alquiler),
  id_usuario integer NOT NULL REFERENCES public.usuario(id_usuario),
  id_sucursal integer NOT NULL REFERENCES public.sucursal(id_sucursal),
  fingerprint text NOT NULL CHECK (fingerprint ~ '^[a-f0-9]{64}$'),
  payload jsonb NOT NULL CHECK (jsonb_typeof(payload) = 'object'),
  created_at timestamptz NOT NULL DEFAULT statement_timestamp(),
  CHECK ((phase = 'return') = (id_alquiler IS NOT NULL))
);
CREATE TABLE public.autoruta_operation_act (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  preparation_id uuid NOT NULL UNIQUE REFERENCES public.autoruta_operation_preparation(id),
  id_alquiler integer NOT NULL REFERENCES public.alquiler(id_alquiler),
  id_devolucion integer UNIQUE REFERENCES public.devolucion(id_devolucion),
  inspection jsonb NOT NULL CHECK (jsonb_typeof(inspection) = 'object'),
  recorded_at timestamptz NOT NULL DEFAULT statement_timestamp(),
  UNIQUE (id, preparation_id)
);
CREATE UNIQUE INDEX autoruta_operation_delivery_once ON public.autoruta_operation_act(id_alquiler) WHERE id_devolucion IS NULL;
CREATE TABLE public.autoruta_operation_evidence (
  id uuid PRIMARY KEY,
  preparation_id uuid NOT NULL REFERENCES public.autoruta_operation_preparation(id),
  act_id uuid,
  kind text NOT NULL CHECK (kind IN ('photo','signature','document')),
  fingerprint text NOT NULL CHECK (fingerprint ~ '^[a-f0-9]{64}$'),
  sha256 text NOT NULL CHECK (sha256 ~ '^[a-f0-9]{64}$'),
  byte_size bigint NOT NULL CHECK (byte_size > 0),
  mime text NOT NULL,
  bucket text NOT NULL CHECK (bucket = 'evidencias-operaciones'),
  path text NOT NULL UNIQUE CHECK (path ~ '^[a-f0-9]{32}/[a-f0-9]{32}[.](jpg|png|webp|pdf)$'),
  received_at timestamptz NOT NULL DEFAULT statement_timestamp(),
  captured_at timestamptz,
  signer_customer_id integer REFERENCES public.cliente(id_cliente),
  signature_verified_at timestamptz,
  FOREIGN KEY (act_id, preparation_id) REFERENCES public.autoruta_operation_act(id, preparation_id),
  CHECK ((signer_customer_id IS NULL) = (signature_verified_at IS NULL)),
  CHECK (kind = 'signature' OR signature_verified_at IS NULL)
);
CREATE INDEX autoruta_operation_evidence_preparation ON public.autoruta_operation_evidence(preparation_id);
CREATE INDEX autoruta_operation_evidence_act ON public.autoruta_operation_evidence(act_id) WHERE act_id IS NOT NULL;
CREATE TABLE public.autoruta_operation_receipt (
  id_usuario integer NOT NULL REFERENCES public.usuario(id_usuario),
  id_sucursal integer NOT NULL REFERENCES public.sucursal(id_sucursal),
  operation text NOT NULL CHECK (operation IN ('delivery','return','cleaning')),
  key uuid NOT NULL,
  resource_key text NOT NULL,
  intent_sha256 text NOT NULL CHECK (intent_sha256 ~ '^[a-f0-9]{64}$'),
  receipt jsonb NOT NULL CHECK (jsonb_typeof(receipt) = 'object'),
  PRIMARY KEY (id_usuario,id_sucursal,operation,key)
);
CREATE TABLE public.autoruta_return_charge (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  id_devolucion integer NOT NULL REFERENCES public.devolucion(id_devolucion),
  concept text NOT NULL CHECK (concept IN ('combustible','llenado','kilometraje','retraso','limpieza','danos','accesorios')),
  status text NOT NULL CHECK (status IN ('calculado','no_aplicable','pendiente')),
  amount numeric CHECK (amount >= 0 AND amount::text NOT IN ('NaN','Infinity')),
  line jsonb NOT NULL CHECK (jsonb_typeof(line) = 'object'),
  UNIQUE (id_devolucion,concept),
  CHECK ((status = 'calculado') = (amount IS NOT NULL))
);
CREATE TABLE public.autoruta_cleaning_task (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  id_devolucion integer NOT NULL UNIQUE REFERENCES public.devolucion(id_devolucion),
  id_vehiculo integer NOT NULL REFERENCES public.vehiculo(id_vehiculo),
  id_sucursal integer NOT NULL REFERENCES public.sucursal(id_sucursal),
  created_at timestamptz NOT NULL DEFAULT statement_timestamp(),
  completed_at timestamptz,
  completed_by integer REFERENCES public.usuario(id_usuario),
  CHECK ((completed_at IS NULL) = (completed_by IS NULL))
);
CREATE INDEX autoruta_cleaning_pending_branch ON public.autoruta_cleaning_task(id_sucursal,created_at,id) WHERE completed_at IS NULL;
CREATE INDEX autoruta_cleaning_pending_vehicle ON public.autoruta_cleaning_task(id_vehiculo) WHERE completed_at IS NULL;

ALTER TABLE public.autoruta_operation_preparation ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.autoruta_operation_act ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.autoruta_operation_evidence ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.autoruta_operation_receipt ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.autoruta_return_charge ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.autoruta_cleaning_task ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.autoruta_operation_preparation, public.autoruta_operation_act,
  public.autoruta_operation_evidence, public.autoruta_operation_receipt,
  public.autoruta_return_charge, public.autoruta_cleaning_task FROM PUBLIC, anon, authenticated, service_role;

-- Ampliar a partir de las expresiones efectivas después de 05–07: conservar todo
-- vocabulario, validación de IDs y filtros que hayan añadido los compañeros.
-- Entidades propuestas: alquiler, contrato, devolucion (IDs enteros), acta,
-- cargo y tarea_limpieza (UUID). El evento de vehículo reutiliza campos existentes.
-- Hasta conciliar esto, una escritura debe fallar y la auditoría jamás se omite.

CREATE FUNCTION public.autoruta_operation_actor(p_actor integer,p_branch integer,p_roles integer[])
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM public.usuario u
    JOIN auth.users a ON a.id = u.auth_user_id
    WHERE u.id_usuario = p_actor AND u.id_sucursal = p_branch AND u.id_rol = ANY(p_roles)
      AND lower(btrim(u.estado)) = 'activo' AND a.email_confirmed_at IS NOT NULL
      AND (a.banned_until IS NULL OR a.banned_until <= clock_timestamp())
      AND (u.bloqueado_hasta IS NULL OR u.bloqueado_hasta <= clock_timestamp())
      AND NOT public.autoruta_access_blocked(a.id)
      AND NOT EXISTS (SELECT 1 FROM public.cliente c WHERE c.auth_user_id = a.id)
  ) THEN RAISE EXCEPTION USING ERRCODE = 'AD404'; END IF;
END;
$$;

CREATE FUNCTION public.autoruta_operation_evidence_preflight(
  p_actor integer,p_branch integer,p_preparation uuid,p_evidence uuid,p_phase text,p_kind text,
  p_fingerprint text,p_sha256 text,p_size bigint,p_mime text,p_bucket text
) RETURNS text LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE previous public.autoruta_operation_evidence;
BEGIN
  PERFORM public.autoruta_operation_actor(p_actor,p_branch,ARRAY[5]);
  IF NOT EXISTS (
    SELECT 1 FROM public.autoruta_operation_preparation p
    WHERE p.id = p_preparation AND p.id_usuario = p_actor AND p.id_sucursal = p_branch
      AND p.phase = p_phase AND p.fingerprint = p_fingerprint
      AND (p.phase <> 'return' OR p_kind <> 'photo' OR p.payload #> '{inspection,photo_ids}' ? p_evidence::text)
  ) THEN RAISE EXCEPTION USING ERRCODE = 'AD404'; END IF;
  SELECT * INTO previous FROM public.autoruta_operation_evidence WHERE id = p_evidence;
  IF FOUND THEN
    IF previous.preparation_id = p_preparation AND previous.kind = p_kind AND previous.sha256 = p_sha256
      AND previous.byte_size = p_size AND previous.mime = p_mime AND previous.bucket = p_bucket
    THEN RETURN 'registered'; END IF;
    RAISE EXCEPTION USING ERRCODE = 'AD410';
  END IF;
  IF to_regprocedure('public.autoruta_handover_authoritative(text,integer,integer,integer,integer,jsonb,jsonb,timestamp with time zone)') IS NULL
  THEN RAISE EXCEPTION USING ERRCODE = 'AD503'; END IF;
  IF p_bucket IS DISTINCT FROM 'evidencias-operaciones' OR p_size IS NULL OR (
    p_kind = 'photo' AND p_size BETWEEN 1 AND 5242880 AND p_mime IN ('image/jpeg','image/png','image/webp')
    OR p_kind = 'signature' AND p_size BETWEEN 1 AND 1048576 AND p_mime = 'image/png'
  ) IS NOT TRUE OR EXISTS (SELECT 1 FROM public.autoruta_operation_act a WHERE a.preparation_id = p_preparation)
  THEN RAISE EXCEPTION USING ERRCODE = 'AD409'; END IF;
  RETURN 'allowed';
END;
$$;

CREATE FUNCTION public.autoruta_register_operation_evidence(
  p_actor integer,p_branch integer,p_preparation uuid,p_evidence uuid,p_phase text,p_kind text,
  p_fingerprint text,p_sha256 text,p_size bigint,p_mime text,p_bucket text,p_path text
) RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
BEGIN
  PERFORM 1 FROM public.autoruta_operation_preparation WHERE id = p_preparation FOR UPDATE;
  IF public.autoruta_operation_evidence_preflight(p_actor,p_branch,p_preparation,p_evidence,p_phase,p_kind,
    p_fingerprint,p_sha256,p_size,p_mime,p_bucket) <> 'allowed'
  THEN RAISE EXCEPTION USING ERRCODE = 'AD410'; END IF;
  IF split_part(p_path,'/',1) IS DISTINCT FROM replace(p_preparation::text,'-','') OR (
    SELECT coalesce(sum(byte_size),0) FROM public.autoruta_operation_evidence WHERE preparation_id = p_preparation
  ) + p_size > 26214400 THEN RAISE EXCEPTION USING ERRCODE = 'AD409'; END IF;
  INSERT INTO public.autoruta_operation_evidence(id,preparation_id,kind,fingerprint,sha256,byte_size,mime,bucket,path)
  VALUES(p_evidence,p_preparation,p_kind,p_fingerprint,p_sha256,p_size,p_mime,p_bucket,p_path);
  -- Registrar una imagen de firma no acredita la identidad. La autoridad de
  -- firma deberá fijar signer_customer_id y signature_verified_at por separado.
  RETURN p_evidence;
END;
$$;

CREATE FUNCTION public.autoruta_operation_evidence_access(p_actor integer,p_branch integer,p_evidence uuid)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE result jsonb;
BEGIN
  PERFORM public.autoruta_operation_actor(p_actor,p_branch,ARRAY[2,5]);
  SELECT jsonb_build_object('bucket',e.bucket,'path',e.path) INTO result
  FROM public.autoruta_operation_evidence e JOIN public.autoruta_operation_preparation p ON p.id = e.preparation_id
  WHERE e.id = p_evidence AND p.id_sucursal = p_branch AND (e.act_id IS NOT NULL OR p.id_usuario = p_actor);
  IF result IS NULL THEN RAISE EXCEPTION USING ERRCODE = 'AD404'; END IF;
  RETURN result;
END;
$$;

-- Interfaz propuesta: revalidar fuentes autorizadas bajo los bloqueos de 08.
CREATE FUNCTION public.autoruta_operation_authority(
  p_action text,p_actor integer,p_branch integer,p_reservation integer,p_rental integer,
  p_request jsonb,p_preparation jsonb,p_now timestamptz
) RETURNS jsonb LANGUAGE plpgsql SET search_path = '' AS $$
DECLARE decision jsonb;
BEGIN
  IF to_regprocedure('public.autoruta_handover_authoritative(text,integer,integer,integer,integer,jsonb,jsonb,timestamp with time zone)') IS NULL
  THEN RAISE EXCEPTION USING ERRCODE = 'AD503'; END IF;
  EXECUTE 'SELECT public.autoruta_handover_authoritative($1,$2,$3,$4,$5,$6,$7,$8)'
    INTO decision USING p_action,p_actor,p_branch,p_reservation,p_rental,p_request,p_preparation,p_now;
  IF decision->'verified' IS DISTINCT FROM 'true'::jsonb THEN RAISE EXCEPTION USING ERRCODE = 'AD503'; END IF;
  RETURN decision;
END;
$$;

CREATE FUNCTION public.autoruta_save_operation_preparation(
  p_actor integer,p_branch integer,p_phase text,p_preparation jsonb
) RETURNS void LANGUAGE plpgsql SET search_path = '' AS $$
DECLARE
  reservation integer := coalesce(p_preparation#>>'{contract,reservation_id}',p_preparation#>>'{rental,reservation_id}');
  rental integer := p_preparation#>>'{rental,rental_id}';
BEGIN
  PERFORM public.autoruta_operation_actor(p_actor,p_branch,ARRAY[5]);
  PERFORM public.autoruta_operation_authority('prepare_' || p_phase,p_actor,p_branch,reservation,rental,
    p_preparation,NULL,clock_timestamp());
  INSERT INTO public.autoruta_operation_preparation(id,phase,id_reserva,id_alquiler,id_usuario,id_sucursal,fingerprint,payload)
  VALUES((p_preparation->>'id')::uuid,p_phase,reservation,rental,p_actor,p_branch,
    coalesce(p_preparation->>'contract_sha256',p_preparation->>'act_sha256'),p_preparation);
END;
$$;
CREATE FUNCTION public.autoruta_prepare_delivery(p_actor integer,p_branch integer,p_preparation jsonb)
RETURNS void LANGUAGE sql SECURITY DEFINER SET search_path = '' AS $$
  SELECT public.autoruta_save_operation_preparation(p_actor,p_branch,'delivery',p_preparation);
$$;
CREATE FUNCTION public.autoruta_prepare_return(p_actor integer,p_branch integer,p_preparation jsonb)
RETURNS void LANGUAGE sql SECURITY DEFINER SET search_path = '' AS $$
  SELECT public.autoruta_save_operation_preparation(p_actor,p_branch,'return',p_preparation);
$$;
CREATE FUNCTION public.autoruta_read_operation_preparation(
  p_actor integer,p_branch integer,p_phase text,p_rental integer,p_id uuid
) RETURNS jsonb LANGUAGE plpgsql SET search_path = '' AS $$
BEGIN
  PERFORM public.autoruta_operation_actor(p_actor,p_branch,ARRAY[5]);
  RETURN (SELECT payload FROM public.autoruta_operation_preparation WHERE id = p_id AND phase = p_phase
    AND id_alquiler IS NOT DISTINCT FROM p_rental AND id_usuario = p_actor AND id_sucursal = p_branch);
END;
$$;
CREATE FUNCTION public.autoruta_delivery_preparation(p_actor integer,p_branch integer,p_id uuid)
RETURNS jsonb LANGUAGE sql SECURITY DEFINER SET search_path = '' AS $$
  SELECT public.autoruta_read_operation_preparation(p_actor,p_branch,'delivery',NULL,p_id);
$$;
CREATE FUNCTION public.autoruta_return_preparation(p_actor integer,p_branch integer,p_rental integer,p_id uuid)
RETURNS jsonb LANGUAGE sql SECURITY DEFINER SET search_path = '' AS $$
  SELECT public.autoruta_read_operation_preparation(p_actor,p_branch,'return',p_rental,p_id);
$$;

CREATE FUNCTION public.autoruta_operation_replay(
  p_actor integer,p_branch integer,p_operation text,p_key uuid,p_resource text,p_intent text
) RETURNS jsonb LANGUAGE plpgsql SET search_path = '' AS $$
DECLARE previous public.autoruta_operation_receipt;
BEGIN
  PERFORM public.autoruta_operation_actor(p_actor,p_branch,ARRAY[CASE WHEN p_operation = 'cleaning' THEN 4 ELSE 5 END]);
  SELECT * INTO previous FROM public.autoruta_operation_receipt
    WHERE id_usuario = p_actor AND id_sucursal = p_branch AND operation = p_operation AND key = p_key;
  IF NOT FOUND THEN RETURN NULL; END IF;
  IF previous.intent_sha256 IS DISTINCT FROM p_intent
    OR (p_resource IS NOT NULL AND previous.resource_key IS DISTINCT FROM p_resource)
  THEN RAISE EXCEPTION USING ERRCODE = 'AD410'; END IF;
  RETURN previous.receipt;
END;
$$;
CREATE FUNCTION public.autoruta_delivery_receipt(p_actor integer,p_branch integer,p_key uuid,p_intent_sha256 text)
RETURNS jsonb LANGUAGE sql SECURITY DEFINER SET search_path = '' AS $$
  SELECT public.autoruta_operation_replay(p_actor,p_branch,'delivery',p_key,NULL,p_intent_sha256);
$$;
CREATE FUNCTION public.autoruta_return_receipt(p_actor integer,p_branch integer,p_rental integer,p_key uuid,p_intent_sha256 text)
RETURNS jsonb LANGUAGE sql SECURITY DEFINER SET search_path = '' AS $$
  SELECT public.autoruta_operation_replay(p_actor,p_branch,'return',p_key,p_rental::text,p_intent_sha256);
$$;
CREATE FUNCTION public.autoruta_cleaning_receipt(p_actor integer,p_branch integer,p_task uuid,p_key uuid)
RETURNS jsonb LANGUAGE sql SECURITY DEFINER SET search_path = '' AS $$
  SELECT public.autoruta_operation_replay(p_actor,p_branch,'cleaning',p_key,p_task::text,
    encode(sha256(convert_to(p_task::text,'UTF8')),'hex'));
$$;
CREATE FUNCTION public.autoruta_operation_audit(
  p_actor integer,p_action text,p_entity text,p_id text,p_before jsonb DEFAULT NULL,p_after jsonb DEFAULT NULL
) RETURNS void LANGUAGE sql SET search_path = '' AS $$
  SELECT public.autoruta_append_audit(jsonb_build_object('module','handover','action',p_action,'result','success',
    'actor_kind','empleado','actor_id',p_actor,'entity_kind',p_entity,'entity_id',p_id,'before',p_before,'after',p_after));
$$;

CREATE FUNCTION public.autoruta_confirm_operation(
  p_phase text,p_actor integer,p_branch integer,p_rental integer,p_request jsonb,p_intent text,p_policy text
) RETURNS jsonb LANGUAGE plpgsql SET search_path = '' AS $$
DECLARE
  reservation integer := (p_request->>'reservation_id')::integer;
  rental integer := p_rental;
  vehicle integer;
  return_id integer;
  contract_id integer;
  act uuid;
  task uuid;
  reserve_row public.reserva;
  vehicle_row public.vehiculo;
  preparation public.autoruta_operation_preparation;
  key uuid := (p_request->>'idempotency_key')::uuid;
  prep_id uuid := (p_request->>'preparation_id')::uuid;
  signature uuid := (p_request->>'signature_id')::uuid;
  inspection jsonb := p_request->'inspection';
  mileage integer := (inspection->>'mileage')::integer;
  photos uuid[];
  fingerprint text := coalesce(p_request->>'act_sha256',p_request->>'contract_sha256');
  state_after text;
  now_at timestamptz;
  decision jsonb;
  line jsonb;
  charge_id uuid;
  receipt jsonb;
  resource text;
BEGIN
  IF p_phase = 'return' THEN SELECT id_reserva INTO reservation FROM public.alquiler WHERE id_alquiler = rental; END IF;
  resource := CASE WHEN p_phase = 'return' THEN rental::text ELSE reservation::text END;
  receipt := public.autoruta_operation_replay(p_actor,p_branch,p_phase,key,resource,p_intent);
  IF receipt IS NOT NULL THEN RETURN receipt; END IF;
  SELECT id_vehiculo INTO vehicle FROM public.reserva WHERE id_reserva = reservation;
  SELECT * INTO vehicle_row FROM public.vehiculo WHERE id_vehiculo = vehicle FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION USING ERRCODE = 'AD404'; END IF;
  SELECT * INTO reserve_row FROM public.reserva WHERE id_reserva = reservation FOR UPDATE;
  IF reserve_row.id_vehiculo IS DISTINCT FROM vehicle THEN RAISE EXCEPTION USING ERRCODE = 'AD412'; END IF;
  IF p_phase = 'return' THEN
    PERFORM 1 FROM public.alquiler WHERE id_alquiler = rental AND id_reserva = reservation FOR UPDATE;
    IF NOT FOUND THEN RAISE EXCEPTION USING ERRCODE = 'AD412'; END IF;
  END IF;
  PERFORM pg_advisory_xact_lock(hashtextextended(concat_ws(':','autoruta08',p_actor,p_branch,p_phase,key),0));
  receipt := public.autoruta_operation_replay(p_actor,p_branch,p_phase,key,resource,p_intent);
  IF receipt IS NOT NULL THEN RETURN receipt; END IF;
  SELECT * INTO preparation FROM public.autoruta_operation_preparation
    WHERE id = prep_id AND phase = p_phase AND id_reserva = reservation AND id_usuario = p_actor
      AND id_sucursal = p_branch AND id_alquiler IS NOT DISTINCT FROM rental FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION USING ERRCODE = 'AD404'; END IF;
  IF fingerprint IS DISTINCT FROM preparation.fingerprint OR mileage IS NULL OR mileage < vehicle_row.kilometraje_actual
    OR EXISTS (SELECT 1 FROM public.autoruta_operation_act WHERE preparation_id = prep_id)
  THEN RAISE EXCEPTION USING ERRCODE = 'AD412'; END IF;
  IF jsonb_typeof(inspection->'photo_ids') IS DISTINCT FROM 'array'
  THEN RAISE EXCEPTION USING ERRCODE = 'AD409'; END IF;
  photos := ARRAY(SELECT value::uuid FROM jsonb_array_elements_text(inspection->'photo_ids'));
  IF cardinality(photos) < 1 OR signature IS NULL OR signature = ANY(photos) THEN RAISE EXCEPTION USING ERRCODE = 'AD409'; END IF;
  PERFORM 1 FROM public.autoruta_operation_evidence WHERE id = signature OR id = ANY(photos) ORDER BY id FOR UPDATE;
  IF (SELECT count(*) FROM public.autoruta_operation_evidence WHERE id = ANY(photos)
      AND preparation_id = prep_id AND kind = 'photo' AND fingerprint = preparation.fingerprint AND act_id IS NULL) <> cardinality(photos)
    OR NOT EXISTS (SELECT 1 FROM public.autoruta_operation_evidence WHERE id = signature AND preparation_id = prep_id
      AND kind = 'signature' AND fingerprint = preparation.fingerprint AND act_id IS NULL
      AND signer_customer_id = reserve_row.id_cliente AND signature_verified_at IS NOT NULL)
  THEN RAISE EXCEPTION USING ERRCODE = 'AD409'; END IF;
  now_at := clock_timestamp();
  decision := public.autoruta_operation_authority('confirm_' || p_phase,p_actor,p_branch,reservation,rental,
    p_request || jsonb_build_object('policy_version',p_policy),preparation.payload,now_at);
  IF p_phase = 'delivery' THEN
    IF reserve_row.estado <> 'confirmada' OR vehicle_row.estado <> 'disponible'
      OR vehicle_row.id_sucursal <> p_branch
      OR (preparation.payload#>>'{contract,pickup_branch_id}')::integer IS DISTINCT FROM p_branch
      OR (preparation.payload#>>'{contract,vehicle_id}')::integer IS DISTINCT FROM vehicle
      OR (inspection->>'vehicle_id')::integer IS DISTINCT FROM vehicle
      OR (preparation.payload#>>'{contract,revision}') IS DISTINCT FROM (p_request->>'expected_revision')
      OR inspection->>'fuel' IS DISTINCT FROM 'lleno'
      OR EXISTS (SELECT 1 FROM public.alquiler WHERE id_reserva = reservation)
      OR EXISTS (SELECT 1 FROM public.alquiler a JOIN public.reserva r ON r.id_reserva = a.id_reserva
        WHERE r.id_vehiculo = vehicle AND NOT EXISTS (SELECT 1 FROM public.devolucion d WHERE d.id_alquiler = a.id_alquiler))
      OR EXISTS (SELECT 1 FROM public.traslado t WHERE t.id_vehiculo = vehicle AND t.fecha_llegada IS NULL)
      OR EXISTS (SELECT 1 FROM public.autoruta_cleaning_task t WHERE t.id_vehiculo = vehicle AND t.completed_at IS NULL)
    THEN RAISE EXCEPTION USING ERRCODE = 'AD409'; END IF;
    INSERT INTO public.alquiler(id_reserva,id_usuario,id_sucursal,fecha_alquiler,kilometraje_entrega,combustible_entrega)
    VALUES(reservation,p_actor,p_branch,now_at AT TIME ZONE 'America/La_Paz',mileage,'lleno')
    RETURNING id_alquiler INTO rental;
    INSERT INTO public.contrato(id_alquiler,fecha_firma,terminos_aceptados,autoruta_version,autoruta_sha256)
    SELECT rental,e.signature_verified_at AT TIME ZONE 'America/La_Paz',true,
      preparation.payload#>>'{contract,template_version}',preparation.fingerprint
    FROM public.autoruta_operation_evidence e WHERE e.id = signature RETURNING id_contrato INTO contract_id;
    UPDATE public.reserva SET estado = 'en curso' WHERE id_reserva = reservation;
    state_after := 'alquilado';
    PERFORM public.autoruta_operation_audit(p_actor,'delivery','alquiler',rental::text);
    PERFORM public.autoruta_operation_audit(p_actor,'delivery','contrato',contract_id::text);
  ELSE
    state_after := decision->>'vehicle_status';
    IF reserve_row.estado <> 'en curso' OR vehicle_row.estado <> 'alquilado'
      OR EXISTS (SELECT 1 FROM public.devolucion WHERE id_alquiler = rental)
      OR inspection IS DISTINCT FROM preparation.payload->'inspection'
      OR (preparation.payload#>>'{rental,receive_branch_id}')::integer IS DISTINCT FROM p_branch
      OR (preparation.payload#>>'{rental,revision}') IS DISTINCT FROM (p_request->>'expected_revision')
      OR mileage < (SELECT kilometraje_entrega FROM public.alquiler WHERE id_alquiler = rental)
      OR coalesce((inspection->>'fuel_percent')::integer,-1) NOT BETWEEN 0 AND 100
      OR decision->'allow_unsettled_receipt' IS DISTINCT FROM 'true'::jsonb
      OR coalesce(state_after,'') NOT IN ('disponible','en limpieza','en taller')
      OR (state_after = 'disponible' AND inspection->>'cleaning' IS DISTINCT FROM 'no_requiere')
      OR (state_after = 'en limpieza' AND inspection->>'cleaning' = 'no_requiere')
    THEN RAISE EXCEPTION USING ERRCODE = 'AD409'; END IF;
    IF jsonb_typeof(inspection->'damages') IS DISTINCT FROM 'array'
      OR jsonb_typeof(decision->'charges') IS DISTINCT FROM 'array'
    THEN RAISE EXCEPTION USING ERRCODE = 'AD503'; END IF;
    IF (state_after = 'disponible' AND EXISTS (
        SELECT 1 FROM jsonb_array_elements(inspection->'damages') d WHERE d->'needs_review' IS DISTINCT FROM 'false'::jsonb))
      OR (SELECT count(DISTINCT c->>'concept') FROM jsonb_array_elements(decision->'charges') c) <> 7
      OR EXISTS (SELECT 1 FROM jsonb_array_elements(decision->'charges') c
        WHERE c->>'currency' IS DISTINCT FROM preparation.payload#>>'{rental,contract,currency}'
          OR c->>'currency' IS NULL)
      OR (EXISTS (SELECT 1 FROM jsonb_array_elements(decision->'charges') c WHERE c->>'status' = 'pendiente')
        AND decision->'allow_pending_financial_determination' IS DISTINCT FROM 'true'::jsonb)
    THEN RAISE EXCEPTION USING ERRCODE = 'AD409'; END IF;
    INSERT INTO public.devolucion(id_alquiler,fecha_devolucion,kilometraje_devolucion,combustible_devolucion,
      cargos_adicionales,id_usuario_recepcion,id_sucursal_recepcion)
    SELECT rental,now_at AT TIME ZONE 'America/La_Paz',mileage,inspection->>'fuel_percent',
      CASE WHEN bool_or(c->>'status' = 'pendiente') THEN NULL ELSE coalesce(sum((c->>'amount')::numeric),0) END,
      p_actor,p_branch FROM jsonb_array_elements(decision->'charges') c
    RETURNING id_devolucion INTO return_id;
    FOR line IN SELECT value FROM jsonb_array_elements(decision->'charges') LOOP
      INSERT INTO public.autoruta_return_charge(id_devolucion,concept,status,amount,line)
      VALUES(return_id,line->>'concept',line->>'status',(line->>'amount')::numeric,line) RETURNING id INTO charge_id;
      PERFORM public.autoruta_operation_audit(p_actor,'return','cargo',charge_id::text);
    END LOOP;
    IF inspection->>'cleaning' IN ('ordinaria','especial') THEN
      INSERT INTO public.autoruta_cleaning_task(id_devolucion,id_vehiculo,id_sucursal)
      VALUES(return_id,vehicle,p_branch) RETURNING id INTO task;
      PERFORM public.autoruta_operation_audit(p_actor,'return','tarea_limpieza',task::text);
    END IF;
    UPDATE public.reserva SET estado = 'finalizada' WHERE id_reserva = reservation;
    PERFORM public.autoruta_operation_audit(p_actor,'return','devolucion',return_id::text);
  END IF;
  INSERT INTO public.autoruta_operation_act(preparation_id,id_alquiler,id_devolucion,inspection,recorded_at)
  VALUES(prep_id,rental,return_id,inspection,now_at) RETURNING id INTO act;
  UPDATE public.autoruta_operation_evidence SET act_id = act WHERE id = signature OR id = ANY(photos);
  UPDATE public.vehiculo SET estado = state_after,kilometraje_actual = mileage WHERE id_vehiculo = vehicle;
  PERFORM public.autoruta_operation_audit(p_actor,p_phase,'acta',act::text);
  PERFORM public.autoruta_operation_audit(p_actor,p_phase,'vehiculo',vehicle::text,
    jsonb_build_object('estado_vehiculo',vehicle_row.estado,'kilometraje_actual',vehicle_row.kilometraje_actual),
    jsonb_build_object('estado_vehiculo',state_after,'kilometraje_actual',mileage));
  receipt := CASE WHEN p_phase = 'delivery' THEN jsonb_build_object(
    'rental_id',rental,'reservation_id',reservation,'vehicle_id',vehicle,'contract_id',contract_id,'inspection_id',act,'confirmed_at',now_at)
    ELSE jsonb_build_object('return_id',return_id,'rental_id',rental,'inspection_id',act,'received_at',now_at,
      'charges',decision->'charges','cleaning_task_id',task,'vehicle_status',state_after,'financial_status','no_liquidado') END;
  INSERT INTO public.autoruta_operation_receipt VALUES(p_actor,p_branch,p_phase,key,resource,p_intent,receipt);
  RETURN receipt;
END;
$$;
CREATE FUNCTION public.autoruta_confirm_delivery(p_actor integer,p_branch integer,p_request jsonb,p_intent_sha256 text)
RETURNS jsonb LANGUAGE sql SECURITY DEFINER SET search_path = '' AS $$
  SELECT public.autoruta_confirm_operation('delivery',p_actor,p_branch,NULL,p_request,p_intent_sha256,NULL);
$$;
CREATE FUNCTION public.autoruta_confirm_return(
  p_actor integer,p_branch integer,p_rental integer,p_request jsonb,p_intent_sha256 text,p_policy_version text
) RETURNS jsonb LANGUAGE sql SECURITY DEFINER SET search_path = '' AS $$
  SELECT public.autoruta_confirm_operation('return',p_actor,p_branch,p_rental,p_request,p_intent_sha256,p_policy_version);
$$;

CREATE FUNCTION public.autoruta_cleaning_task_json(p_task public.autoruta_cleaning_task)
RETURNS jsonb LANGUAGE sql STABLE SET search_path = '' AS $$
  SELECT jsonb_build_object('id',p_task.id,'return_id',p_task.id_devolucion,'vehicle_id',p_task.id_vehiculo,
    'branch_id',p_task.id_sucursal,'created_at',p_task.created_at,'completed_at',p_task.completed_at,
    'completed_by',p_task.completed_by,'state',CASE WHEN p_task.completed_at IS NULL THEN 'pendiente' ELSE 'completada' END);
$$;
CREATE FUNCTION public.autoruta_cleaning_task(p_actor integer,p_branch integer,p_task uuid)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
BEGIN
  PERFORM public.autoruta_operation_actor(p_actor,p_branch,ARRAY[2,4]);
  RETURN (SELECT public.autoruta_cleaning_task_json(t) FROM public.autoruta_cleaning_task t
    WHERE t.id = p_task AND t.id_sucursal = p_branch);
END;
$$;
CREATE FUNCTION public.autoruta_complete_cleaning(
  p_actor integer,p_branch integer,p_task uuid,p_key uuid,p_release_candidate boolean
) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  task public.autoruta_cleaning_task;
  vehicle public.vehiculo;
  rental integer;
  reservation integer;
  decision jsonb;
  receipt jsonb;
  release boolean;
  state_after text;
BEGIN
  receipt := public.autoruta_cleaning_receipt(p_actor,p_branch,p_task,p_key);
  IF receipt IS NOT NULL THEN RETURN receipt; END IF;
  SELECT * INTO task FROM public.autoruta_cleaning_task WHERE id = p_task AND id_sucursal = p_branch;
  IF NOT FOUND THEN RAISE EXCEPTION USING ERRCODE = 'AD404'; END IF;
  SELECT * INTO vehicle FROM public.vehiculo WHERE id_vehiculo = task.id_vehiculo FOR UPDATE;
  SELECT d.id_alquiler,a.id_reserva INTO rental,reservation
  FROM public.devolucion d JOIN public.alquiler a USING (id_alquiler) WHERE d.id_devolucion = task.id_devolucion;
  PERFORM 1 FROM public.reserva WHERE id_reserva = reservation FOR UPDATE;
  PERFORM 1 FROM public.alquiler WHERE id_alquiler = rental FOR UPDATE;
  PERFORM pg_advisory_xact_lock(hashtextextended(concat_ws(':','autoruta08',p_actor,p_branch,'cleaning',p_key),0));
  receipt := public.autoruta_cleaning_receipt(p_actor,p_branch,p_task,p_key);
  IF receipt IS NOT NULL THEN RETURN receipt; END IF;
  SELECT * INTO task FROM public.autoruta_cleaning_task WHERE id = p_task AND id_sucursal = p_branch FOR UPDATE;
  IF NOT FOUND OR task.completed_at IS NOT NULL OR task.id_vehiculo IS DISTINCT FROM vehicle.id_vehiculo
  THEN RAISE EXCEPTION USING ERRCODE = 'AD409'; END IF;
  decision := public.autoruta_operation_authority('complete_cleaning',p_actor,p_branch,reservation,rental,
    jsonb_build_object('task_id',p_task,'vehicle_id',vehicle.id_vehiculo),NULL,clock_timestamp());
  release := p_release_candidate IS TRUE AND decision->'release' IS NOT DISTINCT FROM 'true'::jsonb
    AND vehicle.estado = 'en limpieza'
    AND vehicle.id_sucursal = p_branch
    AND NOT EXISTS (SELECT 1 FROM public.traslado t WHERE t.id_vehiculo = vehicle.id_vehiculo AND t.fecha_llegada IS NULL)
    AND NOT EXISTS (SELECT 1 FROM public.alquiler a JOIN public.reserva r ON r.id_reserva = a.id_reserva
      WHERE r.id_vehiculo = vehicle.id_vehiculo AND NOT EXISTS (SELECT 1 FROM public.devolucion d WHERE d.id_alquiler = a.id_alquiler))
    AND NOT EXISTS (SELECT 1 FROM public.autoruta_cleaning_task t
      WHERE t.id_vehiculo = vehicle.id_vehiculo AND t.completed_at IS NULL AND t.id <> p_task);
  state_after := vehicle.estado;
  UPDATE public.autoruta_cleaning_task SET completed_at = clock_timestamp(),completed_by = p_actor
  WHERE id = p_task RETURNING * INTO task;
  IF release THEN
    state_after := 'disponible';
    UPDATE public.vehiculo SET estado = state_after WHERE id_vehiculo = vehicle.id_vehiculo;
    PERFORM public.autoruta_operation_audit(p_actor,'cleaning','vehiculo',vehicle.id_vehiculo::text,
      jsonb_build_object('estado_vehiculo',vehicle.estado),jsonb_build_object('estado_vehiculo',state_after));
  END IF;
  PERFORM public.autoruta_operation_audit(p_actor,'cleaning','tarea_limpieza',p_task::text);
  receipt := jsonb_build_object('task',public.autoruta_cleaning_task_json(task),'released',release,'vehicle_status',state_after);
  INSERT INTO public.autoruta_operation_receipt VALUES(p_actor,p_branch,'cleaning',p_key,p_task::text,
    encode(sha256(convert_to(p_task::text,'UTF8')),'hex'),receipt);
  RETURN receipt;
END;
$$;

CREATE FUNCTION public.autoruta_operation_history(p_actor integer,p_branch integer,p_phase text,p_offset integer,p_limit integer)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE result jsonb;
BEGIN
  PERFORM public.autoruta_operation_actor(p_actor,p_branch,ARRAY[2,5]);
  IF p_phase NOT IN ('delivery','return') OR p_offset < 0 OR p_limit NOT BETWEEN 1 AND 100
  THEN RAISE EXCEPTION USING ERRCODE = 'AD409'; END IF;
  SELECT coalesce(jsonb_agg(to_jsonb(item) ORDER BY occurred_at DESC,id DESC),'[]'::jsonb) INTO result
  FROM (
    SELECT CASE WHEN p_phase = 'delivery' THEN a.id_alquiler ELSE d.id_devolucion END AS id,
      a.id_alquiler AS rental_id,r.id_vehiculo AS vehicle_id,
      coalesce(act.recorded_at,
        (CASE WHEN p_phase = 'delivery' THEN a.fecha_alquiler ELSE d.fecha_devolucion END)
        AT TIME ZONE 'America/La_Paz') AS occurred_at,
      (SELECT p.payload->'contract' FROM public.autoruta_operation_act da
        JOIN public.autoruta_operation_preparation p ON p.id = da.preparation_id
        WHERE da.id_alquiler = a.id_alquiler AND da.id_devolucion IS NULL) AS contract,
      coalesce((SELECT jsonb_agg(e.id ORDER BY e.received_at,e.id) FROM public.autoruta_operation_evidence e
        WHERE e.act_id = act.id),'[]'::jsonb) AS evidence_ids,
      coalesce((SELECT jsonb_agg(c.line ORDER BY c.concept) FROM public.autoruta_return_charge c
        WHERE p_phase = 'return' AND c.id_devolucion = d.id_devolucion),'[]'::jsonb) AS charges
    FROM public.alquiler a JOIN public.reserva r USING (id_reserva)
    LEFT JOIN public.devolucion d USING (id_alquiler)
    LEFT JOIN public.autoruta_operation_act act ON act.id_alquiler = a.id_alquiler
      AND act.id_devolucion IS NOT DISTINCT FROM (CASE WHEN p_phase = 'delivery' THEN NULL ELSE d.id_devolucion END)
    WHERE (p_phase = 'delivery' AND a.id_sucursal = p_branch)
      OR (p_phase = 'return' AND d.id_sucursal_recepcion = p_branch)
    ORDER BY occurred_at DESC,id DESC OFFSET p_offset LIMIT p_limit
  ) item;
  RETURN result;
END;
$$;

-- Las proyecciones dependientes de sucursal pactada, revisión, extensiones y
-- orden de salida se delegan a la autoridad, sin inferir columnas de 05–07.
CREATE FUNCTION public.autoruta_read_rentals(
  p_actor integer,p_branch integer,p_active boolean,p_rental integer,p_offset integer,p_limit integer
) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
BEGIN
  PERFORM public.autoruta_operation_actor(p_actor,p_branch,ARRAY[2,5]);
  RETURN public.autoruta_operation_authority('read_rentals',p_actor,p_branch,NULL,p_rental,
    jsonb_build_object('active',p_active,'offset',p_offset,'limit',p_limit),NULL,clock_timestamp())->'records';
END;
$$;
CREATE FUNCTION public.autoruta_read_rental(p_actor integer,p_branch integer,p_rental integer)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
BEGIN
  PERFORM public.autoruta_operation_actor(p_actor,p_branch,ARRAY[2,5]);
  RETURN nullif(public.autoruta_operation_authority('read_rental',p_actor,p_branch,NULL,p_rental,
    '{}'::jsonb,NULL,clock_timestamp())->'record','null'::jsonb);
END;
$$;
CREATE FUNCTION public.autoruta_late_rentals(
  p_actor integer,p_branch integer,p_as_of timestamptz,p_offset integer,p_limit integer
) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
BEGIN
  PERFORM public.autoruta_operation_actor(p_actor,p_branch,ARRAY[2,5]);
  RETURN public.autoruta_operation_authority('late_rentals',p_actor,p_branch,NULL,NULL,
    jsonb_build_object('offset',p_offset,'limit',p_limit),NULL,p_as_of)->'records';
END;
$$;
CREATE FUNCTION public.autoruta_cleaning_tasks(p_actor integer,p_branch integer,p_offset integer,p_limit integer)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
BEGIN
  PERFORM public.autoruta_operation_actor(p_actor,p_branch,ARRAY[2,4]);
  RETURN public.autoruta_operation_authority('cleaning_queue',p_actor,p_branch,NULL,NULL,
    jsonb_build_object('offset',p_offset,'limit',p_limit),NULL,clock_timestamp())->'records';
END;
$$;
CREATE FUNCTION public.autoruta_delivery_candidates(
  p_actor integer,p_branch integer,p_reservation integer,p_offset integer,p_limit integer
) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
BEGIN
  PERFORM public.autoruta_operation_actor(p_actor,p_branch,ARRAY[2,5]);
  RETURN public.autoruta_operation_authority('delivery_candidates',p_actor,p_branch,p_reservation,NULL,
    jsonb_build_object('offset',p_offset,'limit',p_limit),NULL,clock_timestamp())->'records';
END;
$$;

CREATE FUNCTION public.autoruta_handover_context(
  p_actor integer,p_branch integer,p_action text,p_reservation integer,p_rental integer,p_context jsonb
) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
BEGIN
  IF p_action IS NULL OR p_action NOT IN ('customer_eligibility','rental_terms','payment_verification',
    'vehicle_fitness','return_policy','next_pickup','return_authorization','cleaning_fitness')
  THEN RAISE EXCEPTION USING ERRCODE = 'AD404'; END IF;
  PERFORM public.autoruta_operation_actor(p_actor,p_branch,
    CASE WHEN p_action = 'cleaning_fitness' THEN ARRAY[4]
      WHEN p_action IN ('return_policy','return_authorization') THEN ARRAY[5]
      ELSE ARRAY[2,5] END);
  RETURN nullif(public.autoruta_operation_authority(p_action,p_actor,p_branch,p_reservation,p_rental,
    p_context,NULL,clock_timestamp())->'value','null'::jsonb);
END;
$$;

CREATE FUNCTION public.autoruta_read_operation_evidence(
  p_actor integer,p_branch integer,p_phase text,p_preparation uuid,p_ids uuid[]
) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE result jsonb;
BEGIN
  PERFORM public.autoruta_operation_actor(p_actor,p_branch,ARRAY[5]);
  SELECT coalesce(jsonb_agg(jsonb_build_object('id',e.id,'preparation_id',p.id,'reservation_id',p.id_reserva,
    'rental_id',p.id_alquiler,'kind',e.kind,'sha256',e.sha256,'mime',e.mime,'size',e.byte_size,
    'received_at',e.received_at,'captured_at',e.captured_at,
    'status',CASE WHEN e.act_id IS NULL THEN 'provisional' ELSE 'confirmed' END,
    'contract_sha256',CASE WHEN p.phase = 'delivery' THEN e.fingerprint END,
    'act_sha256',CASE WHEN p.phase = 'return' THEN e.fingerprint END,
    'signer_customer_id',e.signer_customer_id,'signature_verified',e.signature_verified_at IS NOT NULL)), '[]'::jsonb)
  INTO result
  FROM public.autoruta_operation_preparation p JOIN public.autoruta_operation_evidence e ON e.preparation_id=p.id
  WHERE p.id=p_preparation AND p.phase=p_phase AND p.id_usuario=p_actor AND p.id_sucursal=p_branch
    AND e.id=ANY(p_ids) AND e.kind IN ('photo','signature');
  RETURN result;
END;
$$;

-- Extender los CHECK existentes mediante sus expresiones instaladas. El filtro
-- de valores de la bitácora se conserva: 08 usa estado_vehiculo y kilometraje_actual.
DO $$
DECLARE kinds text; identifiers text;
BEGIN
  SELECT pg_get_expr(conbin,conrelid) INTO STRICT kinds FROM pg_constraint
    WHERE conrelid = 'public.autoruta_audit_event'::regclass AND conname = 'autoruta_audit_event_entity_kind_check';
  SELECT pg_get_expr(conbin,conrelid) INTO STRICT identifiers FROM pg_constraint
    WHERE conrelid = 'public.autoruta_audit_event'::regclass AND conname = 'autoruta_audit_event_entity_id_check';
  ALTER TABLE public.autoruta_audit_event DROP CONSTRAINT autoruta_audit_event_entity_kind_check,
    DROP CONSTRAINT autoruta_audit_event_entity_id_check;
  EXECUTE format('ALTER TABLE public.autoruta_audit_event ADD CONSTRAINT autoruta_audit_event_entity_kind_check CHECK
    ((%s) OR entity_kind IN (''alquiler'',''contrato'',''devolucion'',''acta'',''cargo'',''tarea_limpieza''))',kinds);
  EXECUTE format('ALTER TABLE public.autoruta_audit_event ADD CONSTRAINT autoruta_audit_event_entity_id_check CHECK
    (CASE WHEN entity_kind IN (''acta'',''cargo'',''tarea_limpieza'') THEN entity_id ~ ''^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$''
    WHEN entity_kind IN (''alquiler'',''contrato'',''devolucion'') THEN entity_id ~ ''^[1-9][0-9]{0,9}$''
    ELSE (%s) END)',identifiers);
END;
$$;

DO $$
DECLARE signature text; name text;
BEGIN
  FOR name, signature IN SELECT p.proname, format('%I.%I(%s)',n.nspname,p.proname,pg_get_function_identity_arguments(p.oid))
  FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
  WHERE n.nspname = 'public' AND p.proname IN (
    'autoruta_operation_actor','autoruta_operation_authority','autoruta_save_operation_preparation',
    'autoruta_read_operation_preparation','autoruta_operation_replay','autoruta_operation_audit','autoruta_confirm_operation',
    'autoruta_cleaning_task_json','autoruta_operation_evidence_preflight','autoruta_register_operation_evidence',
    'autoruta_operation_evidence_access','autoruta_prepare_delivery','autoruta_prepare_return','autoruta_delivery_preparation',
    'autoruta_return_preparation','autoruta_delivery_receipt','autoruta_return_receipt','autoruta_cleaning_receipt',
    'autoruta_confirm_delivery','autoruta_confirm_return','autoruta_cleaning_task','autoruta_complete_cleaning',
    'autoruta_operation_history','autoruta_read_rentals','autoruta_read_rental','autoruta_late_rentals',
    'autoruta_cleaning_tasks','autoruta_delivery_candidates','autoruta_handover_context','autoruta_read_operation_evidence'
  )
  LOOP
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC, anon, authenticated, service_role',signature);
    IF name NOT IN ('autoruta_operation_actor','autoruta_operation_authority','autoruta_save_operation_preparation',
      'autoruta_read_operation_preparation','autoruta_operation_replay','autoruta_operation_audit',
      'autoruta_confirm_operation','autoruta_cleaning_task_json')
    THEN EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO service_role',signature); END IF;
  END LOOP;
END;
$$;
COMMIT;
