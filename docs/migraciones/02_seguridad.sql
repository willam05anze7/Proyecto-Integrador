-- Validar primero en PostgreSQL/Supabase aislado.
BEGIN;

DO $$
BEGIN
  IF to_regprocedure('public.autoruta_is_recoverable_admin(integer)') IS NULL THEN
    RAISE EXCEPTION 'Falta el paso anterior de AutoRuta';
  END IF;
END;
$$;

CREATE TABLE public.autoruta_audit_event (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  occurred_at timestamptz NOT NULL DEFAULT statement_timestamp(),
  module text NOT NULL CHECK (module ~ '^[a-z_]{1,32}$'),
  action text NOT NULL CHECK (action ~ '^[a-z_]{1,64}$'),
  result text NOT NULL CHECK (result IN ('success', 'denied', 'failed', 'submitted')),
  actor_kind text CHECK (actor_kind IN ('empleado', 'cliente')),
  actor_id integer CHECK (actor_id > 0),
  entity_kind text CHECK (entity_kind IN ('empleado', 'cliente', 'sucursal', 'telefono_sucursal', 'categoria', 'modelo', 'vehiculo', 'seguro', 'accesorio', 'documento', 'rastreador', 'traslado')),
  entity_id text CHECK (
    CASE WHEN entity_kind = 'documento'
      THEN entity_id ~ '^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$'
      ELSE entity_id ~ '^[1-9][0-9]{0,9}$' END
  ),
  "before" jsonb,
  "after" jsonb,
  changed_fields text[] NOT NULL DEFAULT ARRAY[]::text[],
  CHECK ((actor_kind IS NULL) = (actor_id IS NULL)),
  CHECK ((entity_kind IS NULL) = (entity_id IS NULL))
);
CREATE INDEX autoruta_audit_timestamp ON public.autoruta_audit_event (occurred_at, id);
CREATE INDEX autoruta_audit_actor ON public.autoruta_audit_event (actor_kind, actor_id, occurred_at, id);
ALTER TABLE public.autoruta_audit_event ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.autoruta_audit_event FROM PUBLIC, anon, authenticated, service_role;
GRANT SELECT ON public.autoruta_audit_event TO service_role;

CREATE FUNCTION public.autoruta_actor_for_subject(p_subject uuid)
RETURNS TABLE(kind text, profile_id integer)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  WITH profiles AS (
    SELECT 'empleado'::text AS kind, u.id_usuario AS profile_id
    FROM public.usuario u WHERE u.auth_user_id = p_subject
    UNION ALL
    SELECT 'cliente'::text, c.id_cliente FROM public.cliente c WHERE c.auth_user_id = p_subject
  )
  SELECT p.kind, p.profile_id FROM profiles p WHERE (SELECT count(*) FROM profiles) = 1;
$$;

