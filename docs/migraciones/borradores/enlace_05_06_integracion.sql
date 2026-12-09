-- Enlace de la primera fase. Requiere 01–06 verificadas; conserva 05/06 intactas.
BEGIN;
DO $$ BEGIN RAISE EXCEPTION 'Enlace de Clientes bloqueado: validar catálogo, permisos y rollback en copia sintética'; END $$;

CREATE TABLE public.autoruta_customer_status_reason (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  customer integer NOT NULL REFERENCES public.cliente(id_cliente),
  actor integer NOT NULL REFERENCES public.usuario(id_usuario),
  branch integer NOT NULL REFERENCES public.sucursal(id_sucursal),
  previous_state text NOT NULL,
  next_state text NOT NULL CHECK(next_state IN ('activo','inactivo','bloqueado')),
  reason text NOT NULL CHECK(length(btrim(reason)) BETWEEN 1 AND 250),
  occurred_at timestamptz NOT NULL DEFAULT statement_timestamp()
);
ALTER TABLE public.autoruta_customer_status_reason ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.autoruta_customer_status_reason FROM PUBLIC,anon,authenticated,service_role;
REVOKE ALL ON SEQUENCE public.autoruta_customer_status_reason_id_seq FROM PUBLIC,anon,authenticated,service_role;

-- Conservar el append y su filtrado vigente. Reducir las instantáneas personales
-- heredadas de 05 antes del filtro genérico de 06.
ALTER FUNCTION public.autoruta_append_audit(jsonb,uuid) RENAME TO autoruta_append_audit_before_customer_link;
CREATE FUNCTION public.autoruta_append_audit(p_event jsonb,p_subject uuid DEFAULT NULL)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
BEGIN
  IF p_event->>'module'='customers' THEN
    p_event := p_event || jsonb_build_object(
      'before', (CASE WHEN jsonb_typeof(p_event->'before') = 'object' THEN p_event->'before' ELSE '{}'::jsonb END)-ARRAY['nombre','apellido','telefono','numero_licencia','numero_documento'],
      'after', (CASE WHEN jsonb_typeof(p_event->'after') = 'object' THEN p_event->'after' ELSE '{}'::jsonb END)-ARRAY['nombre','apellido','telefono','numero_licencia','numero_documento']
    );
  END IF;
  PERFORM public.autoruta_append_audit_before_customer_link(p_event,p_subject);
END $$;
REVOKE ALL ON FUNCTION public.autoruta_append_audit_before_customer_link(jsonb,uuid) FROM PUBLIC,anon,authenticated,service_role;
REVOKE ALL ON FUNCTION public.autoruta_append_audit(jsonb,uuid) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.autoruta_append_audit(jsonb,uuid) TO service_role;

-- Ampliar el allowlist sin sustituir el filtrado previo para estados de Cliente.
ALTER FUNCTION public.autoruta_audit_allowed_values(jsonb) RENAME TO autoruta_audit_values_before_customer_link;
CREATE FUNCTION public.autoruta_audit_allowed_values(p_data jsonb)
RETURNS jsonb LANGUAGE sql IMMUTABLE SET search_path='' AS $$
  SELECT nullif(coalesce(public.autoruta_audit_values_before_customer_link(p_data),'{}') ||
    CASE WHEN p_data->>'estado'='bloqueado' THEN '{"estado":"bloqueado"}'::jsonb ELSE '{}'::jsonb END, '{}');
$$;
REVOKE ALL ON FUNCTION public.autoruta_audit_allowed_values(jsonb),public.autoruta_audit_values_before_customer_link(jsonb)
  FROM PUBLIC,anon,authenticated,service_role;
-- Recompilar el escritor interno tras cambiar los nombres para resolver el nuevo filtro.
DO $$ BEGIN EXECUTE pg_get_functiondef('public.autoruta_append_audit_before_customer_link(jsonb,uuid)'::regprocedure); END $$;

