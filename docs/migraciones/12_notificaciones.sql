-- Propuesta. Ejecutar únicamente en una copia autorizada después de verificar los contratos.
BEGIN;
DO $$ BEGIN RAISE EXCEPTION 'AutoRuta 12 bloqueada: verificar destinatarios, persistencia y ejecución aislada'; END $$;

CREATE TABLE public.autoruta_notice_event (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  kind text NOT NULL CHECK (kind IN (
    'reservation_confirmed','reservation_cancelled','pickup_reminder','return_reminder',
    'reservation_update','return_late','workshop_affected','urgent_maintenance',
    'oil_soon','oil_due','stock_low','inspection_soon','inspection_expired',
    'insurance_soon','insurance_expired','incident_reported','incident_updated',
    'receivable_overdue','deposit_pending','refund_pending'
  )),
  origin text NOT NULL CHECK (length(origin) BETWEEN 1 AND 120),
  cycle text NOT NULL CHECK (length(cycle) BETWEEN 1 AND 120),
  branch integer NOT NULL REFERENCES public.sucursal(id_sucursal),
  created_at timestamptz NOT NULL DEFAULT statement_timestamp(),
  UNIQUE (kind,origin,cycle,branch)
);
CREATE TABLE public.autoruta_notice (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  event_id uuid NOT NULL REFERENCES public.autoruta_notice_event(id),
  employee integer REFERENCES public.usuario(id_usuario),
  customer integer REFERENCES public.cliente(id_cliente),
  read_at timestamptz,
  CHECK (num_nonnulls(employee,customer)=1),
  UNIQUE (event_id,employee),
  UNIQUE (event_id,customer)
);
CREATE INDEX autoruta_notice_employee ON public.autoruta_notice(employee,read_at,id);
CREATE INDEX autoruta_notice_customer ON public.autoruta_notice(customer,read_at,id);
CREATE TABLE public.autoruta_notice_device (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  customer integer NOT NULL REFERENCES public.cliente(id_cliente),
  installation uuid NOT NULL,
  token text NOT NULL UNIQUE CHECK (length(token) BETWEEN 20 AND 4096),
  active boolean NOT NULL DEFAULT true,
  updated_at timestamptz NOT NULL DEFAULT statement_timestamp(),
  UNIQUE (customer,installation)
);
CREATE TABLE public.autoruta_notice_attempt (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  notice_id uuid NOT NULL REFERENCES public.autoruta_notice(id),
  device_id uuid NOT NULL REFERENCES public.autoruta_notice_device(id),
  device_version timestamptz NOT NULL,
  attempt_count integer NOT NULL DEFAULT 0 CHECK (attempt_count BETWEEN 0 AND 5),
  next_attempt timestamptz NOT NULL DEFAULT statement_timestamp(),
  lease uuid,
  leased_until timestamptz,
  outcome text CHECK (outcome IN ('accepted','permanent','unregistered','exhausted')),
  UNIQUE(notice_id,device_id)
);
CREATE INDEX autoruta_notice_ready ON public.autoruta_notice_attempt(next_attempt,id) WHERE outcome IS NULL;
DO $$ DECLARE relation text; BEGIN
  FOREACH relation IN ARRAY ARRAY['autoruta_notice_event','autoruta_notice','autoruta_notice_device','autoruta_notice_attempt'] LOOP
    EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY',relation);
    EXECUTE format('REVOKE ALL ON public.%I FROM PUBLIC,anon,authenticated,service_role',relation);
  END LOOP;
END $$;