CREATE FUNCTION public.autoruta_audit_allowed_values(p_data jsonb)
RETURNS jsonb LANGUAGE sql IMMUTABLE SET search_path = '' AS $$
  SELECT nullif(jsonb_strip_nulls(jsonb_build_object(
    'id_rol', CASE WHEN jsonb_typeof(p_data->'id_rol') = 'number' THEN p_data->'id_rol' END,
    'id_sucursal', CASE WHEN jsonb_typeof(p_data->'id_sucursal') = 'number' THEN p_data->'id_sucursal' END,
    'estado', CASE WHEN p_data->>'estado' IN ('activo', 'inactivo') THEN p_data->'estado' END,
    'nombre_sucursal', CASE WHEN jsonb_typeof(p_data->'nombre_sucursal') = 'string' THEN p_data->'nombre_sucursal' END,
    'direccion_sucursal', CASE WHEN jsonb_typeof(p_data->'direccion_sucursal') = 'string' THEN p_data->'direccion_sucursal' END,
    'nombre_categoria', CASE WHEN jsonb_typeof(p_data->'nombre_categoria') = 'string' THEN p_data->'nombre_categoria' END,
    'experiencia_minima_anos', CASE WHEN jsonb_typeof(p_data->'experiencia_minima_anos') = 'number'
      THEN p_data->'experiencia_minima_anos' END,
    'estado_vehiculo', CASE WHEN p_data->>'estado_vehiculo' IN ('disponible','alquilado','en limpieza','en taller','en traslado','en_traslado','mantenimiento','reservado') THEN p_data->'estado_vehiculo' END,
    'kilometraje_actual', CASE WHEN jsonb_typeof(p_data->'kilometraje_actual') = 'number' THEN p_data->'kilometraje_actual' END,
    'fecha_vencimiento', CASE WHEN jsonb_typeof(p_data->'fecha_vencimiento') = 'string' THEN p_data->'fecha_vencimiento' END,
    'id_modelo', CASE WHEN jsonb_typeof(p_data->'id_modelo') = 'number' THEN p_data->'id_modelo' END,
    'id_categoria', CASE WHEN jsonb_typeof(p_data->'id_categoria') = 'number' THEN p_data->'id_categoria' END,
    'anio', CASE WHEN jsonb_typeof(p_data->'anio') = 'number' THEN p_data->'anio' END,
    'monto_garantia', CASE WHEN jsonb_typeof(p_data->'monto_garantia') = 'number' THEN p_data->'monto_garantia' END,
    'tarifa_dia', CASE WHEN jsonb_typeof(p_data->'tarifa_dia') = 'number' THEN p_data->'tarifa_dia' END,
    'tarifa_semana', CASE WHEN jsonb_typeof(p_data->'tarifa_semana') = 'number' THEN p_data->'tarifa_semana' END,
    'tarifa_mes', CASE WHEN jsonb_typeof(p_data->'tarifa_mes') = 'number' THEN p_data->'tarifa_mes' END,
    'deducible', CASE WHEN jsonb_typeof(p_data->'deducible') = 'number' THEN p_data->'deducible' END,
    'marca', CASE WHEN jsonb_typeof(p_data->'marca') = 'string' THEN p_data->'marca' END,
    'nombre_modelo', CASE WHEN jsonb_typeof(p_data->'nombre_modelo') = 'string' THEN p_data->'nombre_modelo' END,
    'nombre_accesorio', CASE WHEN jsonb_typeof(p_data->'nombre_accesorio') = 'string' THEN p_data->'nombre_accesorio' END,
    'activo', CASE WHEN jsonb_typeof(p_data->'activo') = 'boolean' THEN p_data->'activo' END,
    'tipo_documento_vehicular', CASE WHEN p_data->>'tipo_documento_vehicular' IN ('impuesto','revision_tecnica')
      THEN p_data->'tipo_documento_vehicular' END,
    'horarios', CASE WHEN jsonb_typeof(p_data->'horarios') = 'array' THEN (
      SELECT coalesce(jsonb_agg(jsonb_build_object(
        'dia_semana', item->'dia_semana', 'hora_apertura', item->'hora_apertura',
        'hora_cierre', item->'hora_cierre', 'cerrado', item->'cerrado'
      ) ORDER BY position), '[]'::jsonb)
      FROM jsonb_array_elements(p_data->'horarios') WITH ORDINALITY AS records(item, position)
    ) END
  )), '{}'::jsonb);
$$;

CREATE FUNCTION public.autoruta_append_audit(p_event jsonb, p_subject uuid DEFAULT NULL)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  actor_kind text := p_event->>'actor_kind';
  actor_id integer := (p_event->>'actor_id')::integer;
  prior jsonb := public.autoruta_audit_allowed_values(p_event->'before');
  next_values jsonb := public.autoruta_audit_allowed_values(p_event->'after');
BEGIN
  IF p_subject IS NOT NULL THEN
    SELECT a.kind, a.profile_id INTO actor_kind, actor_id FROM public.autoruta_actor_for_subject(p_subject) a;
  END IF;
  INSERT INTO public.autoruta_audit_event (
    module, action, result, actor_kind, actor_id, entity_kind, entity_id, "before", "after", changed_fields
  ) VALUES (
    p_event->>'module', p_event->>'action', p_event->>'result', actor_kind, actor_id,
    p_event->>'entity_kind', p_event->>'entity_id',
    prior, next_values,
    ARRAY(SELECT key FROM jsonb_object_keys(coalesce(prior, '{}'::jsonb) || coalesce(next_values, '{}'::jsonb)) AS keys(key)
      WHERE (prior->key) IS DISTINCT FROM (next_values->key) ORDER BY key)
  );
END;
$$;

CREATE TABLE public.autoruta_access_guard (
  subject uuid PRIMARY KEY,
  failures integer NOT NULL DEFAULT 0 CHECK (failures >= 0),
  window_started timestamptz NOT NULL DEFAULT clock_timestamp(),
  locked_until timestamptz
);
ALTER TABLE public.autoruta_access_guard ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.autoruta_access_guard FROM PUBLIC, anon, authenticated, service_role;

CREATE FUNCTION public.autoruta_failed_password(p_email text, p_limit integer, p_window integer, p_lock integer)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  subjects uuid[];
  subject_id uuid;
  current_state public.autoruta_access_guard;
  event_time timestamptz;
  new_count integer;
  new_window timestamptz;
  new_lock timestamptz;
