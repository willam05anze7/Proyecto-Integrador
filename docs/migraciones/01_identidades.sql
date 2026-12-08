-- Validar primero en PostgreSQL/Supabase aislado.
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

CREATE FUNCTION public.autoruta_is_recoverable_admin(employee_id integer)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  SELECT EXISTS (
    SELECT 1 FROM public.usuario u
    JOIN public.rol r ON r.id_rol = u.id_rol
    JOIN public.sucursal s ON s.id_sucursal = u.id_sucursal
    JOIN auth.users a ON a.id = u.auth_user_id
    WHERE u.id_usuario = employee_id
      AND r.id_rol = 2 AND lower(btrim(r.nombre)) = 'administrador'
      AND lower(btrim(u.estado)) = 'activo'
      AND a.email_confirmed_at IS NOT NULL
      AND (a.banned_until IS NULL OR a.banned_until <= statement_timestamp())
      AND NOT EXISTS (SELECT 1 FROM public.cliente c WHERE c.auth_user_id = a.id)
  );
$$;

CREATE UNIQUE INDEX autoruta_pending_email_unique
  ON public.autoruta_account_ticket (account_email) WHERE profile IS NOT NULL;

-- Reservas temporales de claves normalizadas mientras Auth confirma la identidad.
CREATE UNIQUE INDEX autoruta_pending_username_unique
  ON public.autoruta_account_ticket (lower(btrim(profile->>'usuario')))
  WHERE kind = 'employee' AND profile IS NOT NULL;
CREATE UNIQUE INDEX autoruta_pending_document_unique
  ON public.autoruta_account_ticket (
    upper(btrim(profile->>'tipo_documento')), upper(btrim(profile->>'numero_documento'))
  ) WHERE kind = 'customer' AND profile IS NOT NULL;

REVOKE ALL ON FUNCTION public.autoruta_is_recoverable_admin(integer) FROM PUBLIC, anon, authenticated, service_role;

COMMIT;
