-- Propuesta. Depende del núcleo 10 y de las fuentes autorizadas indicadas en 11_integracion.md.
BEGIN;
DO $$ BEGIN RAISE EXCEPTION 'AutoRuta 11 bloqueada: faltan verificaciones PostgreSQL y fuentes de expedientes'; END $$;

ALTER TABLE public.incidente
  ADD COLUMN autoruta_branch integer REFERENCES public.sucursal(id_sucursal),
  ADD COLUMN autoruta_actor integer REFERENCES public.usuario(id_usuario),
  ADD COLUMN autoruta_reporter integer REFERENCES public.cliente(id_cliente),
  ADD COLUMN autoruta_customer_key uuid,
  ADD COLUMN autoruta_customer_intent text,
  ADD COLUMN autoruta_customer_result jsonb,
  ADD COLUMN autoruta_registered_at timestamptz,
  ADD COLUMN autoruta_effective_at timestamptz,
  ADD COLUMN autoruta_revision integer CHECK (autoruta_revision > 0),
  ADD COLUMN autoruta_state text CHECK (autoruta_state IN ('abierto','cerrado')),
  ADD COLUMN autoruta_maintenance integer REFERENCES public.mantenimiento(id_mantenimiento),
  ADD COLUMN autoruta_fine_reference text,
  ADD COLUMN autoruta_currency text CHECK (autoruta_currency ~ '^[A-Z]{3}$');
CREATE INDEX autoruta_incident_scope ON public.incidente(autoruta_branch,id_incidente);
CREATE INDEX autoruta_incident_rental ON public.incidente(id_alquiler,id_incidente);
CREATE INDEX autoruta_incident_vehicle ON public.incidente(id_vehiculo,id_incidente);
CREATE UNIQUE INDEX autoruta_incident_fine_identity ON public.incidente(id_vehiculo,autoruta_fine_reference)
  WHERE autoruta_fine_reference IS NOT NULL;
CREATE UNIQUE INDEX autoruta_incident_customer_intent ON public.incidente(autoruta_reporter,autoruta_customer_key)
  WHERE autoruta_customer_key IS NOT NULL;
ALTER TABLE public.incidente ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.incidente FROM PUBLIC,anon,authenticated,service_role;

CREATE TABLE public.autoruta_incident_followup (
  incident integer REFERENCES public.incidente(id_incidente),
  revision integer CHECK (revision > 0),
  actor integer NOT NULL REFERENCES public.usuario(id_usuario),
  recorded_at timestamptz NOT NULL DEFAULT statement_timestamp(),
  notes text NOT NULL CHECK (length(btrim(notes)) BETWEEN 1 AND 2000),
  PRIMARY KEY (incident,revision)
);

-- Fuente económica; el cobro y su asignación pertenecen a Finanzas.
CREATE TABLE public.autoruta_incident_charge (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  incident integer REFERENCES public.incidente(id_incidente) NOT NULL UNIQUE,
  rental integer REFERENCES public.alquiler(id_alquiler),
  authorization uuid UNIQUE,
  origin_id uuid UNIQUE,
  policy_revision text,
  charge_state text NOT NULL CHECK (charge_state IN ('pendiente','calculado','no_aplicable')),
  currency text CHECK (currency ~ '^[A-Z]{3}$'),
  amount numeric CHECK (amount >= 0 AND amount < 1000000000000000000 AND amount=trunc(amount,10)),
  CHECK ((charge_state='calculado')=(amount IS NOT NULL)),
  CHECK (charge_state='pendiente' OR (authorization IS NOT NULL AND policy_revision IS NOT NULL)),
  CHECK (charge_state<>'calculado' OR (rental IS NOT NULL AND currency IS NOT NULL AND origin_id IS NOT NULL))
);
CREATE TABLE public.autoruta_incident_evidence_record (
  id uuid PRIMARY KEY,
  incident integer NOT NULL REFERENCES public.incidente(id_incidente),
  bucket text NOT NULL CHECK (bucket ~ '^[a-z0-9][a-z0-9-]{0,62}$' AND bucket<>'vehiculos'),
  path text UNIQUE NOT NULL,
  mime text NOT NULL CHECK (mime IN ('image/jpeg','image/png','image/webp')),
  size integer NOT NULL CHECK (size BETWEEN 1 AND 5242880),
  sha256 text NOT NULL CHECK (sha256 ~ '^[a-f0-9]{64}$'),
  registered_at timestamptz NOT NULL DEFAULT statement_timestamp()
);
CREATE INDEX autoruta_incident_evidence_scope ON public.autoruta_incident_evidence_record(incident,id);
ALTER TABLE public.autoruta_incident_evidence_record ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.autoruta_incident_evidence_record FROM PUBLIC,anon,authenticated,service_role;
ALTER TABLE public.autoruta_incident_followup ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.autoruta_incident_charge ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.autoruta_incident_followup,public.autoruta_incident_charge FROM PUBLIC,anon,authenticated,service_role;