BEGIN
  IF coalesce(p_limit, 0) < 1 OR coalesce(p_window, 0) < 1 OR coalesce(p_lock, 0) < 1 THEN
    RAISE EXCEPTION 'invalid security configuration';
  END IF;
  subjects := ARRAY(SELECT a.id FROM auth.users a WHERE lower(a.email) = lower(btrim(p_email)) LIMIT 2);
  IF cardinality(subjects) IS DISTINCT FROM 1 THEN RETURN; END IF;
  subject_id := subjects[1];
  IF NOT EXISTS (SELECT 1 FROM public.autoruta_actor_for_subject(subject_id)) THEN RETURN; END IF;

  INSERT INTO public.autoruta_access_guard(subject) VALUES (subject_id) ON CONFLICT DO NOTHING;
  SELECT * INTO current_state FROM public.autoruta_access_guard WHERE subject = subject_id FOR UPDATE;
  event_time := clock_timestamp();
  IF current_state.locked_until > event_time THEN RETURN; END IF;
  IF current_state.locked_until IS NOT NULL THEN
    PERFORM public.autoruta_append_audit('{"module":"auth","action":"unlock","result":"success"}', subject_id);
  END IF;
  IF current_state.locked_until IS NOT NULL OR current_state.window_started <= event_time - make_interval(secs => p_window) THEN
    new_count := 1;
    new_window := event_time;
  ELSE
    new_count := least(current_state.failures::bigint + 1, p_limit)::integer;
    new_window := current_state.window_started;
  END IF;
  -- Los fallos no bloquean cuentas administrativas por correo conocido.
  IF new_count >= p_limit AND NOT EXISTS (
    SELECT 1 FROM public.usuario u WHERE u.auth_user_id = subject_id AND u.id_rol = 2
  ) THEN new_lock := event_time + make_interval(secs => p_lock); END IF;
  UPDATE public.autoruta_access_guard
    SET failures = new_count, window_started = new_window, locked_until = new_lock
    WHERE subject = subject_id;
  PERFORM public.autoruta_append_audit('{"module":"auth","action":"password_failed","result":"denied"}', subject_id);
  IF new_lock IS NOT NULL THEN
    PERFORM public.autoruta_append_audit('{"module":"auth","action":"lock","result":"success"}', subject_id);
  END IF;
END;
$$;

CREATE FUNCTION public.autoruta_successful_password(p_subject uuid)
RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  previous_lock timestamptz;
BEGIN
  INSERT INTO public.autoruta_access_guard(subject) VALUES (p_subject) ON CONFLICT DO NOTHING;
  SELECT locked_until INTO previous_lock FROM public.autoruta_access_guard WHERE subject = p_subject FOR UPDATE;
  UPDATE public.autoruta_access_guard SET failures = 0, locked_until = NULL,
    window_started = clock_timestamp() WHERE subject = p_subject;
  IF previous_lock IS NOT NULL THEN
    PERFORM public.autoruta_append_audit('{"module":"auth","action":"unlock","result":"success"}', p_subject);
  END IF;
  RETURN true;
END;
$$;

CREATE FUNCTION public.autoruta_access_blocked(p_subject uuid)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  SELECT EXISTS (SELECT 1 FROM public.autoruta_access_guard WHERE subject = p_subject AND locked_until > statement_timestamp());
$$;

CREATE TABLE public.autoruta_web_session (
  digest text PRIMARY KEY CHECK (digest ~ '^[a-f0-9]{64}$'),
  subject uuid NOT NULL,
  sealed text,
  expires bigint NOT NULL,
  absolute_until timestamptz NOT NULL,
  last_activity timestamptz NOT NULL DEFAULT clock_timestamp(),
  version bigint NOT NULL DEFAULT 0,
  refreshing boolean NOT NULL DEFAULT false,
  refresh_deadline timestamptz
);
CREATE INDEX autoruta_live_session_actor ON public.autoruta_web_session (subject) WHERE sealed IS NOT NULL;
CREATE INDEX autoruta_live_session_deadline ON public.autoruta_web_session (absolute_until) WHERE sealed IS NOT NULL;
CREATE INDEX autoruta_live_session_activity ON public.autoruta_web_session (last_activity) WHERE sealed IS NOT NULL;
ALTER TABLE public.autoruta_web_session ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.autoruta_web_session FROM PUBLIC, anon, authenticated, service_role;

CREATE FUNCTION public.autoruta_session_create(p_digest text, p_subject uuid, p_sealed text, p_expires bigint, p_lifetime integer, p_idle integer)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
BEGIN
  UPDATE public.autoruta_web_session SET sealed = NULL, refreshing = false
    WHERE sealed IS NOT NULL AND (
      absolute_until <= statement_timestamp() OR
      (refreshing AND refresh_deadline <= statement_timestamp()) OR
      last_activity <= statement_timestamp() - make_interval(secs => p_idle)
    );
  INSERT INTO public.autoruta_web_session(digest, subject, sealed, expires, absolute_until)
  VALUES (p_digest, p_subject, p_sealed, p_expires, clock_timestamp() + make_interval(secs => p_lifetime));
