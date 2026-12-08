-- PROPUESTA. Validar en una instancia aislada antes de autorizar su aplicación.
-- Los índices rechazan duplicados existentes. Revisarlos sin modificar los registros.
BEGIN;
ALTER TABLE public.usuario ALTER COLUMN password DROP NOT NULL;
ALTER TABLE public.cliente
  ALTER COLUMN password DROP NOT NULL,
  ALTER COLUMN numero_licencia DROP NOT NULL,
  ALTER COLUMN vencimiento_licencia DROP NOT NULL;

CREATE UNIQUE INDEX autoruta_employee_email_unique
  ON public.usuario (lower(btrim(email))) WHERE email IS NOT NULL;
CREATE UNIQUE INDEX autoruta_employee_username_unique
  ON public.usuario (lower(btrim(usuario)));
CREATE UNIQUE INDEX autoruta_customer_email_unique
  ON public.cliente (lower(btrim(email)));
CREATE UNIQUE INDEX autoruta_customer_document_unique
  ON public.cliente (upper(btrim(tipo_documento)), upper(btrim(numero_documento)));

CREATE TABLE public.autoruta_account_ticket (
  id uuid PRIMARY KEY,
  kind text NOT NULL CHECK (kind IN ('employee', 'customer')),
  account_email text,
  profile jsonb,
  actor_id integer,
  profile_id integer,
  expires_at timestamptz NOT NULL DEFAULT (now() + interval '5 minutes')
);
CREATE INDEX autoruta_pending_ticket_expiry
  ON public.autoruta_account_ticket (expires_at) WHERE profile IS NOT NULL;
ALTER TABLE public.autoruta_account_ticket ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.autoruta_account_ticket FROM PUBLIC, anon, authenticated, service_role;

CREATE FUNCTION public.autoruta_is_enabled_admin(employee_id integer)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  SELECT EXISTS (
    SELECT 1 FROM public.usuario u
    JOIN public.rol r ON r.id_rol = u.id_rol
    JOIN public.sucursal s ON s.id_sucursal = u.id_sucursal
    JOIN auth.users a ON a.id = u.auth_user_id
    WHERE u.id_usuario = employee_id
      AND lower(btrim(r.nombre)) = 'administrador'
      AND lower(btrim(u.estado)) = 'activo'
      AND (u.bloqueado_hasta IS NULL OR u.bloqueado_hasta <= now())
      AND a.email_confirmed_at IS NOT NULL
      AND (a.banned_until IS NULL OR a.banned_until <= now())
      AND NOT EXISTS (SELECT 1 FROM public.cliente c WHERE c.auth_user_id = a.id)
  );
$$;

CREATE FUNCTION public.autoruta_prepare_account(
  ticket uuid, kind text, account_email text, profile jsonb, actor_id integer
) RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
BEGIN
  IF kind = 'employee' AND NOT public.autoruta_is_enabled_admin(actor_id) THEN
    RAISE EXCEPTION USING ERRCODE = 'AR403';
  END IF;
  IF EXISTS (SELECT 1 FROM auth.users a WHERE lower(a.email) = account_email)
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

  -- Elimina PII de solicitudes vencidas y conserva su fila técnica para diagnóstico.
  UPDATE public.autoruta_account_ticket t
    SET profile = NULL, account_email = NULL, actor_id = NULL
    WHERE t.expires_at <= now() AND t.profile IS NOT NULL;
  INSERT INTO public.autoruta_account_ticket (id, kind, account_email, profile, actor_id)
  VALUES (ticket, kind, account_email, profile, actor_id);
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
    WHERE t.id = ticket::uuid AND t.account_email = lower(NEW.email)
      AND t.profile IS NOT NULL AND t.expires_at > now()
    FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION USING ERRCODE = 'AR409';
  END IF;

  IF pending.kind = 'employee' THEN
    LOCK TABLE public.usuario IN SHARE ROW EXCLUSIVE MODE;
    IF NOT public.autoruta_is_enabled_admin(pending.actor_id) THEN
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

CREATE TRIGGER autoruta_link_new_identity
AFTER INSERT ON auth.users FOR EACH ROW EXECUTE FUNCTION public.autoruta_link_new_identity();

CREATE FUNCTION public.autoruta_finish_account(ticket uuid)
RETURNS integer LANGUAGE sql SECURITY DEFINER SET search_path = '' AS $$
  UPDATE public.autoruta_account_ticket
    SET profile = NULL, account_email = NULL, actor_id = NULL
    WHERE id = ticket
    RETURNING profile_id;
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

CREATE CONSTRAINT TRIGGER autoruta_require_email_confirmation
AFTER INSERT ON auth.users DEFERRABLE INITIALLY DEFERRED
FOR EACH ROW EXECUTE FUNCTION public.autoruta_require_email_confirmation();

CREATE FUNCTION public.autoruta_update_employee(
  actor_id integer, employee_id integer, changes jsonb
) RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  target public.usuario;
  was_admin boolean;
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

  was_admin := public.autoruta_is_enabled_admin(employee_id);
  UPDATE public.usuario SET
    nombre = coalesce(changes->>'nombre', nombre),
    usuario = coalesce(changes->>'usuario', usuario),
    id_rol = coalesce((changes->>'id_rol')::integer, id_rol),
    id_sucursal = coalesce((changes->>'id_sucursal')::integer, id_sucursal),
    estado = coalesce(changes->>'estado', estado)
  WHERE id_usuario = employee_id;

  IF was_admin AND NOT EXISTS (
    SELECT 1 FROM public.usuario u WHERE public.autoruta_is_enabled_admin(u.id_usuario)
  ) THEN
    RAISE EXCEPTION USING ERRCODE = 'AR412';
  END IF;
END;
$$;

REVOKE ALL ON FUNCTION public.autoruta_is_enabled_admin(integer) FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON FUNCTION public.autoruta_prepare_account(uuid, text, text, jsonb, integer) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.autoruta_link_new_identity() FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON FUNCTION public.autoruta_require_email_confirmation() FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON FUNCTION public.autoruta_finish_account(uuid) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.autoruta_update_employee(integer, integer, jsonb) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.autoruta_prepare_account(uuid, text, text, jsonb, integer) TO service_role;
GRANT EXECUTE ON FUNCTION public.autoruta_finish_account(uuid) TO service_role;
GRANT EXECUTE ON FUNCTION public.autoruta_update_employee(integer, integer, jsonb) TO service_role;
COMMIT;