CREATE FUNCTION public.autoruta_customer_write_checked(p_action text,p_actor integer,p_customer integer,p_values jsonb)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE branch integer; current_state text; reason text; result jsonb;
BEGIN
  IF p_action IS NULL OR p_action NOT IN ('edit','update_status','update_license')
     OR jsonb_typeof(p_values) IS DISTINCT FROM 'object'
  THEN RAISE EXCEPTION USING ERRCODE='AR422'; END IF;
  SELECT u.id_sucursal INTO branch FROM public.usuario u JOIN auth.users a ON a.id=u.auth_user_id
    JOIN public.rol r USING(id_rol)
    WHERE u.id_usuario=p_actor AND lower(btrim(u.estado))='activo' AND a.email_confirmed_at IS NOT NULL
      AND (a.banned_until IS NULL OR a.banned_until<=statement_timestamp())
      AND (u.bloqueado_hasta IS NULL OR u.bloqueado_hasta<=statement_timestamp())
      AND NOT public.autoruta_access_blocked(a.id)
      AND (lower(btrim(r.nombre))='administrador' OR
        (lower(btrim(r.nombre))='vendedor' AND p_action IN ('edit','update_license')));
  IF branch IS NULL THEN RAISE EXCEPTION USING ERRCODE='AR403'; END IF;
  SELECT estado INTO current_state FROM public.cliente WHERE id_cliente=p_customer FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION USING ERRCODE='AR404'; END IF;
  IF p_action='update_status' THEN
    reason:=btrim(p_values->>'motivo');
    IF coalesce(length(reason),0) NOT BETWEEN 1 AND 250 OR p_values-'motivo'-'estado'<>'{}'::jsonb
    THEN RAISE EXCEPTION USING ERRCODE='AR422'; END IF;
  END IF;
  result:=public.autoruta_write_customer(p_action,p_actor,p_customer,p_values-'motivo');
  IF p_action='update_status' AND current_state IS DISTINCT FROM result->>'estado' THEN
    INSERT INTO public.autoruta_customer_status_reason(customer,actor,branch,previous_state,next_state,reason)
      VALUES(p_customer,p_actor,branch,current_state,result->>'estado',reason);
  END IF;
  RETURN jsonb_build_object('id_cliente',p_customer);
END $$;

CREATE FUNCTION public.autoruta_customer_self_update(p_customer integer,p_values jsonb)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE c public.cliente;
BEGIN
  IF jsonb_typeof(p_values) IS DISTINCT FROM 'object' OR p_values='{}'::jsonb
    OR p_values-ARRAY['nombre','apellido','telefono']<>'{}'::jsonb
    OR EXISTS(SELECT 1 FROM jsonb_each(p_values) AS item(key,value)
      WHERE jsonb_typeof(item.value)<>'string' OR LENGTH(btrim(item.value #>> '{}')) NOT BETWEEN 1 AND
        (CASE WHEN item.key='telefono' THEN 30 ELSE 100 END))
    OR (p_values ? 'telefono' AND length(regexp_replace(p_values->>'telefono','[^0-9]','','g')) NOT BETWEEN 6 AND 15)
  THEN RAISE EXCEPTION USING ERRCODE='AR422'; END IF;
  SELECT c0.* INTO c FROM public.cliente c0 JOIN auth.users a ON a.id=c0.auth_user_id
    WHERE c0.id_cliente=p_customer AND lower(btrim(c0.estado))='activo'
      AND a.email_confirmed_at IS NOT NULL AND (a.banned_until IS NULL OR a.banned_until<=statement_timestamp())
      AND NOT public.autoruta_access_blocked(a.id)
      AND NOT EXISTS(SELECT 1 FROM public.usuario u WHERE u.auth_user_id=a.id)
    FOR UPDATE OF c0;
  IF NOT FOUND THEN RAISE EXCEPTION USING ERRCODE='AR404'; END IF;
  UPDATE public.cliente SET nombre=coalesce(p_values->>'nombre',nombre),
    apellido=coalesce(p_values->>'apellido',apellido),telefono=coalesce(p_values->>'telefono',telefono)
    WHERE id_cliente=p_customer;
  PERFORM public.autoruta_append_audit(jsonb_build_object(
    'module','customers','action','self_edit','result','success','actor_kind','cliente',
    'actor_id',p_customer,'entity_kind','cliente','entity_id',p_customer::text));
END $$;

REVOKE ALL ON FUNCTION public.autoruta_write_customer(text,integer,integer,jsonb),
  public.autoruta_customer_write_checked(text,integer,integer,jsonb),public.autoruta_customer_self_update(integer,jsonb)
  FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.autoruta_customer_write_checked(text,integer,integer,jsonb),
  public.autoruta_customer_self_update(integer,jsonb) TO service_role;
COMMIT;