END;
$$;

CREATE FUNCTION public.autoruta_session_read(p_digest text, p_idle integer)
RETURNS jsonb LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  SELECT jsonb_build_object('subject', subject, 'sealed', sealed, 'expires', expires,
    'version', version, 'refreshing', refreshing)
  FROM public.autoruta_web_session WHERE digest = p_digest AND sealed IS NOT NULL
    AND (NOT refreshing OR refresh_deadline > statement_timestamp())
    AND absolute_until > statement_timestamp()
    AND last_activity > statement_timestamp() - make_interval(secs => p_idle);
$$;

CREATE FUNCTION public.autoruta_session_claim(p_digest text, p_idle integer, p_version bigint)
RETURNS boolean LANGUAGE sql SECURITY DEFINER SET search_path = '' AS $$
  WITH changed AS (
    UPDATE public.autoruta_web_session SET refreshing = true, refresh_deadline = clock_timestamp() + interval '30 seconds'
    WHERE digest = p_digest AND sealed IS NOT NULL AND version = p_version AND NOT refreshing
      AND absolute_until > clock_timestamp()
      AND last_activity > clock_timestamp() - make_interval(secs => p_idle)
    RETURNING 1
  ) SELECT EXISTS (SELECT 1 FROM changed);
$$;

CREATE FUNCTION public.autoruta_session_complete(p_digest text, p_idle integer, p_version bigint, p_sealed text, p_expires bigint)
RETURNS boolean LANGUAGE sql SECURITY DEFINER SET search_path = '' AS $$
  WITH changed AS (
    UPDATE public.autoruta_web_session
    SET sealed = p_sealed, expires = p_expires, version = version + 1, refreshing = false
    WHERE digest = p_digest AND sealed IS NOT NULL AND version = p_version AND refreshing
      AND refresh_deadline > clock_timestamp()
      AND absolute_until > clock_timestamp()
      AND last_activity > clock_timestamp() - make_interval(secs => p_idle)
    RETURNING 1
  ) SELECT EXISTS (SELECT 1 FROM changed);
$$;

CREATE FUNCTION public.autoruta_session_touch(p_digest text, p_idle integer)
RETURNS boolean LANGUAGE sql SECURITY DEFINER SET search_path = '' AS $$
  WITH changed AS (
    UPDATE public.autoruta_web_session SET last_activity = greatest(last_activity, clock_timestamp())
    WHERE digest = p_digest AND sealed IS NOT NULL
      AND (NOT refreshing OR refresh_deadline > clock_timestamp())
      AND absolute_until > clock_timestamp()
      AND last_activity > clock_timestamp() - make_interval(secs => p_idle)
    RETURNING 1
  ) SELECT EXISTS (SELECT 1 FROM changed);
$$;

CREATE FUNCTION public.autoruta_session_close(p_digest text)
RETURNS text LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE previous_sealed text;
BEGIN
  SELECT sealed INTO previous_sealed FROM public.autoruta_web_session WHERE digest = p_digest FOR UPDATE;
  UPDATE public.autoruta_web_session SET sealed = NULL, refreshing = false WHERE digest = p_digest;
  RETURN previous_sealed;
END;
$$;

CREATE FUNCTION public.autoruta_session_close_subject(p_subject uuid)
RETURNS void LANGUAGE sql SECURITY DEFINER SET search_path = '' AS $$
  UPDATE public.autoruta_web_session SET sealed = NULL, refreshing = false
    WHERE subject = p_subject AND sealed IS NOT NULL;
$$;

CREATE FUNCTION public.autoruta_is_enabled_admin(employee_id integer)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  SELECT EXISTS (
    SELECT 1 FROM public.usuario u
    JOIN public.rol r ON r.id_rol = u.id_rol
    JOIN public.sucursal s ON s.id_sucursal = u.id_sucursal
    JOIN auth.users a ON a.id = u.auth_user_id
    WHERE u.id_usuario = employee_id
      AND r.id_rol = 2 AND lower(btrim(r.nombre)) = 'administrador'
      AND lower(btrim(u.estado)) = 'activo'
      AND (u.bloqueado_hasta IS NULL OR u.bloqueado_hasta <= statement_timestamp())
      AND a.email_confirmed_at IS NOT NULL
      AND (a.banned_until IS NULL OR a.banned_until <= statement_timestamp())
      AND NOT EXISTS (SELECT 1 FROM public.cliente c WHERE c.auth_user_id = a.id)
      AND NOT public.autoruta_access_blocked(a.id)
  );