CREATE FUNCTION public.autoruta_incident_json(i public.incidente)
RETURNS jsonb LANGUAGE sql STABLE SET search_path='' AS $$
  SELECT (to_jsonb(i)-ARRAY['autoruta_fine_reference','autoruta_customer_key','autoruta_customer_intent','autoruta_customer_result'])
    ||jsonb_build_object('monto',(i).monto::text);
$$;

-- El consumidor interno de Finanzas debe comprobar el expediente y bloquear la fila
-- antes de asignar el origen único a un movimiento. Conserva el UUID en cada revisión.
CREATE FUNCTION public.autoruta_incident_financial_source(p_charge uuid,p_rental integer)
RETURNS jsonb LANGUAGE sql STABLE SET search_path='' AS $$
  SELECT jsonb_build_object('charge_id',c.id,'origin_id',c.origin_id,'incident_id',i.id_incidente,
    'rental_id',c.rental,'concept',i.tipo,'status',c.charge_state,'amount',c.amount::text,
    'currency',c.currency,'revision',i.autoruta_revision,'authorization_id',c.authorization,
    'policy_revision',c.policy_revision)
  FROM public.autoruta_incident_charge c JOIN public.incidente i ON i.id_incidente=c.incident
  WHERE c.id=p_charge AND c.rental=p_rental AND i.id_alquiler=p_rental;
$$;

CREATE FUNCTION public.autoruta_incident_operation(
  p_actor integer,p_branch integer,p_action text,p_record integer,p_offset integer,p_limit integer,p_data jsonb
) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE
  roles text[]; k uuid; intent jsonb; output jsonb; i public.incidente; v public.vehiculo; m public.mantenimiento;
  rental_id integer; vehicle_id integer; branch_of_rental integer; instant timestamptz; kind text; decision jsonb;
  approval uuid; amount numeric; incident_state text; settlement_state text; charge_currency text; actor_role text;
  repair_cost numeric; insurance_coverage numeric; lost_income numeric; administrative_charge numeric;
  financial_origin uuid;
  customer_report boolean := p_action='customer_incident';