-- Consumida únicamente por escritores autorizados bajo la misma transacción.
-- Los escritores deben resolver los destinatarios contra el expediente antes de llamar.
CREATE FUNCTION public.autoruta_notice_emit(
 p_kind text,p_origin text,p_cycle text,p_branch integer,p_employee integer,p_customer integer
) RETURNS uuid LANGUAGE plpgsql SET search_path='' AS $$
DECLARE event_key uuid; notice_key uuid;
BEGIN
  IF num_nonnulls(p_employee,p_customer)<>1 OR (
    p_employee IS NOT NULL AND NOT EXISTS(SELECT 1 FROM public.usuario
      WHERE id_usuario=p_employee AND id_sucursal=p_branch AND lower(estado)='activo')
  ) OR (p_customer IS NOT NULL AND NOT EXISTS(SELECT 1 FROM public.cliente
      WHERE id_cliente=p_customer AND lower(estado)='activo'))
  THEN RAISE EXCEPTION USING ERRCODE='AN403'; END IF;
  INSERT INTO public.autoruta_notice_event(kind,origin,cycle,branch) VALUES(p_kind,p_origin,p_cycle,p_branch)
    ON CONFLICT(kind,origin,cycle,branch) DO NOTHING;
  SELECT id INTO STRICT event_key FROM public.autoruta_notice_event
    WHERE (kind,origin,cycle,branch)=(p_kind,p_origin,p_cycle,p_branch);
  INSERT INTO public.autoruta_notice(event_id,employee,customer) VALUES(event_key,p_employee,p_customer)
    ON CONFLICT DO NOTHING;
  SELECT id INTO STRICT notice_key FROM public.autoruta_notice WHERE event_id=event_key
    AND employee IS NOT DISTINCT FROM p_employee AND customer IS NOT DISTINCT FROM p_customer;
  INSERT INTO public.autoruta_notice_attempt(notice_id,device_id,device_version)
    SELECT notice_key,id,updated_at FROM public.autoruta_notice_device
    WHERE customer=p_customer AND active ON CONFLICT DO NOTHING;
  RETURN notice_key;
END $$;

CREATE FUNCTION public.autoruta_notice_inbox(p_actor integer,p_kind text,p_action text,p_data jsonb)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE target uuid; result jsonb; affected integer; page_limit integer; page_offset integer;
BEGIN
  IF p_kind='empleado' THEN
    IF NOT EXISTS(SELECT 1 FROM public.usuario u JOIN auth.users a ON a.id=u.auth_user_id
      WHERE u.id_usuario=p_actor AND lower(u.estado)='activo' AND a.email_confirmed_at IS NOT NULL
      AND (u.bloqueado_hasta IS NULL OR u.bloqueado_hasta<=clock_timestamp())
      AND (a.banned_until IS NULL OR a.banned_until<=clock_timestamp())
      AND NOT public.autoruta_access_blocked(a.id))
    THEN RAISE EXCEPTION USING ERRCODE='AN403'; END IF;
  ELSIF p_kind='cliente' THEN
    IF NOT EXISTS(SELECT 1 FROM public.cliente c JOIN auth.users a ON a.id=c.auth_user_id
      WHERE c.id_cliente=p_actor AND lower(c.estado)='activo' AND a.email_confirmed_at IS NOT NULL
      AND (a.banned_until IS NULL OR a.banned_until<=clock_timestamp())
      AND NOT public.autoruta_access_blocked(a.id))
    THEN RAISE EXCEPTION USING ERRCODE='AN403'; END IF;
  ELSE RAISE EXCEPTION USING ERRCODE='AN403'; END IF;

  IF p_action='count' THEN
    RETURN (SELECT jsonb_build_object('count',count(*)) FROM public.autoruta_notice WHERE read_at IS NULL
      AND (CASE p_kind WHEN 'empleado' THEN employee ELSE customer END)=p_actor);
  ELSIF p_action='list' THEN
    page_limit:=coalesce((p_data->>'limit')::integer,25);
    page_offset:=coalesce((p_data->>'offset')::integer,0);
    IF page_limit NOT BETWEEN 1 AND 100 OR page_offset<0 THEN RAISE EXCEPTION USING ERRCODE='AN422'; END IF;
    RETURN (SELECT coalesce(jsonb_agg(to_jsonb(visible) ORDER BY visible.created_at DESC,visible.id DESC),'[]') FROM (
      SELECT n.id,e.kind,e.origin AS source_id,e.created_at,n.read_at
      FROM public.autoruta_notice n JOIN public.autoruta_notice_event e ON e.id=n.event_id
      WHERE (CASE p_kind WHEN 'empleado' THEN n.employee ELSE n.customer END)=p_actor
        AND (NOT coalesce((p_data->>'unread')::boolean,false) OR n.read_at IS NULL)
      ORDER BY e.created_at DESC,n.id DESC LIMIT page_limit OFFSET page_offset
    ) visible);
  ELSIF p_action IN ('get','read','read_all') THEN
    target:=(p_data->>'id')::uuid;
    IF p_action<>'read_all' AND target IS NULL THEN RAISE EXCEPTION USING ERRCODE='AN422'; END IF;
    IF p_action<>'get' THEN
      UPDATE public.autoruta_notice SET read_at=statement_timestamp()
        WHERE (CASE p_kind WHEN 'empleado' THEN employee ELSE customer END)=p_actor
        AND (p_action='read_all' OR id=target) AND read_at IS NULL;
      GET DIAGNOSTICS affected=ROW_COUNT;
      IF affected>0 THEN
        PERFORM public.autoruta_append_audit(jsonb_build_object(
          'module','notifications','action',p_action,'result','success','actor_kind',p_kind,'actor_id',p_actor));
      END IF;
      IF p_action='read_all' THEN RETURN jsonb_build_object('updated',affected); END IF;
    END IF;
    SELECT jsonb_build_object('id',n.id,'kind',e.kind,'source_id',e.origin,'created_at',e.created_at,'read_at',n.read_at)
    INTO result FROM public.autoruta_notice n JOIN public.autoruta_notice_event e ON e.id=n.event_id
    WHERE n.id=target AND (CASE p_kind WHEN 'empleado' THEN n.employee ELSE n.customer END)=p_actor;
    IF NOT FOUND THEN RAISE EXCEPTION USING ERRCODE='AN404'; END IF;
    RETURN result;
  END IF;
  RAISE EXCEPTION USING ERRCODE='AN422';
