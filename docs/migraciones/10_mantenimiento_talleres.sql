-- Propuesta. Ejecutar únicamente tras verificar contratos y esquema en PostgreSQL aislado.
BEGIN;
DO $$ BEGIN RAISE EXCEPTION 'AutoRuta 10 bloqueada: faltan verificaciones PostgreSQL y fuentes operativas'; END $$;

ALTER TABLE public.taller ADD COLUMN autoruta_branch integer REFERENCES public.sucursal(id_sucursal),
  ADD COLUMN autoruta_revision integer CHECK (autoruta_revision > 0);
ALTER TABLE public.mantenimiento
  ADD COLUMN autoruta_branch integer REFERENCES public.sucursal(id_sucursal),
  ADD COLUMN autoruta_actor integer REFERENCES public.usuario(id_usuario),
  ADD COLUMN autoruta_revision integer CHECK (autoruta_revision > 0),
  ADD COLUMN autoruta_urgent boolean,
  ADD COLUMN autoruta_description text,
  ADD COLUMN autoruta_target_mileage integer CHECK (autoruta_target_mileage >= 0),
  ADD COLUMN autoruta_started_at timestamptz,
  ADD COLUMN autoruta_completed_at timestamptz,
  ADD COLUMN autoruta_expected_exit date,
  ADD COLUMN autoruta_authorization uuid,
  ADD COLUMN autoruta_exit_mileage integer CHECK (autoruta_exit_mileage >= 0),
  ADD COLUMN autoruta_result text,
  ADD COLUMN autoruta_currency text CHECK (autoruta_currency ~ '^[A-Z]{3}$'),
  ADD CONSTRAINT autoruta_maintenance_timeline CHECK (
    autoruta_completed_at IS NULL OR (autoruta_started_at IS NOT NULL AND autoruta_completed_at >= autoruta_started_at)
  );

CREATE INDEX autoruta_maintenance_vehicle ON public.mantenimiento(id_vehiculo,id_mantenimiento);
CREATE INDEX autoruta_maintenance_branch ON public.mantenimiento(autoruta_branch,fecha_programada,id_mantenimiento);
CREATE UNIQUE INDEX autoruta_maintenance_open ON public.mantenimiento(id_vehiculo)
  WHERE autoruta_started_at IS NOT NULL AND autoruta_completed_at IS NULL;
CREATE INDEX autoruta_workshop_scope ON public.taller(autoruta_branch,id_taller);
ALTER TABLE public.taller ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.mantenimiento ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.taller,public.mantenimiento FROM PUBLIC,anon,authenticated,service_role;

-- Las transiciones anteriores comparten el bloqueo de la fila de vehículo.
CREATE FUNCTION public.autoruta_vehicle_maintenance_guard()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
BEGIN
  IF NEW.estado IN ('alquilado','disponible') AND OLD.estado IS DISTINCT FROM NEW.estado AND (
    (NEW.estado='alquilado' AND OLD.estado='en taller') OR EXISTS (
      SELECT 1 FROM public.mantenimiento m WHERE m.id_vehiculo=NEW.id_vehiculo
        AND m.autoruta_urgent AND m.autoruta_completed_at IS NULL
    )
  ) THEN RAISE EXCEPTION USING ERRCODE='AM409'; END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER autoruta_vehicle_maintenance_guard BEFORE UPDATE OF estado ON public.vehiculo
  FOR EACH ROW EXECUTE FUNCTION public.autoruta_vehicle_maintenance_guard();
REVOKE ALL ON FUNCTION public.autoruta_vehicle_maintenance_guard() FROM PUBLIC,anon,authenticated,service_role;

CREATE TABLE public.autoruta_workshop_incident_intent (
  actor integer NOT NULL REFERENCES public.usuario(id_usuario),
  branch integer NOT NULL REFERENCES public.sucursal(id_sucursal),
  domain text NOT NULL CHECK (domain IN ('maintenance','incident')),
  action text NOT NULL,
  key uuid NOT NULL,
  intention jsonb NOT NULL,
  result jsonb NOT NULL,
  PRIMARY KEY (actor,branch,domain,action,key)
);
ALTER TABLE public.autoruta_workshop_incident_intent ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.autoruta_workshop_incident_intent FROM PUBLIC, anon, authenticated, service_role;