BEGIN
  roles:=CASE
    WHEN p_action IN ('create_incident','customer_incident') THEN ARRAY['vendedor']
    WHEN p_action='create_fine' THEN ARRAY['administrador','cajero']
    WHEN p_action IN ('followup','determine_charge','resolve') THEN ARRAY['administrador']
    WHEN p_action='charges' THEN ARRAY['administrador','cajero']
    WHEN p_action='evidence' THEN ARRAY['administrador','vendedor']
    WHEN p_action IN ('incidents','incident','vehicle_incidents','rental_incidents') THEN
      ARRAY['administrador','mantenimiento','vendedor','cajero']
  END;
  IF roles IS NULL OR p_offset IS NULL OR p_offset<0 OR p_limit IS NULL OR p_limit NOT BETWEEN 1 AND 100
    OR jsonb_typeof(p_data) IS DISTINCT FROM 'object' THEN RAISE EXCEPTION USING ERRCODE='AM422'; END IF;
  IF customer_report THEN
    IF p_branch IS NOT NULL THEN RAISE EXCEPTION USING ERRCODE='AM422'; END IF;
    SELECT a.id_sucursal INTO p_branch FROM public.alquiler a JOIN public.reserva r USING(id_reserva)
      JOIN public.cliente c USING(id_cliente) JOIN auth.users u ON u.id=c.auth_user_id
      WHERE a.id_alquiler=(p_data->>'rental_id')::integer AND c.id_cliente=p_actor AND lower(c.estado)='activo'
        AND u.email_confirmed_at IS NOT NULL AND (u.banned_until IS NULL OR u.banned_until<=clock_timestamp())
        AND NOT public.autoruta_access_blocked(u.id)
        AND NOT EXISTS (SELECT 1 FROM public.usuario e WHERE e.auth_user_id=u.id);
    IF NOT FOUND THEN RAISE EXCEPTION USING ERRCODE='AM404'; END IF;
  ELSE
    PERFORM public.autoruta_workshop_incident_actor(p_actor,p_branch,roles);
    SELECT lower(btrim(r.nombre)) INTO actor_role FROM public.usuario u JOIN public.rol r USING(id_rol)
      WHERE u.id_usuario=p_actor;
  END IF;

  IF p_action IN ('incidents','vehicle_incidents','rental_incidents') THEN
    RETURN (SELECT coalesce(jsonb_agg(public.autoruta_incident_json(items) ORDER BY items.id_incidente DESC),'[]')
      FROM (SELECT h.* FROM public.incidente h WHERE h.autoruta_branch=p_branch
        AND (actor_role<>'cajero' OR h.tipo='multa')
        AND (actor_role<>'vendedor' OR h.autoruta_actor=p_actor)
        AND (p_action<>'vehicle_incidents' OR h.id_vehiculo=p_record)
        AND (p_action<>'rental_incidents' OR h.id_alquiler=p_record)
        ORDER BY h.id_incidente DESC OFFSET p_offset LIMIT p_limit) items);
  ELSIF p_action IN ('incident','charges','evidence') THEN
    SELECT * INTO i FROM public.incidente WHERE id_incidente=p_record AND autoruta_branch=p_branch
      AND (actor_role<>'cajero' OR tipo='multa')
      AND (actor_role<>'vendedor' OR autoruta_actor=p_actor);
    IF NOT FOUND THEN RAISE EXCEPTION USING ERRCODE='AM404'; END IF;
    IF p_action='incident' THEN
      RETURN public.autoruta_incident_json(i)||jsonb_build_object('followup',
        (SELECT coalesce(jsonb_agg(jsonb_build_object('notes',s.notes,'at',s.recorded_at) ORDER BY s.revision),'[]')
          FROM public.autoruta_incident_followup s WHERE s.incident=p_record AND actor_role='administrador'));
    ELSIF p_action='charges' THEN
      RETURN (SELECT coalesce(jsonb_agg(to_jsonb(c)-'amount'||jsonb_build_object('amount',c.amount::text)),'[]')
        FROM public.autoruta_incident_charge c WHERE c.incident=p_record);
    END IF;
    IF actor_role='cajero' THEN RAISE EXCEPTION USING ERRCODE='AM404'; END IF;
    RETURN (SELECT coalesce(jsonb_agg(to_jsonb(items) ORDER BY id),'[]') FROM (
      SELECT e.id,e.mime,e.size,e.registered_at FROM public.autoruta_incident_evidence_record e
      WHERE e.incident=p_record ORDER BY e.id OFFSET p_offset LIMIT p_limit
    ) items);
  END IF;

  IF p_action IN ('create_incident','customer_incident') THEN
    rental_id:=(p_data->>'rental_id')::integer;
    SELECT r.id_vehiculo INTO vehicle_id FROM public.alquiler a JOIN public.reserva r USING(id_reserva)
      WHERE a.id_alquiler=rental_id AND a.id_sucursal=p_branch;
  ELSIF p_action='create_fine' THEN
    vehicle_id:=(p_data->>'vehicle_id')::integer;
  ELSE
    SELECT id_vehiculo INTO vehicle_id FROM public.incidente WHERE id_incidente=p_record AND autoruta_branch=p_branch;
  END IF;
  SELECT * INTO v FROM public.vehiculo WHERE id_vehiculo=vehicle_id FOR UPDATE;
  IF NOT FOUND OR (p_action='create_fine' AND v.id_sucursal<>p_branch) THEN RAISE EXCEPTION USING ERRCODE='AM404'; END IF;
  PERFORM 1 FROM public.reserva WHERE id_vehiculo=vehicle_id ORDER BY id_reserva FOR UPDATE;
  PERFORM 1 FROM public.alquiler a JOIN public.reserva r USING(id_reserva)
    WHERE r.id_vehiculo=vehicle_id ORDER BY a.id_alquiler FOR UPDATE OF a;
  k:=(p_data->>'key')::uuid;
  IF k IS NULL THEN RAISE EXCEPTION USING ERRCODE='AM422'; END IF;
  intent:=jsonb_build_object('record',p_record,'request',p_data-'key');
  -- La clave de cliente usa su propio dominio de actor y no depende de un empleado ficticio.
  IF customer_report THEN
    PERFORM pg_advisory_xact_lock(hashtextextended(concat_ws(':','customer_incident',p_actor,p_branch,k),0));
    SELECT saved.autoruta_customer_result INTO output FROM public.incidente saved
      WHERE saved.autoruta_reporter=p_actor AND saved.autoruta_customer_key=k;
    IF FOUND THEN
      IF EXISTS (SELECT 1 FROM public.incidente saved WHERE saved.autoruta_reporter=p_actor AND saved.autoruta_customer_key=k
        AND saved.autoruta_customer_intent IS DISTINCT FROM encode(sha256(convert_to(intent::text,'UTF8')),'hex'))
      THEN RAISE EXCEPTION USING ERRCODE='AM410'; END IF;
      RETURN output;
    END IF;
  ELSE
    output:=public.autoruta_workshop_intent(p_actor,p_branch,'incident',p_action,k,intent);
  END IF;
  IF output IS NOT NULL THEN RETURN output; END IF;
  IF NOT customer_report THEN PERFORM public.autoruta_workshop_incident_actor(p_actor,p_branch,roles); END IF;

  IF p_action IN ('create_incident','customer_incident','create_fine') THEN
    instant:=(p_data->>'occurred_at')::timestamptz;
    IF instant IS NULL OR NOT isfinite(instant) OR instant>clock_timestamp() OR
      coalesce(length(btrim(p_data->>'description')),0) NOT BETWEEN 1 AND 2000
    THEN RAISE EXCEPTION USING ERRCODE='AM422'; END IF;
    IF p_action IN ('create_incident','customer_incident') THEN
      kind:=p_data->>'kind';
      IF (kind IN ('choque','pinchazo','pérdida de llaves','robo','batería','otros')) IS NOT TRUE OR
        coalesce(length(btrim(p_data->>'location')),0) NOT BETWEEN 1 AND 250
      THEN RAISE EXCEPTION USING ERRCODE='AM422'; END IF;
      IF NOT EXISTS (SELECT 1 FROM public.alquiler a JOIN public.reserva r USING(id_reserva)
        WHERE a.id_alquiler=rental_id AND a.id_sucursal=p_branch AND r.id_vehiculo=vehicle_id
          AND (NOT customer_report OR r.id_cliente=p_actor)
          AND a.fecha_alquiler AT TIME ZONE 'America/La_Paz'<=instant
          AND NOT EXISTS (SELECT 1 FROM public.devolucion d WHERE d.id_alquiler=a.id_alquiler
            AND d.fecha_devolucion AT TIME ZONE 'America/La_Paz'<=instant))
      THEN RAISE EXCEPTION USING ERRCODE='AM409'; END IF;
    ELSE
      kind:='multa';
      amount:=public.autoruta_workshop_amount(p_data->>'amount');
      charge_currency:=p_data->>'currency';
      IF amount IS NULL OR amount<=0 OR coalesce(charge_currency,'') !~ '^[A-Z]{3}$'
        OR coalesce(length(btrim(p_data->>'fine_reference')),0) NOT BETWEEN 1 AND 250
      THEN RAISE EXCEPTION USING ERRCODE='AM422'; END IF;
      -- La autoridad sólo devuelve un alquiler si reconstruye inequívocamente el intervalo real.
      IF to_regprocedure('public.autoruta_fine_rental_authoritative(integer,timestamptz)') IS NOT NULL THEN
        EXECUTE 'SELECT public.autoruta_fine_rental_authoritative($1,$2)' INTO rental_id USING vehicle_id,instant;
        IF rental_id IS NOT NULL THEN
          SELECT a.id_sucursal INTO branch_of_rental FROM public.alquiler a JOIN public.reserva r USING(id_reserva)
            WHERE a.id_alquiler=rental_id AND r.id_vehiculo=vehicle_id
              AND a.fecha_alquiler AT TIME ZONE 'America/La_Paz'<=instant
              AND NOT EXISTS (SELECT 1 FROM public.devolucion d WHERE d.id_alquiler=a.id_alquiler
                AND d.fecha_devolucion AT TIME ZONE 'America/La_Paz'<=instant);
          IF branch_of_rental IS DISTINCT FROM p_branch THEN rental_id:=NULL; END IF;
        END IF;
      END IF;
    END IF;
    INSERT INTO public.incidente(id_vehiculo,id_alquiler,tipo,fecha_hora,ubicacion,descripcion,monto,
      autoruta_branch,autoruta_actor,autoruta_registered_at,autoruta_effective_at,autoruta_revision,
      autoruta_state,autoruta_fine_reference,autoruta_currency,autoruta_reporter,autoruta_customer_key,autoruta_customer_intent)
    VALUES(vehicle_id,rental_id,kind,instant AT TIME ZONE 'America/La_Paz',p_data->>'location',p_data->>'description',amount,
      p_branch,CASE WHEN NOT customer_report THEN p_actor END,clock_timestamp(),instant,1,'abierto',
      CASE WHEN kind='multa' THEN btrim(p_data->>'fine_reference') END,charge_currency,
      CASE WHEN customer_report THEN p_actor END,CASE WHEN customer_report THEN k END,
      CASE WHEN customer_report THEN encode(sha256(convert_to(intent::text,'UTF8')),'hex') END) RETURNING * INTO i;
    INSERT INTO public.autoruta_incident_charge(incident,rental,charge_state,currency)
      VALUES(i.id_incidente,rental_id,'pendiente',charge_currency);
  ELSE
    IF p_action='followup' AND p_data->>'maintenance_id' IS NOT NULL THEN
      SELECT * INTO m FROM public.mantenimiento WHERE id_mantenimiento=(p_data->>'maintenance_id')::integer
        AND id_vehiculo=vehicle_id AND autoruta_branch=p_branch AND tipo_mantenimiento='correctivo' FOR KEY SHARE;
      IF NOT FOUND THEN RAISE EXCEPTION USING ERRCODE='AM409'; END IF;
    END IF;
    SELECT * INTO i FROM public.incidente WHERE id_incidente=p_record AND id_vehiculo=vehicle_id AND autoruta_branch=p_branch FOR UPDATE;
    IF NOT FOUND THEN RAISE EXCEPTION USING ERRCODE='AM404'; END IF;
    IF i.autoruta_revision IS DISTINCT FROM (p_data->>'revision')::integer THEN RAISE EXCEPTION USING ERRCODE='AM412'; END IF;
    IF i.autoruta_state IS DISTINCT FROM 'abierto' THEN RAISE EXCEPTION USING ERRCODE='AM409'; END IF;
    IF p_action='followup' THEN
      IF coalesce(length(btrim(p_data->>'notes')),0) NOT BETWEEN 1 AND 2000 THEN RAISE EXCEPTION USING ERRCODE='AM422'; END IF;
      IF m.id_mantenimiento IS NOT NULL AND i.autoruta_maintenance IS NOT NULL AND i.autoruta_maintenance<>m.id_mantenimiento
      THEN RAISE EXCEPTION USING ERRCODE='AM409'; END IF;
      INSERT INTO public.autoruta_incident_followup(incident,revision,actor,notes)
        VALUES(p_record,i.autoruta_revision+1,p_actor,p_data->>'notes');
    ELSIF p_action='determine_charge' THEN
      approval:=(p_data->>'authorization_id')::uuid;
      IF approval IS NULL OR to_regprocedure('public.autoruta_incident_charge_authoritative(integer,integer,integer,uuid)') IS NULL
      THEN RAISE EXCEPTION USING ERRCODE='AM503'; END IF;
      EXECUTE 'SELECT public.autoruta_incident_charge_authoritative($1,$2,$3,$4)'
        INTO decision USING p_actor,p_branch,p_record,approval;
      settlement_state:=decision->>'status';
      charge_currency:=decision->>'currency';
      financial_origin:=(decision->>'origin_id')::uuid;
      IF settlement_state='calculado' AND decision->'authorized'='true'::jsonb THEN
        IF i.tipo='multa' THEN
          administrative_charge:=public.autoruta_workshop_amount(decision->>'administrative_charge');
          amount:=i.monto+administrative_charge;
        ELSE
          repair_cost:=public.autoruta_workshop_amount(decision->>'repair_cost');
          IF decision->'exclusion_verified'='true'::jsonb AND
            decision->>'exclusion_reason' IN ('licencia_vencida','alcohol','conductor_no_registrado')
          THEN
            lost_income:=public.autoruta_workshop_amount(decision->>'lost_income');
            amount:=repair_cost+lost_income;
          ELSIF decision->'exclusion_verified'='false'::jsonb THEN
            insurance_coverage:=public.autoruta_workshop_amount(decision->>'insurance_coverage');
            IF insurance_coverage<=repair_cost THEN amount:=repair_cost-insurance_coverage; END IF;
          END IF;
        END IF;
      END IF;
      IF decision->'authorized' IS DISTINCT FROM 'true'::jsonb OR
        (decision->>'revision')::integer IS DISTINCT FROM i.autoruta_revision
        OR nullif(decision->>'policy_revision','') IS NULL
        OR (settlement_state IN ('calculado','no_aplicable')) IS NOT TRUE
        OR (settlement_state='calculado' AND (amount IS NULL OR amount>=1000000000000000000 OR i.id_alquiler IS NULL
          OR financial_origin IS NULL
          OR coalesce(charge_currency,'') !~ '^[A-Z]{3}$'
          OR (i.tipo='multa' AND (amount<i.monto OR charge_currency<>i.autoruta_currency))))
        OR (settlement_state='no_aplicable' AND (amount IS NOT NULL OR i.tipo='multa'))
      THEN RAISE EXCEPTION USING ERRCODE='AM503'; END IF;
      UPDATE public.autoruta_incident_charge SET authorization=approval,origin_id=financial_origin,policy_revision=decision->>'policy_revision',
        charge_state=settlement_state,amount=amount,currency=charge_currency,rental=i.id_alquiler
        WHERE incident=p_record AND charge_state='pendiente';
      IF NOT FOUND THEN RAISE EXCEPTION USING ERRCODE='AM409'; END IF;
    ELSE
      IF NOT EXISTS (SELECT 1 FROM public.autoruta_incident_followup WHERE incident=p_record)
        OR NOT EXISTS (SELECT 1 FROM public.autoruta_incident_charge WHERE incident=p_record AND charge_state<>'pendiente')
      THEN RAISE EXCEPTION USING ERRCODE='AM409'; END IF;
      incident_state:='cerrado';
    END IF;
    UPDATE public.incidente SET autoruta_state=coalesce(incident_state,autoruta_state),autoruta_revision=autoruta_revision+1,
      autoruta_maintenance=coalesce(m.id_mantenimiento,autoruta_maintenance) WHERE id_incidente=p_record RETURNING * INTO i;
  END IF;
  output:=public.autoruta_incident_json(i);
  PERFORM public.autoruta_append_audit(jsonb_build_object('module','incident','action',p_action,
    'result','success','actor_kind',CASE WHEN customer_report THEN 'cliente' ELSE 'empleado' END,
    'actor_id',p_actor,'entity_kind','incidente','entity_id',i.id_incidente::text,
    'after',jsonb_build_object('id_sucursal',p_branch,'incident_state',i.autoruta_state,
      'operational_revision',i.autoruta_revision)));
  IF customer_report THEN
    UPDATE public.incidente SET autoruta_customer_result=output WHERE id_incidente=i.id_incidente;
  ELSE
    INSERT INTO public.autoruta_workshop_incident_intent VALUES(p_actor,p_branch,'incident',p_action,k,intent,output);
  END IF;
  RETURN output;
