-- PROPUESTA. Revisar con docs/revision_migraciones_modulo01.md.
-- Parte B sin cambios en auth.users. La sección administrativa requiere la parte A (Prompt 02).
BEGIN;

CREATE TABLE public.autoruta_audit_event (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  occurred_at timestamptz NOT NULL DEFAULT statement_timestamp(),
  module text NOT NULL CHECK (module ~ '^[a-z_]{1,32}$'),
  action text NOT NULL CHECK (action ~ '^[a-z_]{1,64}$'),
  result text NOT NULL CHECK (result IN ('success', 'denied', 'failed', 'submitted')),
  actor_kind text CHECK (actor_kind IN ('empleado', 'cliente')),
  actor_id integer,
  entity_kind text CHECK (entity_kind IN ('empleado', 'cliente')),
  entity_id integer,
  "before" jsonb,
  "after" jsonb,
  CHECK ((actor_kind IS NULL) = (actor_id IS NULL)),
  CHECK ((entity_kind IS NULL) = (entity_id IS NULL))
);
CREATE INDEX autoruta_audit_timestamp ON public.autoruta_audit_event (occurred_at);
CREATE INDEX autoruta_audit_actor ON public.autoruta_audit_event (actor_kind, actor_id, id);
ALTER TABLE public.autoruta_audit_event ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.autoruta_audit_event FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON SEQUENCE public.autoruta_audit_event_id_seq FROM PUBLIC, anon, authenticated, service_role;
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
    'estado', CASE WHEN p_data->>'estado' IN ('activo', 'inactivo') THEN p_data->'estado' END
  )), '{}'::jsonb);
$$;

CREATE FUNCTION public.autoruta_append_audit(p_event jsonb, p_subject uuid DEFAULT NULL)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  actor_kind text := p_event->>'actor_kind';
  actor_id integer := (p_event->>'actor_id')::integer;
BEGIN
  IF p_subject IS NOT NULL THEN
    SELECT a.kind, a.profile_id INTO actor_kind, actor_id FROM public.autoruta_actor_for_subject(p_subject) a;
  END IF;
  INSERT INTO public.autoruta_audit_event (
    module, action, result, actor_kind, actor_id, entity_kind, entity_id, "before", "after"
  ) VALUES (
    p_event->>'module', p_event->>'action', p_event->>'result', actor_kind, actor_id,
    p_event->>'entity_kind', (p_event->>'entity_id')::integer,
    public.autoruta_audit_allowed_values(p_event->'before'),
    public.autoruta_audit_allowed_values(p_event->'after')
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
  IF p_limit < 1 OR p_window < 1 OR p_lock < 1 THEN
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
    new_count := current_state.failures + 1;
    new_window := current_state.window_started;
  END IF;
  IF new_count >= p_limit THEN new_lock := event_time + make_interval(secs => p_lock); END IF;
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
  IF previous_lock > clock_timestamp() THEN RETURN false; END IF;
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
  refreshing boolean NOT NULL DEFAULT false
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
    AND absolute_until > statement_timestamp()
    AND last_activity > statement_timestamp() - make_interval(secs => p_idle);
$$;

CREATE FUNCTION public.autoruta_session_claim(p_digest text, p_idle integer, p_version bigint)
RETURNS boolean LANGUAGE sql SECURITY DEFINER SET search_path = '' AS $$
  WITH changed AS (
    UPDATE public.autoruta_web_session SET refreshing = true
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

-- Auditoría de operaciones PostgreSQL. Aplicar tras la propuesta del Prompt 02.
CREATE OR REPLACE FUNCTION public.autoruta_is_enabled_admin(employee_id integer)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  SELECT EXISTS (
    SELECT 1 FROM public.usuario u
    JOIN public.rol r ON r.id_rol = u.id_rol
    JOIN public.sucursal s ON s.id_sucursal = u.id_sucursal
    JOIN auth.users a ON a.id = u.auth_user_id
    WHERE u.id_usuario = employee_id
      AND lower(btrim(r.nombre)) = 'administrador'
      AND lower(btrim(u.estado)) = 'activo'
      AND (u.bloqueado_hasta IS NULL OR u.bloqueado_hasta <= statement_timestamp())
      AND a.email_confirmed_at IS NOT NULL
      AND (a.banned_until IS NULL OR a.banned_until <= statement_timestamp())
      AND NOT EXISTS (SELECT 1 FROM public.cliente c WHERE c.auth_user_id = a.id)
      AND NOT public.autoruta_access_blocked(a.id)
  );
$$;
REVOKE ALL ON FUNCTION public.autoruta_is_enabled_admin(integer) FROM PUBLIC, anon, authenticated, service_role;

ALTER FUNCTION public.autoruta_update_employee(integer, integer, jsonb) RENAME TO autoruta_update_employee_base;

CREATE FUNCTION public.autoruta_update_employee(actor_id integer, employee_id integer, changes jsonb)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE previous_actor text := current_setting('autoruta.audit_actor', true);
BEGIN
  PERFORM set_config('autoruta.audit_actor', actor_id::text, true);
  PERFORM public.autoruta_update_employee_base(actor_id, employee_id, changes);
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
REVOKE ALL ON FUNCTION public.autoruta_update_employee_base(integer, integer, jsonb) FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON FUNCTION public.autoruta_update_employee(integer, integer, jsonb) FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.autoruta_update_employee(integer, integer, jsonb) TO service_role;
REVOKE ALL ON FUNCTION public.autoruta_audit_account_change() FROM PUBLIC, anon, authenticated, service_role;

COMMIT;