END $$;

CREATE FUNCTION public.autoruta_notice_claim(p_limit integer)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
BEGIN
  IF p_limit IS NULL OR p_limit NOT BETWEEN 1 AND 10 THEN RAISE EXCEPTION USING ERRCODE='AN422'; END IF;
  WITH stale AS (
    SELECT a.id FROM public.autoruta_notice_attempt a
      WHERE outcome IS NULL AND (leased_until IS NULL OR leased_until<statement_timestamp())
        AND (attempt_count>=5 OR NOT EXISTS(SELECT 1 FROM public.autoruta_notice_device d
          WHERE d.id=a.device_id AND d.active AND d.updated_at=a.device_version))
      ORDER BY a.id LIMIT 30 FOR UPDATE OF a SKIP LOCKED
  ) UPDATE public.autoruta_notice_attempt a SET outcome='exhausted',lease=NULL,leased_until=NULL
    FROM stale s WHERE s.id=a.id;
  RETURN (WITH candidates AS (
    SELECT a.id FROM public.autoruta_notice_attempt a JOIN public.autoruta_notice_device d ON d.id=a.device_id
    WHERE a.outcome IS NULL AND d.active AND d.updated_at=a.device_version AND a.attempt_count<5
      AND a.next_attempt<=statement_timestamp() AND (a.leased_until IS NULL OR a.leased_until<statement_timestamp())
    ORDER BY a.next_attempt,a.id LIMIT p_limit FOR UPDATE OF a SKIP LOCKED
  ), claimed AS (
    UPDATE public.autoruta_notice_attempt a SET lease=gen_random_uuid(),leased_until=statement_timestamp()+interval '3 minutes',
      attempt_count=attempt_count+1 FROM candidates c WHERE c.id=a.id RETURNING a.*
  )
  SELECT coalesce(jsonb_agg(jsonb_build_object('job_id',a.id,'lease',a.lease,'notice_id',a.notice_id,'token',d.token)),'[]')
    FROM claimed a JOIN public.autoruta_notice_device d ON d.id=a.device_id AND d.active AND d.updated_at=a.device_version);