EXCEPTION WHEN unique_violation THEN
  RAISE EXCEPTION USING ERRCODE='AM409';
END $$;

REVOKE ALL ON FUNCTION public.autoruta_incident_json(public.incidente),
  public.autoruta_incident_financial_source(uuid,integer),
  public.autoruta_incident_operation(integer,integer,text,integer,integer,integer,jsonb)
  FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.autoruta_incident_operation(integer,integer,text,integer,integer,integer,jsonb) TO service_role;

CREATE FUNCTION public.autoruta_incident_finance_read(p_actor integer,p_branch integer,p_rental integer)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
BEGIN
  PERFORM public.autoruta_workshop_incident_actor(p_actor,p_branch,ARRAY['administrador','cajero']);
  IF NOT EXISTS (SELECT 1 FROM public.alquiler WHERE id_alquiler=p_rental AND id_sucursal=p_branch)
  THEN RAISE EXCEPTION USING ERRCODE='AM404'; END IF;
  RETURN (SELECT coalesce(jsonb_agg(public.autoruta_incident_financial_source(c.id,p_rental) ORDER BY c.id),'[]')
    FROM public.autoruta_incident_charge c JOIN public.incidente i ON i.id_incidente=c.incident
    WHERE c.rental=p_rental AND i.id_alquiler=p_rental AND i.autoruta_branch=p_branch);