$$;
REVOKE ALL ON FUNCTION public.autoruta_is_enabled_admin(integer) FROM PUBLIC, anon, authenticated, service_role;

CREATE FUNCTION public.autoruta_update_employee(
  actor_id integer, employee_id integer, changes jsonb
) RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  target public.usuario;
  previous_actor text := current_setting('autoruta.audit_actor', true);
BEGIN
  -- Serializa comprobación y modificación para preservar al último administrador.
  LOCK TABLE public.usuario IN SHARE ROW EXCLUSIVE MODE;
  IF NOT public.autoruta_is_enabled_admin(actor_id) THEN
    RAISE EXCEPTION USING ERRCODE = 'AR403';
  END IF;
  SELECT * INTO target FROM public.usuario WHERE id_usuario = employee_id;
  IF NOT FOUND THEN
    RAISE EXCEPTION USING ERRCODE = 'AR404';
  END IF;
  IF actor_id = employee_id AND (
    (changes ? 'id_rol' AND (changes->>'id_rol')::integer IS DISTINCT FROM target.id_rol)
    OR (changes ? 'id_sucursal' AND (changes->>'id_sucursal')::integer IS DISTINCT FROM target.id_sucursal)
  ) THEN
    RAISE EXCEPTION USING ERRCODE = 'AR403';
  END IF;
  IF changes->>'estado' = 'activo' AND target.auth_user_id IS NULL THEN
    RAISE EXCEPTION USING ERRCODE = 'AR413';
  END IF;

  IF jsonb_typeof(changes) IS DISTINCT FROM 'object' OR changes = '{}'::jsonb
    OR (changes - ARRAY['nombre','usuario','estado','id_rol','id_sucursal']) <> '{}'::jsonb
    OR (changes ? 'estado' AND (changes->>'estado' IS NULL OR changes->>'estado' NOT IN ('activo','inactivo')))
    OR (changes ? 'nombre' AND coalesce(length(btrim(changes->>'nombre')), 0) NOT BETWEEN 1 AND 150)
    OR (changes ? 'usuario' AND coalesce(length(btrim(changes->>'usuario')), 0) NOT BETWEEN 1 AND 100)
    OR (changes ? 'id_rol' AND NOT EXISTS (SELECT 1 FROM public.rol r WHERE r.id_rol = (changes->>'id_rol')::integer))
    OR (changes ? 'id_sucursal' AND NOT EXISTS (SELECT 1 FROM public.sucursal s WHERE s.id_sucursal = (changes->>'id_sucursal')::integer))
  THEN RAISE EXCEPTION USING ERRCODE = 'AR422'; END IF;
  PERFORM set_config('autoruta.audit_actor', actor_id::text, true);
  UPDATE public.usuario SET
    nombre = coalesce(changes->>'nombre', nombre),
    usuario = coalesce(changes->>'usuario', usuario),
    id_rol = coalesce((changes->>'id_rol')::integer, id_rol),
    id_sucursal = coalesce((changes->>'id_sucursal')::integer, id_sucursal),
    estado = coalesce(changes->>'estado', estado)
  WHERE id_usuario = employee_id;

  IF NOT EXISTS (
    SELECT 1 FROM public.usuario u WHERE public.autoruta_is_recoverable_admin(u.id_usuario)
  ) THEN
    RAISE EXCEPTION USING ERRCODE = 'AR412';
  END IF;
  PERFORM set_config('autoruta.audit_actor', coalesce(previous_actor, ''), true);
END;
$$;

CREATE FUNCTION public.autoruta_audit_account_change()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  actor integer;
  event jsonb;
  field text;
  snapshot_old jsonb;
  snapshot_new jsonb;