CREATE TABLE public.autoruta_maintenance_affected_reservation (
  maintenance_id integer REFERENCES public.mantenimiento(id_mantenimiento),
  reservation_id integer REFERENCES public.reserva(id_reserva),
  PRIMARY KEY (maintenance_id,reservation_id)
);
ALTER TABLE public.autoruta_maintenance_affected_reservation ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.autoruta_maintenance_affected_reservation FROM PUBLIC, anon, authenticated, service_role;

CREATE TABLE public.autoruta_workshop_part (
  id integer GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  branch integer NOT NULL REFERENCES public.sucursal(id_sucursal),
  name text NOT NULL CHECK (length(btrim(name)) BETWEEN 1 AND 250),
  quantity integer NOT NULL CHECK (quantity>=0),
  minimum integer NOT NULL CHECK (minimum>=0),
  revision integer NOT NULL DEFAULT 1 CHECK (revision>0)
);
CREATE UNIQUE INDEX autoruta_workshop_part_name ON public.autoruta_workshop_part(branch,lower(btrim(name)));
ALTER TABLE public.autoruta_workshop_part ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.autoruta_workshop_part FROM PUBLIC,anon,authenticated,service_role;
REVOKE ALL ON SEQUENCE public.autoruta_workshop_part_id_seq FROM PUBLIC,anon,authenticated,service_role;

-- Conservar las entidades instaladas de 01–09.
DO $$
DECLARE previous_rule text;
BEGIN
  SELECT pg_get_expr(conbin,conrelid) INTO STRICT previous_rule
  FROM pg_constraint WHERE conrelid='public.autoruta_audit_event'::regclass
    AND conname='autoruta_audit_event_entity_kind_check';
  ALTER TABLE public.autoruta_audit_event DROP CONSTRAINT autoruta_audit_event_entity_kind_check;
  EXECUTE format('ALTER TABLE public.autoruta_audit_event ADD CONSTRAINT autoruta_audit_event_entity_kind_check
    CHECK ((%s) OR entity_kind IN (''taller'',''mantenimiento'',''incidente'',''repuesto''))',previous_rule);
END $$;

ALTER FUNCTION public.autoruta_audit_allowed_values(jsonb) RENAME TO autoruta_audit_values_before_workshop;
CREATE FUNCTION public.autoruta_audit_allowed_values(p_data jsonb)
RETURNS jsonb LANGUAGE sql IMMUTABLE SET search_path='' AS $$
  SELECT nullif(coalesce(public.autoruta_audit_values_before_workshop(p_data),'{}'::jsonb)||
    jsonb_strip_nulls(jsonb_build_object(
      'incident_state',CASE WHEN p_data->>'incident_state' IN ('abierto','cerrado') THEN p_data->>'incident_state' END,
      'operational_revision',CASE WHEN p_data->>'operational_revision' ~ '^[1-9][0-9]{0,9}$'
        THEN p_data->'operational_revision' END
    )),'{}'::jsonb);
$$;
REVOKE ALL ON FUNCTION public.autoruta_audit_allowed_values(jsonb),public.autoruta_audit_values_before_workshop(jsonb)
  FROM PUBLIC,anon,authenticated,service_role;
DO $$ BEGIN EXECUTE pg_get_functiondef('public.autoruta_append_audit(jsonb,uuid)'::regprocedure); END $$;

CREATE FUNCTION public.autoruta_workshop_incident_actor(p_actor integer,p_branch integer,p_roles text[])
RETURNS void LANGUAGE plpgsql SET search_path='' AS $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM public.usuario u JOIN public.rol r USING(id_rol) JOIN auth.users a ON a.id=u.auth_user_id
    WHERE u.id_usuario=p_actor AND u.id_sucursal=p_branch AND lower(btrim(r.nombre))=ANY(p_roles)
      AND lower(u.estado)='activo' AND a.email_confirmed_at IS NOT NULL
      AND (a.banned_until IS NULL OR a.banned_until<=clock_timestamp())
      AND (u.bloqueado_hasta IS NULL OR u.bloqueado_hasta<=clock_timestamp())
      AND NOT public.autoruta_access_blocked(a.id)
      AND NOT EXISTS (SELECT 1 FROM public.cliente c WHERE c.auth_user_id=a.id)
  ) THEN RAISE EXCEPTION USING ERRCODE='AM404'; END IF;
END $$;