END $$;

CREATE FUNCTION public.autoruta_notice_finish(p_job uuid,p_lease uuid,p_outcome text)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE completed public.autoruta_notice_attempt;
BEGIN
  IF (p_outcome IN ('accepted','retry','permanent','unregistered')) IS NOT TRUE OR p_lease IS NULL
  THEN RAISE EXCEPTION USING ERRCODE='AN422'; END IF;
  UPDATE public.autoruta_notice_attempt
    SET outcome=CASE WHEN p_outcome<>'retry' THEN p_outcome WHEN attempt_count>=5 THEN 'exhausted' END,
      next_attempt=statement_timestamp()+interval '1 minute' * power(2,attempt_count-1),
      lease=NULL,leased_until=NULL
    WHERE id=p_job AND lease=p_lease AND leased_until>=statement_timestamp() AND outcome IS NULL RETURNING * INTO completed;
  IF NOT FOUND THEN RAISE EXCEPTION USING ERRCODE='AN409'; END IF;
  IF p_outcome='unregistered' THEN
    UPDATE public.autoruta_notice_device SET active=false WHERE id=completed.device_id AND updated_at=completed.device_version;
  END IF;
END $$;

REVOKE ALL ON FUNCTION public.autoruta_notice_emit(text,text,text,integer,integer,integer),
 public.autoruta_notice_inbox(integer,text,text,jsonb),public.autoruta_notice_claim(integer),
 public.autoruta_notice_finish(uuid,uuid,text) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.autoruta_notice_inbox(integer,text,text,jsonb),public.autoruta_notice_claim(integer),
 public.autoruta_notice_finish(uuid,uuid,text) TO service_role;

CREATE TABLE public.autoruta_firebase_customer (
  firebase_project text NOT NULL CHECK (firebase_project ~ '^[a-z0-9][a-z0-9-]{0,62}$'),
  firebase_subject text NOT NULL CHECK (length(firebase_subject) BETWEEN 1 AND 128),
  customer integer NOT NULL UNIQUE REFERENCES public.cliente(id_cliente),
  PRIMARY KEY(firebase_project,firebase_subject)
);
ALTER TABLE public.autoruta_firebase_customer ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.autoruta_firebase_customer FROM PUBLIC,anon,authenticated,service_role;

CREATE FUNCTION public.autoruta_notice_mobile(p_project text,p_subject text,p_action text,p_installation uuid,p_token text)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE profile integer; device uuid;
BEGIN
  SELECT c.id_cliente INTO profile FROM public.autoruta_firebase_customer link
    JOIN public.cliente c ON c.id_cliente=link.customer
    JOIN auth.users a ON a.id=c.auth_user_id
    WHERE link.firebase_project=p_project AND link.firebase_subject=p_subject
      AND lower(c.estado)='activo' AND a.email_confirmed_at IS NOT NULL
      AND (a.banned_until IS NULL OR a.banned_until<=clock_timestamp())
      AND NOT public.autoruta_access_blocked(a.id);
  IF NOT FOUND THEN RAISE EXCEPTION USING ERRCODE='AN403'; END IF;
  IF p_installation IS NULL THEN RAISE EXCEPTION USING ERRCODE='AN422'; END IF;
  IF p_action='register' THEN
    IF coalesce(length(p_token),0) NOT BETWEEN 20 AND 4096 OR p_token ~ '[[:space:][:cntrl:]]'
    THEN RAISE EXCEPTION USING ERRCODE='AN422'; END IF;
    INSERT INTO public.autoruta_notice_device(customer,installation,token)
      VALUES(profile,p_installation,p_token) ON CONFLICT(customer,installation) DO UPDATE
      SET token=EXCLUDED.token,active=true,updated_at=CASE
        WHEN NOT autoruta_notice_device.active OR autoruta_notice_device.token IS DISTINCT FROM EXCLUDED.token
          THEN statement_timestamp() ELSE autoruta_notice_device.updated_at END RETURNING id INTO device;
  ELSIF p_action='deactivate' THEN
    UPDATE public.autoruta_notice_device SET active=false,updated_at=statement_timestamp()
      WHERE customer=profile AND installation=p_installation RETURNING id INTO device;
    IF NOT FOUND THEN RAISE EXCEPTION USING ERRCODE='AN404'; END IF;
  ELSE RAISE EXCEPTION USING ERRCODE='AN422'; END IF;
  PERFORM public.autoruta_append_audit(jsonb_build_object('module','notifications','action',p_action,
    'result','success','actor_kind','cliente','actor_id',profile));
  RETURN jsonb_build_object('id',device,'active',p_action='register');