BEGIN
  IF TG_TABLE_NAME = 'cliente' THEN
    IF NEW.auth_user_id IS NOT NULL THEN
      PERFORM public.autoruta_append_audit(jsonb_build_object(
        'module', 'customers', 'action', 'create', 'result', 'success',
        'actor_kind', 'cliente', 'actor_id', NEW.id_cliente, 'entity_kind', 'cliente', 'entity_id', NEW.id_cliente
      ));
    END IF;
    RETURN NEW;
  END IF;
  IF TG_OP = 'INSERT' THEN
    IF NEW.auth_user_id IS NOT NULL THEN
      SELECT t.actor_id INTO actor FROM auth.users a JOIN public.autoruta_account_ticket t
        ON t.id::text = a.raw_user_meta_data->>'autoruta_ticket' AND t.kind = 'employee'
        WHERE a.id = NEW.auth_user_id;
    END IF;
  ELSE
    actor := nullif(current_setting('autoruta.audit_actor', true), '')::integer;
  END IF;
  event := jsonb_build_object('module', 'employees', 'result', 'success',
    'actor_kind', CASE WHEN actor IS NOT NULL THEN 'empleado' END, 'actor_id', actor,
    'entity_kind', 'empleado', 'entity_id', NEW.id_usuario);
  IF TG_OP = 'INSERT' THEN
    PERFORM public.autoruta_append_audit(event || jsonb_build_object(
      'action', 'create', 'after', jsonb_build_object('id_rol', NEW.id_rol,
        'id_sucursal', NEW.id_sucursal, 'estado', NEW.estado)
    ));
    RETURN NEW;
  END IF;
  snapshot_old := jsonb_build_object('id_rol', OLD.id_rol, 'id_sucursal', OLD.id_sucursal, 'estado', OLD.estado);
  snapshot_new := jsonb_build_object('id_rol', NEW.id_rol, 'id_sucursal', NEW.id_sucursal, 'estado', NEW.estado);
  FOREACH field IN ARRAY ARRAY['id_rol', 'id_sucursal', 'estado'] LOOP
    IF (snapshot_old->field) IS DISTINCT FROM (snapshot_new->field) THEN
      PERFORM public.autoruta_append_audit(event || jsonb_build_object(
        'action', CASE field WHEN 'id_rol' THEN 'assign_role' WHEN 'id_sucursal' THEN 'assign_branch' ELSE 'status' END,
        'before', jsonb_build_object(field, snapshot_old->field),
        'after', jsonb_build_object(field, snapshot_new->field)
      ));
    END IF;
  END LOOP;
  IF OLD.nombre IS DISTINCT FROM NEW.nombre OR OLD.usuario IS DISTINCT FROM NEW.usuario THEN
    PERFORM public.autoruta_append_audit(event || '{"action":"edit"}'::jsonb);
  END IF;
  RETURN NEW;
END;
$$;

CREATE TRIGGER autoruta_employee_audit
AFTER INSERT OR UPDATE OF id_rol, id_sucursal, estado, nombre, usuario ON public.usuario
FOR EACH ROW EXECUTE FUNCTION public.autoruta_audit_account_change();
CREATE TRIGGER autoruta_customer_audit AFTER INSERT ON public.cliente
FOR EACH ROW EXECUTE FUNCTION public.autoruta_audit_account_change();

CREATE FUNCTION public.autoruta_purge_expired_account_data()
RETURNS void LANGUAGE sql SECURITY DEFINER SET search_path = '' AS $$
  UPDATE public.autoruta_account_ticket
    SET profile = NULL, account_email = NULL, actor_id = NULL
    WHERE expires_at <= statement_timestamp() AND profile IS NOT NULL;
$$;
REVOKE ALL ON FUNCTION public.autoruta_purge_expired_account_data() FROM PUBLIC, anon, authenticated, service_role;