CREATE FUNCTION public.autoruta_workshop_intent(
  p_actor integer,p_branch integer,p_domain text,p_action text,p_key uuid,p_intention jsonb
) RETURNS jsonb LANGUAGE plpgsql SET search_path='' AS $$
DECLARE saved public.autoruta_workshop_incident_intent;
BEGIN
  IF p_key IS NULL THEN RAISE EXCEPTION USING ERRCODE='AM422'; END IF;
  PERFORM pg_advisory_xact_lock(hashtextextended(concat_ws(':',p_actor,p_branch,p_domain,p_action,p_key),0));
  SELECT * INTO saved FROM public.autoruta_workshop_incident_intent
    WHERE (actor,branch,domain,action,key)=(p_actor,p_branch,p_domain,p_action,p_key);
  IF NOT FOUND THEN RETURN NULL; END IF;
  IF saved.intention IS DISTINCT FROM p_intention THEN RAISE EXCEPTION USING ERRCODE='AM410'; END IF;
  RETURN saved.result;
END $$;

CREATE FUNCTION public.autoruta_workshop_amount(p_value text)
RETURNS numeric LANGUAGE plpgsql IMMUTABLE SET search_path='' AS $$
BEGIN
  IF p_value IS NULL THEN RETURN NULL; END IF;
  IF p_value !~ '^[0-9]{1,18}([.][0-9]{1,10})?$' THEN RAISE EXCEPTION USING ERRCODE='AM422'; END IF;
  RETURN p_value::numeric;
END $$;

CREATE FUNCTION public.autoruta_maintenance_json(m public.mantenimiento)
RETURNS jsonb LANGUAGE sql STABLE SET search_path='' AS $$
  SELECT to_jsonb(m)||jsonb_build_object('costo_estimado',(m).costo_estimado::text,'costo_total',(m).costo_total::text,
    'estado_mantenimiento',CASE
      WHEN (m).autoruta_revision IS NULL THEN NULL
      WHEN (m).autoruta_completed_at IS NOT NULL THEN 'realizado'
      WHEN (m).fecha_programada < (statement_timestamp() AT TIME ZONE 'America/La_Paz')::date OR
        (m).autoruta_target_mileage < (SELECT kilometraje_actual FROM public.vehiculo WHERE id_vehiculo=(m).id_vehiculo)
        THEN 'vencido'
      ELSE 'programado' END);
$$;

-- Fuente común. Una fuente ausente produce NULL, incluso si hay otros motivos conocidos.
CREATE FUNCTION public.autoruta_vehicle_workshop_checks(p_vehicle integer)
RETURNS jsonb LANGUAGE plpgsql SET search_path='' AS $$
DECLARE v public.vehiculo; extra jsonb; inspection date; cleaning_pending boolean;
BEGIN
  SELECT * INTO STRICT v FROM public.vehiculo WHERE id_vehiculo=p_vehicle;
  IF to_regprocedure('public.autoruta_vehicle_fitness_authoritative(integer)') IS NOT NULL THEN
    EXECUTE 'SELECT public.autoruta_vehicle_fitness_authoritative($1)' INTO extra USING p_vehicle;
  END IF;
  SELECT d.fecha_vencimiento INTO inspection FROM public.autoruta_documento_vehicular d
    WHERE d.id_vehiculo=p_vehicle AND d.tipo='revision_tecnica'
    ORDER BY d.creado_en DESC,d.id_documento DESC LIMIT 1;
  IF to_regclass('public.autoruta_cleaning_task') IS NOT NULL THEN
    EXECUTE 'SELECT EXISTS (SELECT 1 FROM public.autoruta_cleaning_task
      WHERE id_vehiculo=$1 AND completed_at IS NULL)' INTO cleaning_pending USING p_vehicle;
  END IF;
  RETURN jsonb_build_object(
    'fuera_de_taller',v.estado<>'en taller',
    'sin_mantenimiento_urgente',CASE
      WHEN EXISTS (SELECT 1 FROM public.mantenimiento WHERE id_vehiculo=p_vehicle
        AND autoruta_urgent AND autoruta_completed_at IS NULL) THEN false
      WHEN EXISTS (SELECT 1 FROM public.mantenimiento WHERE id_vehiculo=p_vehicle
        AND autoruta_urgent IS NULL) THEN NULL ELSE true END,
    'seguro_obligatorio',CASE WHEN jsonb_typeof(extra->'seguro_obligatorio')='boolean' THEN extra->'seguro_obligatorio' END,
    'revision_tecnica',inspection >= (statement_timestamp() AT TIME ZONE 'America/La_Paz')::date,
    'sin_alquiler_abierto',CASE WHEN v.estado='alquilado' OR EXISTS (
      SELECT 1 FROM public.alquiler a JOIN public.reserva r USING(id_reserva)
      WHERE r.id_vehiculo=p_vehicle AND NOT EXISTS (
        SELECT 1 FROM public.devolucion d WHERE d.id_alquiler=a.id_alquiler)
    ) THEN 'false'::jsonb WHEN jsonb_typeof(extra->'sin_alquiler_abierto')='boolean' THEN extra->'sin_alquiler_abierto' END,
    'sin_traslado_incompatible',CASE WHEN v.estado IN ('en traslado','en_traslado') OR EXISTS (
      SELECT 1 FROM public.traslado t WHERE t.id_vehiculo=p_vehicle AND t.estado='en_traslado'
    ) THEN 'false'::jsonb WHEN jsonb_typeof(extra->'sin_traslado_incompatible')='boolean' THEN extra->'sin_traslado_incompatible' END,
    'sin_limpieza_pendiente',CASE WHEN v.estado='en limpieza' OR cleaning_pending THEN 'false'::jsonb
      WHEN jsonb_typeof(extra->'sin_limpieza_pendiente')='boolean' THEN extra->'sin_limpieza_pendiente' END,
    'sin_incidente_incompatible',CASE WHEN jsonb_typeof(extra->'sin_incidente_incompatible')='boolean' THEN extra->'sin_incidente_incompatible' END
  );