END $$;
REVOKE ALL ON FUNCTION public.autoruta_incident_finance_read(integer,integer,integer)
  FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.autoruta_incident_finance_read(integer,integer,integer) TO service_role;

CREATE FUNCTION public.autoruta_incident_evidence(
  p_actor integer,p_branch integer,p_incident integer,p_id uuid,p_action text,p_data jsonb
) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE i public.incidente; e public.autoruta_incident_evidence_record; customer boolean := p_branch IS NULL;
BEGIN
  IF p_action IS NULL OR p_action NOT IN ('preflight','register','access') OR p_id IS NULL
  THEN RAISE EXCEPTION USING ERRCODE='AM422'; END IF;
  IF p_action='register' THEN
    PERFORM 1 FROM public.vehiculo v JOIN public.incidente j USING(id_vehiculo)
      WHERE j.id_incidente=p_incident FOR UPDATE OF v;
    PERFORM 1 FROM public.reserva r JOIN public.incidente j USING(id_vehiculo)
      WHERE j.id_incidente=p_incident ORDER BY r.id_reserva FOR UPDATE OF r;
    PERFORM 1 FROM public.alquiler a JOIN public.reserva r USING(id_reserva)
      JOIN public.incidente j USING(id_vehiculo) WHERE j.id_incidente=p_incident
      ORDER BY a.id_alquiler FOR UPDATE OF a;
    SELECT * INTO i FROM public.incidente WHERE id_incidente=p_incident FOR UPDATE;
  ELSE
    SELECT * INTO i FROM public.incidente WHERE id_incidente=p_incident;
  END IF;
  IF NOT FOUND OR i.autoruta_branch IS NULL THEN RAISE EXCEPTION USING ERRCODE='AM404'; END IF;
  IF customer THEN
    IF p_action='access' OR i.autoruta_reporter IS DISTINCT FROM p_actor OR NOT EXISTS (
      SELECT 1 FROM public.cliente c JOIN auth.users a ON a.id=c.auth_user_id
      WHERE c.id_cliente=p_actor AND lower(c.estado)='activo' AND a.email_confirmed_at IS NOT NULL
        AND (a.banned_until IS NULL OR a.banned_until<=clock_timestamp())
        AND NOT public.autoruta_access_blocked(a.id)
        AND NOT EXISTS(SELECT 1 FROM public.usuario u WHERE u.auth_user_id=a.id)
    ) THEN RAISE EXCEPTION USING ERRCODE='AM404'; END IF;
  ELSE
    IF i.autoruta_branch<>p_branch THEN RAISE EXCEPTION USING ERRCODE='AM404'; END IF;
    PERFORM public.autoruta_workshop_incident_actor(p_actor,p_branch,CASE WHEN p_action='access'
      THEN ARRAY['administrador','vendedor'] ELSE ARRAY['vendedor'] END);
    IF EXISTS (SELECT 1 FROM public.usuario u JOIN public.rol r USING(id_rol)
      WHERE u.id_usuario=p_actor AND lower(btrim(r.nombre))='vendedor')
      AND i.autoruta_actor IS DISTINCT FROM p_actor THEN RAISE EXCEPTION USING ERRCODE='AM404'; END IF;
  END IF;
  SELECT * INTO e FROM public.autoruta_incident_evidence_record WHERE id=p_id AND incident=p_incident;
  IF p_action='access' THEN
    IF NOT FOUND THEN RAISE EXCEPTION USING ERRCODE='AM404'; END IF;
    RETURN jsonb_build_object('bucket',e.bucket,'path',e.path);
  END IF;
  IF e.id IS NOT NULL THEN
    IF e.sha256 IS DISTINCT FROM p_data->>'sha256' OR e.mime IS DISTINCT FROM p_data->>'mime'
      OR e.bucket IS DISTINCT FROM p_data->>'bucket' OR e.size IS DISTINCT FROM (p_data->>'size')::integer
    THEN RAISE EXCEPTION USING ERRCODE='AM410'; END IF;
    IF p_action='register' THEN
      -- El segundo intento ya escribió un objeto propio. Solicitar compensación de ese objeto.
      RAISE EXCEPTION USING ERRCODE='AM410';
    END IF;
    RETURN to_jsonb('registered'::text);
  END IF;
  IF i.autoruta_state<>'abierto' THEN RAISE EXCEPTION USING ERRCODE='AM409'; END IF;
  IF p_action='preflight' THEN RETURN to_jsonb('allowed'::text); END IF;
  IF coalesce(p_data->>'path','') !~ ('^incident/'||p_incident||'/[a-f0-9]{32}[.](jpg|png|webp)$')
  THEN RAISE EXCEPTION USING ERRCODE='AM422'; END IF;
  INSERT INTO public.autoruta_incident_evidence_record(id,incident,bucket,path,mime,size,sha256)
    VALUES(p_id,p_incident,p_data->>'bucket',p_data->>'path',p_data->>'mime',(p_data->>'size')::integer,p_data->>'sha256');
  PERFORM public.autoruta_append_audit(jsonb_build_object('module','incident','action','attach_evidence','result','success',
    'actor_kind',CASE WHEN customer THEN 'cliente' ELSE 'empleado' END,'actor_id',p_actor,
    'entity_kind','incidente','entity_id',p_incident::text,'after',jsonb_build_object('id_sucursal',i.autoruta_branch)));
  RETURN to_jsonb(p_id::text);
END $$;
REVOKE ALL ON FUNCTION public.autoruta_incident_evidence(integer,integer,integer,uuid,text,jsonb)
  FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.autoruta_incident_evidence(integer,integer,integer,uuid,text,jsonb) TO service_role;
COMMIT;