CREATE FUNCTION public.autoruta_prepare_account(
  ticket uuid, kind text, account_email text, profile jsonb, actor_id integer
) RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
BEGIN
  IF ticket IS NULL OR kind IS NULL OR kind NOT IN ('employee', 'customer')
    OR account_email IS NULL OR account_email <> lower(btrim(account_email))
    OR length(account_email) > 254 OR account_email !~ '^[^[:space:]@]+@[^[:space:]@]+[.][^[:space:]@]+$'
    OR jsonb_typeof(profile) IS DISTINCT FROM 'object'
    OR (kind = 'customer' AND actor_id IS NOT NULL)
  THEN RAISE EXCEPTION USING ERRCODE = 'AR422'; END IF;

  IF kind = 'employee' AND NOT public.autoruta_is_recoverable_admin(actor_id) THEN
    RAISE EXCEPTION USING ERRCODE = 'AR403';
  END IF;
  IF kind = 'employee' THEN
    IF (profile - ARRAY['nombre','usuario','email','id_rol','id_sucursal']) <> '{}'::jsonb
      OR coalesce(length(btrim(profile->>'nombre')),0) NOT BETWEEN 1 AND 150
      OR coalesce(length(btrim(profile->>'usuario')),0) NOT BETWEEN 1 AND 100
      OR NOT EXISTS (SELECT 1 FROM public.rol r WHERE r.id_rol = (profile->>'id_rol')::integer)
      OR NOT EXISTS (SELECT 1 FROM public.sucursal s WHERE s.id_sucursal = (profile->>'id_sucursal')::integer)
    THEN RAISE EXCEPTION USING ERRCODE = 'AR422'; END IF;
  ELSE
    IF (profile - ARRAY['nombre','apellido','email','telefono','tipo_documento','numero_documento','fecha_nacimiento','tipo_cliente']) <> '{}'::jsonb
      OR coalesce(length(btrim(profile->>'nombre')),0) NOT BETWEEN 1 AND 100
      OR coalesce(length(btrim(profile->>'apellido')),0) NOT BETWEEN 1 AND 100
      OR coalesce(length(btrim(profile->>'numero_documento')),0) NOT BETWEEN 1 AND 40
      OR coalesce(profile->>'tipo_documento','') NOT IN ('CI','PASAPORTE')
      OR coalesce(profile->>'tipo_cliente','') NOT IN ('local','turista')
      OR coalesce(profile->>'telefono','') !~ '^([+])?[0-9][0-9 ()-]{5,23}$'
      OR length(regexp_replace(profile->>'telefono','[^0-9]','','g')) NOT BETWEEN 6 AND 15
      OR NOT coalesce(isfinite((profile->>'fecha_nacimiento')::date) AND
        (profile->>'fecha_nacimiento')::date < current_date, false)
    THEN RAISE EXCEPTION USING ERRCODE = 'AR422'; END IF;
  END IF;
  IF EXISTS (SELECT 1 FROM auth.users a WHERE lower(btrim(a.email)) = account_email)
    OR EXISTS (SELECT 1 FROM public.usuario u WHERE lower(btrim(u.email)) = account_email)
    OR EXISTS (SELECT 1 FROM public.cliente c WHERE lower(btrim(c.email)) = account_email)
    OR (kind = 'employee' AND EXISTS (
      SELECT 1 FROM public.usuario u WHERE lower(btrim(u.usuario)) = lower(btrim(profile->>'usuario'))
    ))
    OR (kind = 'customer' AND EXISTS (
      SELECT 1 FROM public.cliente c
      WHERE upper(btrim(c.tipo_documento)) = upper(btrim(profile->>'tipo_documento'))
        AND upper(btrim(c.numero_documento)) = upper(btrim(profile->>'numero_documento'))
    ))
  THEN
    RAISE EXCEPTION USING ERRCODE = 'AR409';
  END IF;

  PERFORM public.autoruta_purge_expired_account_data();
  INSERT INTO public.autoruta_account_ticket (id, kind, account_email, profile, actor_id)
    VALUES (ticket, kind, account_email, profile - 'email', actor_id) ON CONFLICT DO NOTHING;
  IF NOT FOUND THEN RAISE EXCEPTION USING ERRCODE = 'AR409'; END IF;
EXCEPTION WHEN data_exception THEN
  RAISE EXCEPTION USING ERRCODE = 'AR422';
END;
$$;

CREATE FUNCTION public.autoruta_link_new_identity()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  pending public.autoruta_account_ticket;
  created_id integer;
  ticket text := NEW.raw_user_meta_data->>'autoruta_ticket';
BEGIN
  IF ticket IS NULL OR ticket !~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' THEN
    RETURN NEW;
  END IF;

  SELECT * INTO pending FROM public.autoruta_account_ticket t
    WHERE t.id = ticket::uuid AND t.account_email = lower(btrim(NEW.email))
      AND t.profile IS NOT NULL AND t.expires_at > clock_timestamp()
    FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION USING ERRCODE = 'AR409';
  END IF;

  IF pending.kind = 'employee' THEN
    LOCK TABLE public.usuario IN SHARE ROW EXCLUSIVE MODE;
    IF NOT public.autoruta_is_recoverable_admin(pending.actor_id) THEN
      RAISE EXCEPTION USING ERRCODE = 'AR403';
    END IF;
    INSERT INTO public.usuario (nombre, usuario, email, id_rol, id_sucursal, estado, auth_user_id)
    VALUES (
      pending.profile->>'nombre', pending.profile->>'usuario', pending.account_email,
      (pending.profile->>'id_rol')::integer, (pending.profile->>'id_sucursal')::integer, 'activo', NEW.id
    ) RETURNING id_usuario INTO created_id;
  ELSE
    INSERT INTO public.cliente (
      tipo_documento, numero_documento, nombre, apellido, telefono, email,
      fecha_nacimiento, tipo_cliente, estado, auth_user_id
    ) VALUES (
      pending.profile->>'tipo_documento', pending.profile->>'numero_documento',
      pending.profile->>'nombre', pending.profile->>'apellido', pending.profile->>'telefono',
      pending.account_email, (pending.profile->>'fecha_nacimiento')::date,
      pending.profile->>'tipo_cliente', 'activo', NEW.id
    ) RETURNING id_cliente INTO created_id;
  END IF;

  UPDATE public.autoruta_account_ticket SET profile_id = created_id,
    profile = NULL, account_email = NULL, actor_id = NULL WHERE id = pending.id;
  RETURN NEW;
END;
$$;