END $$;

CREATE FUNCTION public.autoruta_maintenance_operation(
  p_actor integer,p_branch integer,p_action text,p_record integer,p_offset integer,p_limit integer,p_data jsonb
) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE
  roles text[]; k uuid; intent jsonb; output jsonb; previous jsonb; checks jsonb; decision jsonb; subject_id integer;
  vehicle_id integer; v public.vehiculo; w public.taller; m public.mantenimiento; entity text;
  cost_amount numeric; observed_mileage integer; approval uuid; part public.autoruta_workshop_part; units integer;
  last_oil_mileage integer;
BEGIN
  roles := CASE
    WHEN p_action IN ('create_workshop','update_workshop') THEN ARRAY['administrador']
    WHEN p_action IN ('create_maintenance','update_maintenance','start','complete','release','create_part','use_part')
      THEN ARRAY['mantenimiento']
    WHEN p_action='fitness' THEN ARRAY['administrador','mantenimiento','entrega y recepción']
    WHEN p_action IN ('workshops','workshop','maintenances','maintenance','vehicle_history','parts','oil_service')
      THEN ARRAY['administrador','mantenimiento']
  END;
  IF roles IS NULL OR p_offset IS NULL OR p_offset<0 OR p_limit IS NULL OR p_limit NOT BETWEEN 1 AND 100
    OR jsonb_typeof(p_data) IS DISTINCT FROM 'object' THEN RAISE EXCEPTION USING ERRCODE='AM422'; END IF;
  PERFORM public.autoruta_workshop_incident_actor(p_actor,p_branch,roles);

  IF p_action='parts' THEN
    RETURN (SELECT coalesce(jsonb_agg(to_jsonb(items)||jsonb_build_object('below_minimum',items.quantity<items.minimum)
      ORDER BY items.id),'[]') FROM (SELECT * FROM public.autoruta_workshop_part
      WHERE branch=p_branch ORDER BY id OFFSET p_offset LIMIT p_limit) items);
  ELSIF p_action='workshops' THEN
    RETURN (SELECT coalesce(jsonb_agg(to_jsonb(items) ORDER BY items.id_taller),'[]') FROM (
      SELECT * FROM public.taller WHERE (autoruta_branch=p_branch OR autoruta_branch IS NULL)
        AND position(lower(coalesce(p_data->>'q','')) in lower(nombre))>0
      ORDER BY id_taller OFFSET p_offset LIMIT p_limit
    ) items);
  ELSIF p_action='workshop' THEN
    SELECT to_jsonb(t) INTO output FROM public.taller t
      WHERE id_taller=p_record AND (autoruta_branch=p_branch OR autoruta_branch IS NULL);
    IF NOT FOUND THEN RAISE EXCEPTION USING ERRCODE='AM404'; END IF;
    RETURN output;
  ELSIF p_action IN ('maintenances','maintenance','vehicle_history') THEN
    IF p_action='vehicle_history' AND NOT EXISTS (SELECT 1 FROM public.vehiculo WHERE id_vehiculo=p_record AND id_sucursal=p_branch)
    THEN RAISE EXCEPTION USING ERRCODE='AM404'; END IF;
    IF p_action='maintenance' THEN
      SELECT public.autoruta_maintenance_json(h) INTO output FROM public.mantenimiento h
        JOIN public.vehiculo v0 USING(id_vehiculo)
        WHERE h.id_mantenimiento=p_record AND coalesce(h.autoruta_branch,v0.id_sucursal)=p_branch;
      IF NOT FOUND THEN RAISE EXCEPTION USING ERRCODE='AM404'; END IF;
      RETURN output;
    END IF;
    RETURN (SELECT coalesce(jsonb_agg(public.autoruta_maintenance_json(items) ORDER BY items.id_mantenimiento DESC),'[]')
      FROM (SELECT h.* FROM public.mantenimiento h JOIN public.vehiculo v0 USING(id_vehiculo)
        WHERE coalesce(h.autoruta_branch,v0.id_sucursal)=p_branch
          AND (p_action='maintenances' OR h.id_vehiculo=p_record)
        ORDER BY h.id_mantenimiento DESC OFFSET p_offset LIMIT p_limit) items);
  ELSIF p_action='oil_service' THEN
    SELECT * INTO v FROM public.vehiculo WHERE id_vehiculo=p_record AND id_sucursal=p_branch;
    IF NOT FOUND THEN RAISE EXCEPTION USING ERRCODE='AM404'; END IF;
    IF to_regprocedure('public.autoruta_verified_oil_service(integer)') IS NOT NULL THEN
      EXECUTE 'SELECT public.autoruta_verified_oil_service($1)' INTO last_oil_mileage USING p_record;
    END IF;
    IF last_oil_mileage IS NULL OR last_oil_mileage<0 OR last_oil_mileage>v.kilometraje_actual THEN
      RETURN jsonb_build_object('next_mileage',NULL,'alert',NULL);
    END IF;
    RETURN jsonb_build_object('next_mileage',last_oil_mileage::bigint+5000,'alert',v.kilometraje_actual-last_oil_mileage>=4500);
  ELSIF p_action='fitness' THEN
    IF NOT EXISTS (SELECT 1 FROM public.vehiculo WHERE id_vehiculo=p_record AND id_sucursal=p_branch)
    THEN RAISE EXCEPTION USING ERRCODE='AM404'; END IF;
    RETURN public.autoruta_vehicle_workshop_checks(p_record);
  END IF;

  IF p_action IN ('create_part','use_part') THEN
    entity:='repuesto';
  ELSIF p_action IN ('create_workshop','update_workshop') THEN
    entity:='taller';
  ELSE
    entity:='mantenimiento';
    IF p_action='create_maintenance' THEN
      vehicle_id := (p_data->>'vehicle_id')::integer;
    ELSE
      SELECT id_vehiculo INTO vehicle_id FROM public.mantenimiento WHERE id_mantenimiento=p_record;
    END IF;
    SELECT * INTO v FROM public.vehiculo WHERE id_vehiculo=vehicle_id AND id_sucursal=p_branch FOR UPDATE;
    IF NOT FOUND THEN RAISE EXCEPTION USING ERRCODE='AM404'; END IF;
    PERFORM 1 FROM public.reserva WHERE id_vehiculo=vehicle_id ORDER BY id_reserva FOR UPDATE;
    PERFORM 1 FROM public.alquiler a JOIN public.reserva r USING(id_reserva)
      WHERE r.id_vehiculo=vehicle_id ORDER BY a.id_alquiler FOR UPDATE OF a;
  END IF;

  k := (p_data->>'key')::uuid;
  intent := jsonb_build_object('record',p_record,'request',p_data-'key');
  output := public.autoruta_workshop_intent(p_actor,p_branch,'maintenance',p_action,k,intent);
  IF output IS NOT NULL THEN RETURN output; END IF;
  PERFORM public.autoruta_workshop_incident_actor(p_actor,p_branch,roles);

  IF entity='repuesto' THEN
    units:=(p_data->>'quantity')::integer;
    IF p_action='create_part' THEN
      INSERT INTO public.autoruta_workshop_part(branch,name,quantity,minimum)
        VALUES(p_branch,btrim(p_data->>'name'),units,(p_data->>'minimum')::integer) RETURNING * INTO part;
    ELSE
      IF units IS NULL OR units<=0 THEN RAISE EXCEPTION USING ERRCODE='AM422'; END IF;
      SELECT * INTO part FROM public.autoruta_workshop_part WHERE id=p_record AND branch=p_branch FOR UPDATE;
      IF NOT FOUND THEN RAISE EXCEPTION USING ERRCODE='AM404'; END IF;
      IF part.revision IS DISTINCT FROM (p_data->>'revision')::integer THEN RAISE EXCEPTION USING ERRCODE='AM412'; END IF;
      IF units>part.quantity THEN RAISE EXCEPTION USING ERRCODE='AM409'; END IF;
      UPDATE public.autoruta_workshop_part SET quantity=quantity-units,revision=revision+1
        WHERE id=p_record RETURNING * INTO part;
    END IF;
    output:=to_jsonb(part)||jsonb_build_object('below_minimum',part.quantity<part.minimum);
    subject_id:=part.id;
  ELSIF entity='taller' THEN
    IF coalesce(length(btrim(p_data->>'name')),0) NOT BETWEEN 1 AND 250
      OR coalesce(length(btrim(p_data->>'address')),0) NOT BETWEEN 1 AND 250
      OR coalesce(p_data->>'phone','') !~ '^[+0-9() .-]{3,32}$'
    THEN RAISE EXCEPTION USING ERRCODE='AM422'; END IF;
    IF p_action='create_workshop' THEN
      INSERT INTO public.taller(nombre,direccion,telefono,autoruta_branch,autoruta_revision)
        VALUES(btrim(p_data->>'name'),btrim(p_data->>'address'),p_data->>'phone',p_branch,1) RETURNING * INTO w;
    ELSE
      SELECT * INTO w FROM public.taller WHERE id_taller=p_record AND autoruta_branch=p_branch FOR UPDATE;
      IF NOT FOUND THEN RAISE EXCEPTION USING ERRCODE='AM404'; END IF;
      IF w.autoruta_revision IS DISTINCT FROM (p_data->>'revision')::integer THEN RAISE EXCEPTION USING ERRCODE='AM412'; END IF;
      UPDATE public.taller SET nombre=btrim(p_data->>'name'),direccion=btrim(p_data->>'address'),telefono=p_data->>'phone',
        autoruta_revision=autoruta_revision+1 WHERE id_taller=p_record RETURNING * INTO w;
    END IF;
    output:=to_jsonb(w); subject_id:=w.id_taller;
  ELSE
    IF p_action<>'create_maintenance' THEN
      SELECT * INTO m FROM public.mantenimiento WHERE id_mantenimiento=p_record
        AND id_vehiculo=vehicle_id AND autoruta_branch=p_branch FOR UPDATE;
      IF NOT FOUND THEN RAISE EXCEPTION USING ERRCODE='AM404'; END IF;
      IF m.autoruta_revision IS DISTINCT FROM (p_data->>'revision')::integer THEN RAISE EXCEPTION USING ERRCODE='AM412'; END IF;
      previous:=jsonb_build_object('id_sucursal',p_branch,'estado_vehiculo',v.estado);
    END IF;
    IF p_action IN ('create_maintenance','update_maintenance') THEN
      IF (p_data->>'kind' IN ('preventivo','correctivo')) IS NOT TRUE
        OR coalesce(p_data->>'currency','') !~ '^[A-Z]{3}$'
        OR coalesce(length(btrim(p_data->>'description')),0) NOT BETWEEN 1 AND 2000
        OR (p_data->>'scheduled_on')::date IS NULL OR jsonb_typeof(p_data->'urgent') IS DISTINCT FROM 'boolean'
        OR (p_action='update_maintenance' AND (m.autoruta_started_at IS NOT NULL OR
          (p_data->>'vehicle_id')::integer IS DISTINCT FROM vehicle_id))
      THEN RAISE EXCEPTION USING ERRCODE='AM422'; END IF;
      PERFORM 1 FROM public.taller WHERE id_taller=(p_data->>'workshop_id')::integer
        AND (autoruta_branch IS NULL OR autoruta_branch=p_branch) FOR KEY SHARE;
      IF NOT FOUND THEN RAISE EXCEPTION USING ERRCODE='AM404'; END IF;
      cost_amount:=public.autoruta_workshop_amount(p_data->>'estimate');
      IF p_action='create_maintenance' THEN
        INSERT INTO public.mantenimiento(id_vehiculo,id_taller,tipo_mantenimiento,fecha_programada,costo_estimado,
          autoruta_branch,autoruta_actor,autoruta_revision,autoruta_urgent,autoruta_description,autoruta_currency,autoruta_target_mileage)
        VALUES(vehicle_id,(p_data->>'workshop_id')::integer,p_data->>'kind',(p_data->>'scheduled_on')::date,cost_amount,
          p_branch,p_actor,1,(p_data->>'urgent')::boolean,p_data->>'description',p_data->>'currency',
          (p_data->>'target_mileage')::integer) RETURNING * INTO m;
      ELSE
        UPDATE public.mantenimiento SET id_taller=(p_data->>'workshop_id')::integer,tipo_mantenimiento=p_data->>'kind',
          fecha_programada=(p_data->>'scheduled_on')::date,costo_estimado=cost_amount,autoruta_actor=p_actor,
          autoruta_revision=autoruta_revision+1,autoruta_urgent=(p_data->>'urgent')::boolean,
          autoruta_description=p_data->>'description',autoruta_currency=p_data->>'currency',
          autoruta_target_mileage=(p_data->>'target_mileage')::integer
        WHERE id_mantenimiento=p_record RETURNING * INTO m;
      END IF;
    ELSIF p_action='release' THEN
      IF m.autoruta_completed_at IS NULL OR v.estado<>'en taller' OR EXISTS (
        SELECT 1 FROM public.mantenimiento h WHERE h.id_vehiculo=vehicle_id AND h.autoruta_started_at IS NOT NULL
          AND (h.autoruta_completed_at IS NULL OR h.autoruta_started_at>m.autoruta_started_at)
      ) THEN RAISE EXCEPTION USING ERRCODE='AM409'; END IF;
      checks:=public.autoruta_vehicle_workshop_checks(vehicle_id)-'fuera_de_taller';
      IF EXISTS (SELECT 1 FROM jsonb_each(checks) x WHERE x.value IS DISTINCT FROM 'true'::jsonb)
      THEN RAISE EXCEPTION USING ERRCODE='AM503'; END IF;
      UPDATE public.vehiculo SET estado='disponible' WHERE id_vehiculo=vehicle_id;
      UPDATE public.mantenimiento SET autoruta_revision=autoruta_revision+1
        WHERE id_mantenimiento=p_record RETURNING * INTO m;
    ELSE
      observed_mileage:=(p_data->>'mileage')::integer;
      IF observed_mileage IS NULL OR observed_mileage<v.kilometraje_actual THEN RAISE EXCEPTION USING ERRCODE='AM422'; END IF;
      IF p_action='start' THEN
        IF m.autoruta_started_at IS NOT NULL OR v.estado<>'disponible' THEN RAISE EXCEPTION USING ERRCODE='AM409'; END IF;
        approval:=(p_data->>'authorization_id')::uuid;
        IF approval IS NULL OR (p_data->>'expected_exit')::date IS NULL
          OR (p_data->>'expected_exit')::date < (clock_timestamp() AT TIME ZONE 'America/La_Paz')::date
        THEN RAISE EXCEPTION USING ERRCODE='AM422'; END IF;
        IF to_regprocedure('public.autoruta_workshop_entry_authoritative(integer,integer,integer,uuid)') IS NULL
        THEN RAISE EXCEPTION USING ERRCODE='AM503'; END IF;
        EXECUTE 'SELECT public.autoruta_workshop_entry_authoritative($1,$2,$3,$4)'
          INTO decision USING p_actor,p_branch,p_record,approval;
        IF decision->'authorized' IS DISTINCT FROM 'true'::jsonb OR
          decision->'sin_alquiler_abierto' IS DISTINCT FROM 'true'::jsonb OR
          decision->'sin_traslado_incompatible' IS DISTINCT FROM 'true'::jsonb OR
          jsonb_typeof(decision->'affected_reservations') IS DISTINCT FROM 'array'
        THEN RAISE EXCEPTION USING ERRCODE='AM503'; END IF;
        checks:=public.autoruta_vehicle_workshop_checks(vehicle_id);
        IF checks->'sin_alquiler_abierto'='false'::jsonb OR checks->'sin_traslado_incompatible'='false'::jsonb
        THEN RAISE EXCEPTION USING ERRCODE='AM409'; END IF;
        IF EXISTS (SELECT 1 FROM jsonb_array_elements_text(decision->'affected_reservations') x(value)
          WHERE NOT EXISTS (SELECT 1 FROM public.reserva WHERE id_reserva=x.value::integer AND id_vehiculo=vehicle_id))
        THEN RAISE EXCEPTION USING ERRCODE='AM412'; END IF;
        INSERT INTO public.autoruta_maintenance_affected_reservation
          SELECT DISTINCT p_record,value::integer FROM jsonb_array_elements_text(decision->'affected_reservations');
        UPDATE public.mantenimiento SET autoruta_started_at=clock_timestamp(),
          autoruta_expected_exit=(p_data->>'expected_exit')::date,autoruta_authorization=approval,
          kilometraje_ingreso=observed_mileage,autoruta_actor=p_actor,autoruta_revision=autoruta_revision+1
          WHERE id_mantenimiento=p_record RETURNING * INTO m;
        UPDATE public.vehiculo SET estado='en taller',kilometraje_actual=observed_mileage WHERE id_vehiculo=vehicle_id;
      ELSE
        IF m.autoruta_started_at IS NULL OR m.autoruta_completed_at IS NOT NULL OR v.estado<>'en taller'
        THEN RAISE EXCEPTION USING ERRCODE='AM409'; END IF;
        cost_amount:=public.autoruta_workshop_amount(p_data->>'actual_cost');
        IF cost_amount IS NULL OR coalesce(length(btrim(p_data->>'result')),0) NOT BETWEEN 1 AND 2000
        THEN RAISE EXCEPTION USING ERRCODE='AM422'; END IF;
        UPDATE public.mantenimiento SET autoruta_completed_at=clock_timestamp(),autoruta_exit_mileage=observed_mileage,
          costo_total=cost_amount,autoruta_result=p_data->>'result',autoruta_revision=autoruta_revision+1,autoruta_actor=p_actor
          WHERE id_mantenimiento=p_record RETURNING * INTO m;
        checks:=public.autoruta_vehicle_workshop_checks(vehicle_id)-'fuera_de_taller';
        UPDATE public.vehiculo SET kilometraje_actual=observed_mileage,
          estado=CASE WHEN NOT EXISTS (SELECT 1 FROM jsonb_each(checks) x WHERE x.value IS DISTINCT FROM 'true'::jsonb)
            THEN 'disponible' ELSE estado END WHERE id_vehiculo=vehicle_id;
      END IF;
    END IF;
    output:=public.autoruta_maintenance_json(m); subject_id:=m.id_mantenimiento;
  END IF;
  PERFORM public.autoruta_append_audit(jsonb_build_object('module','maintenance','action',p_action,
    'result','success','actor_kind','empleado','actor_id',p_actor,'entity_kind',entity,'entity_id',subject_id::text,
    'before',previous,'after',jsonb_build_object('id_sucursal',p_branch,
      'operational_revision',coalesce(m.autoruta_revision,w.autoruta_revision,part.revision),'estado_vehiculo',
      (SELECT estado FROM public.vehiculo WHERE id_vehiculo=vehicle_id))));
  INSERT INTO public.autoruta_workshop_incident_intent VALUES(p_actor,p_branch,'maintenance',p_action,k,intent,output);
  RETURN output;
EXCEPTION WHEN unique_violation THEN
  RAISE EXCEPTION USING ERRCODE='AM409';
END $$;

REVOKE ALL ON FUNCTION public.autoruta_workshop_incident_actor(integer,integer,text[]),
  public.autoruta_workshop_intent(integer,integer,text,text,uuid,jsonb),public.autoruta_workshop_amount(text),
  public.autoruta_maintenance_json(public.mantenimiento),public.autoruta_vehicle_workshop_checks(integer),
  public.autoruta_maintenance_operation(integer,integer,text,integer,integer,integer,jsonb)
  FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.autoruta_maintenance_operation(integer,integer,text,integer,integer,integer,jsonb) TO service_role;
COMMIT;