EXCEPTION WHEN unique_violation THEN RAISE EXCEPTION USING ERRCODE='AN409';
END $$;

-- Evaluación por vehículo. El llamador recorre IDs de Flota de forma determinista.
CREATE FUNCTION public.autoruta_notice_evaluate_vehicle(p_vehicle integer)
RETURNS integer LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE row_data record; recipient record; workshop record; last_oil integer; lead_days integer;
  event_kind text; count_attempted integer := 0; today date := (statement_timestamp() AT TIME ZONE 'America/La_Paz')::date;
BEGIN
  PERFORM pg_advisory_xact_lock(hashtextextended('autoruta_notice_vehicle:'||p_vehicle,0));
  SELECT v.id_sucursal,v.kilometraje_actual,d.fecha_vencimiento,d.id_documento
    INTO row_data FROM public.vehiculo v LEFT JOIN LATERAL (
      SELECT * FROM public.autoruta_documento_vehicular t
      WHERE t.id_vehiculo=v.id_vehiculo AND t.tipo='revision_tecnica'
      ORDER BY t.creado_en DESC,t.id_documento DESC LIMIT 1
    ) d ON true WHERE v.id_vehiculo=p_vehicle;
  IF NOT FOUND THEN RAISE EXCEPTION USING ERRCODE='AN404'; END IF;
  IF to_regprocedure('public.autoruta_notice_approved_lead(text,integer)') IS NOT NULL THEN
    EXECUTE 'SELECT public.autoruta_notice_approved_lead($1,$2)' INTO lead_days USING 'inspection',row_data.id_sucursal;
  END IF;
  IF to_regprocedure('public.autoruta_verified_oil_service(integer)') IS NOT NULL THEN
    EXECUTE 'SELECT public.autoruta_verified_oil_service($1)' INTO last_oil USING p_vehicle;
  END IF;
  FOR recipient IN SELECT u.id_usuario FROM public.usuario u JOIN public.rol r USING(id_rol)
    WHERE u.id_sucursal=row_data.id_sucursal AND lower(u.estado)='activo'
     AND lower(btrim(r.nombre)) IN ('administrador','mantenimiento') ORDER BY u.id_usuario
  LOOP
    event_kind:=CASE WHEN row_data.fecha_vencimiento<today THEN 'inspection_expired'
      WHEN lead_days>=0 AND row_data.fecha_vencimiento-today BETWEEN 0 AND lead_days THEN 'inspection_soon' END;
    IF event_kind IS NOT NULL THEN
      PERFORM public.autoruta_notice_emit(event_kind,p_vehicle::text,row_data.id_documento::text,
        row_data.id_sucursal,recipient.id_usuario,NULL);
      count_attempted:=count_attempted+1;
    END IF;
    IF last_oil BETWEEN 0 AND row_data.kilometraje_actual AND row_data.kilometraje_actual-last_oil>=4500 THEN
      event_kind:=CASE WHEN row_data.kilometraje_actual-last_oil>=5000 THEN 'oil_due' ELSE 'oil_soon' END;
      PERFORM public.autoruta_notice_emit(event_kind,p_vehicle::text,last_oil::text,
        row_data.id_sucursal,recipient.id_usuario,NULL);
      count_attempted:=count_attempted+1;
    END IF;
    IF EXISTS (SELECT 1 FROM pg_attribute WHERE attrelid='public.mantenimiento'::regclass
        AND attname='autoruta_urgent' AND NOT attisdropped) THEN
      FOR workshop IN SELECT id_mantenimiento FROM public.mantenimiento WHERE id_vehiculo=p_vehicle
        AND autoruta_branch=row_data.id_sucursal AND autoruta_urgent AND autoruta_completed_at IS NULL
      LOOP
        PERFORM public.autoruta_notice_emit('urgent_maintenance',workshop.id_mantenimiento::text,'open',
          row_data.id_sucursal,recipient.id_usuario,NULL);
        count_attempted:=count_attempted+1;
      END LOOP;
    END IF;
  END LOOP;
  RETURN count_attempted;