CREATE FUNCTION public.autoruta_finish_account(ticket uuid)
RETURNS integer LANGUAGE sql SECURITY DEFINER SET search_path = '' AS $$
  -- Una respuesta perdida de Auth puede dejar la transacción aún en curso.
  -- El trigger elimina la PII cuando consume el ticket y conserva el comprobante.
  SELECT t.profile_id FROM public.autoruta_account_ticket t WHERE t.id = ticket;
$$;

-- Comprueba el estado final de la transacción. GoTrue puede autoconfirmar
-- después del INSERT inicial si el proyecto tiene esa opción activada.
CREATE FUNCTION public.autoruta_require_email_confirmation()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
BEGIN
  IF NEW.raw_user_meta_data ? 'autoruta_ticket' AND EXISTS (
    SELECT 1 FROM auth.users a
    WHERE a.id = NEW.id AND (
      a.email_confirmed_at IS NOT NULL
      OR (a.invited_at IS NULL AND EXISTS (
        SELECT 1 FROM public.usuario u WHERE u.auth_user_id = a.id
      ))
    )
  ) THEN
    RAISE EXCEPTION USING ERRCODE = 'AR422';
  END IF;
  RETURN NEW;
END;
$$;

REVOKE ALL ON FUNCTION public.autoruta_is_enabled_admin(integer) FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON FUNCTION public.autoruta_prepare_account(uuid, text, text, jsonb, integer) FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON FUNCTION public.autoruta_link_new_identity() FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON FUNCTION public.autoruta_require_email_confirmation() FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON FUNCTION public.autoruta_finish_account(uuid) FROM PUBLIC, anon, authenticated, service_role;

CREATE TRIGGER autoruta_link_new_identity
AFTER INSERT ON auth.users FOR EACH ROW EXECUTE FUNCTION public.autoruta_link_new_identity();

CREATE CONSTRAINT TRIGGER autoruta_require_email_confirmation
AFTER INSERT ON auth.users DEFERRABLE INITIALLY DEFERRED
FOR EACH ROW EXECUTE FUNCTION public.autoruta_require_email_confirmation();

REVOKE ALL ON FUNCTION public.autoruta_actor_for_subject(uuid) FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON FUNCTION public.autoruta_audit_allowed_values(jsonb) FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON FUNCTION public.autoruta_append_audit(jsonb, uuid) FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.autoruta_append_audit(jsonb, uuid) TO service_role;
REVOKE ALL ON FUNCTION public.autoruta_failed_password(text, integer, integer, integer) FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.autoruta_failed_password(text, integer, integer, integer) TO service_role;
REVOKE ALL ON FUNCTION public.autoruta_successful_password(uuid) FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.autoruta_successful_password(uuid) TO service_role;
REVOKE ALL ON FUNCTION public.autoruta_access_blocked(uuid) FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.autoruta_access_blocked(uuid) TO service_role;
REVOKE ALL ON FUNCTION public.autoruta_session_create(text, uuid, text, bigint, integer, integer) FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.autoruta_session_create(text, uuid, text, bigint, integer, integer) TO service_role;
REVOKE ALL ON FUNCTION public.autoruta_session_read(text, integer) FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.autoruta_session_read(text, integer) TO service_role;
REVOKE ALL ON FUNCTION public.autoruta_session_claim(text, integer, bigint) FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.autoruta_session_claim(text, integer, bigint) TO service_role;
REVOKE ALL ON FUNCTION public.autoruta_session_complete(text, integer, bigint, text, bigint) FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.autoruta_session_complete(text, integer, bigint, text, bigint) TO service_role;
REVOKE ALL ON FUNCTION public.autoruta_session_touch(text, integer) FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.autoruta_session_touch(text, integer) TO service_role;
REVOKE ALL ON FUNCTION public.autoruta_session_close(text) FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.autoruta_session_close(text) TO service_role;
REVOKE ALL ON FUNCTION public.autoruta_session_close_subject(uuid) FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.autoruta_session_close_subject(uuid) TO service_role;
REVOKE ALL ON FUNCTION public.autoruta_update_employee(integer, integer, jsonb) FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.autoruta_update_employee(integer, integer, jsonb) TO service_role;
REVOKE ALL ON FUNCTION public.autoruta_audit_account_change() FROM PUBLIC, anon, authenticated, service_role;

GRANT EXECUTE ON FUNCTION public.autoruta_prepare_account(uuid, text, text, jsonb, integer) TO service_role;
GRANT EXECUTE ON FUNCTION public.autoruta_finish_account(uuid) TO service_role;


REVOKE ALL ON FUNCTION public.autoruta_audit_account_change() FROM PUBLIC, anon, authenticated, service_role;

COMMIT;