END $$;

CREATE FUNCTION public.autoruta_notice_incident_trigger()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE recipient record;
BEGIN
  IF NEW.autoruta_branch IS NULL OR NEW.autoruta_revision IS NULL OR
    (TG_OP='UPDATE' AND NEW.autoruta_revision IS NOT DISTINCT FROM OLD.autoruta_revision)
  THEN RETURN NEW; END IF;
  FOR recipient IN SELECT u.id_usuario FROM public.usuario u JOIN public.rol r USING(id_rol)
    WHERE u.id_sucursal=NEW.autoruta_branch AND lower(u.estado)='activo'
      AND lower(btrim(r.nombre)) IN ('administrador','mantenimiento') ORDER BY u.id_usuario
  LOOP
    PERFORM public.autoruta_notice_emit(CASE WHEN TG_OP='INSERT' THEN 'incident_reported' ELSE 'incident_updated' END,
      NEW.id_incidente::text,NEW.autoruta_revision::text,NEW.autoruta_branch,recipient.id_usuario,NULL);
  END LOOP;
  RETURN NEW;
END $$;

CREATE FUNCTION public.autoruta_notice_stock_trigger()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE recipient record;
BEGIN
  IF NEW.quantity>=NEW.minimum OR (TG_OP='UPDATE' AND OLD.quantity<OLD.minimum)
  THEN RETURN NEW; END IF;
  FOR recipient IN SELECT u.id_usuario FROM public.usuario u JOIN public.rol r USING(id_rol)
    WHERE u.id_sucursal=NEW.branch AND lower(u.estado)='activo'
      AND lower(btrim(r.nombre))='mantenimiento' ORDER BY u.id_usuario
  LOOP
    PERFORM public.autoruta_notice_emit('stock_low',NEW.id::text,NEW.revision::text,NEW.branch,recipient.id_usuario,NULL);
  END LOOP;
  RETURN NEW;
END $$;
DO $$ BEGIN
  IF EXISTS(SELECT 1 FROM pg_attribute WHERE attrelid='public.incidente'::regclass
    AND attname='autoruta_revision' AND NOT attisdropped) THEN
    CREATE TRIGGER autoruta_incident_notice AFTER INSERT OR UPDATE OF autoruta_revision ON public.incidente
      FOR EACH ROW EXECUTE FUNCTION public.autoruta_notice_incident_trigger();
  END IF;
  IF to_regclass('public.autoruta_workshop_part') IS NOT NULL THEN
    CREATE TRIGGER autoruta_part_notice AFTER INSERT OR UPDATE OF quantity ON public.autoruta_workshop_part
      FOR EACH ROW EXECUTE FUNCTION public.autoruta_notice_stock_trigger();
  END IF;
END $$;
REVOKE ALL ON FUNCTION public.autoruta_notice_mobile(text,text,text,uuid,text),
  public.autoruta_notice_evaluate_vehicle(integer),public.autoruta_notice_incident_trigger(),public.autoruta_notice_stock_trigger()
  FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.autoruta_notice_mobile(text,text,text,uuid,text),
  public.autoruta_notice_evaluate_vehicle(integer) TO service_role;
COMMIT;
