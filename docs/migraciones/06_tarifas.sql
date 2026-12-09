-- Revisar y probar en PostgreSQL/Supabase aislado. No ejecutar en producción sin coordinación.
BEGIN;

DO $$
BEGIN
  IF to_regprocedure('public.autoruta_append_audit(jsonb,uuid)') IS NULL
    OR to_regprocedure('public.autoruta_is_enabled_admin(integer)') IS NULL THEN
    RAISE EXCEPTION 'Faltan los pasos de auditoría o seguridad';
  END IF;
END;
$$;

CREATE TABLE public.autoruta_tarifa_categoria (
  id_categoria integer PRIMARY KEY REFERENCES public.categoria(id_categoria),
  tarifa_dia numeric(12,2) NOT NULL CHECK (tarifa_dia > 0),
  tarifa_semana numeric(12,2) NOT NULL DEFAULT 0 CHECK (tarifa_semana >= 0),
  tarifa_mes numeric(12,2) NOT NULL DEFAULT 0 CHECK (tarifa_mes >= 0),
  actualizado_en timestamptz NOT NULL DEFAULT statement_timestamp()
);

CREATE TABLE public.autoruta_plan_kilometraje (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  nombre text NOT NULL UNIQUE CHECK (length(btrim(nombre)) BETWEEN 1 AND 100),
  kilometros_diarios integer NOT NULL CHECK (kilometros_diarios >= 0),
  costo_diario numeric(12,2) NOT NULL CHECK (costo_diario >= 0),
  costo_kilometro_adicional numeric(12,2) NOT NULL CHECK (costo_kilometro_adicional >= 0),
  activo boolean NOT NULL DEFAULT true,
  creado_en timestamptz NOT NULL DEFAULT statement_timestamp()
);

CREATE TABLE public.autoruta_regla_descuento (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  nombre text NOT NULL UNIQUE CHECK (length(btrim(nombre)) BETWEEN 1 AND 100),
  porcentaje numeric(5,2) NOT NULL CHECK (porcentaje > 0 AND porcentaje <= 100),
  fecha_inicio date,
  fecha_fin date,
  activo boolean NOT NULL DEFAULT true,
  creado_en timestamptz NOT NULL DEFAULT statement_timestamp(),
  CHECK (fecha_inicio IS NULL OR fecha_fin IS NULL OR fecha_inicio <= fecha_fin)
);

CREATE TABLE public.autoruta_solicitud_descuento (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  solicitante integer NOT NULL REFERENCES public.usuario(id_usuario),
  porcentaje numeric(5,2) NOT NULL CHECK (porcentaje > 0 AND porcentaje <= 100),
  subtotal numeric(12,2) NOT NULL CHECK (subtotal > 0),
  huella_cotizacion text NOT NULL CHECK (huella_cotizacion ~ '^[0-9a-f]{64}$'),
  motivo text NOT NULL CHECK (length(btrim(motivo)) BETWEEN 3 AND 500),
  estado text NOT NULL DEFAULT 'pendiente' CHECK (estado IN ('pendiente', 'aprobada', 'rechazada')),
  aprobador integer REFERENCES public.usuario(id_usuario),
  solicitada_en timestamptz NOT NULL DEFAULT statement_timestamp(),
  decidida_en timestamptz,
  CHECK ((estado = 'pendiente' AND aprobador IS NULL AND decidida_en IS NULL)
      OR (estado <> 'pendiente' AND aprobador IS NOT NULL AND decidida_en IS NOT NULL))
);
CREATE INDEX autoruta_discount_requests_pending
  ON public.autoruta_solicitud_descuento (solicitada_en, id) WHERE estado = 'pendiente';

ALTER TABLE public.autoruta_tarifa_categoria ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.autoruta_plan_kilometraje ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.autoruta_regla_descuento ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.autoruta_solicitud_descuento ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.autoruta_tarifa_categoria, public.autoruta_plan_kilometraje,
  public.autoruta_regla_descuento, public.autoruta_solicitud_descuento
  FROM PUBLIC, anon, authenticated, service_role;
GRANT SELECT ON public.autoruta_tarifa_categoria, public.autoruta_plan_kilometraje,
  public.autoruta_regla_descuento, public.autoruta_solicitud_descuento TO service_role;

ALTER TABLE public.autoruta_audit_event DROP CONSTRAINT autoruta_audit_event_entity_kind_check;
ALTER TABLE public.autoruta_audit_event ADD CONSTRAINT autoruta_audit_event_entity_kind_check
  CHECK (entity_kind IN ('empleado', 'cliente', 'sucursal', 'telefono_sucursal', 'categoria',
    'modelo', 'vehiculo', 'seguro', 'accesorio', 'documento', 'rastreador', 'traslado',
    'tarifa_categoria', 'temporada', 'extra', 'plan_kilometraje', 'regla_descuento', 'solicitud_descuento'));
DO $$
DECLARE
  original name;
BEGIN
  -- PostgreSQL puede dar un nombre de tabla al CHECK del paso 02 porque usa dos columnas.
  SELECT conname INTO STRICT original
  FROM pg_constraint
  WHERE conrelid = 'public.autoruta_audit_event'::regclass AND contype = 'c'
    AND pg_get_constraintdef(oid) LIKE '%CASE%entity_id ~%';
  EXECUTE format('ALTER TABLE public.autoruta_audit_event DROP CONSTRAINT %I', original);
END;
$$;
ALTER TABLE public.autoruta_audit_event ADD CONSTRAINT autoruta_audit_event_entity_id_check CHECK (
  CASE WHEN entity_kind IN ('documento', 'plan_kilometraje', 'regla_descuento', 'solicitud_descuento')
    THEN entity_id ~ '^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$'
    ELSE entity_id ~ '^[1-9][0-9]{0,9}$' END
);

CREATE OR REPLACE FUNCTION public.autoruta_audit_allowed_values(p_data jsonb)
RETURNS jsonb LANGUAGE sql IMMUTABLE SET search_path = '' AS $$
  SELECT nullif(jsonb_strip_nulls(jsonb_build_object(
    'id_rol', CASE WHEN jsonb_typeof(p_data->'id_rol') = 'number' THEN p_data->'id_rol' END,
    'id_sucursal', CASE WHEN jsonb_typeof(p_data->'id_sucursal') = 'number' THEN p_data->'id_sucursal' END,
    'estado', CASE WHEN p_data->>'estado' IN ('activo', 'inactivo') THEN p_data->'estado' END,
    'nombre_sucursal', CASE WHEN jsonb_typeof(p_data->'nombre_sucursal') = 'string' THEN p_data->'nombre_sucursal' END,
    'direccion_sucursal', CASE WHEN jsonb_typeof(p_data->'direccion_sucursal') = 'string' THEN p_data->'direccion_sucursal' END,
    'nombre_categoria', CASE WHEN jsonb_typeof(p_data->'nombre_categoria') = 'string' THEN p_data->'nombre_categoria' END,
    'experiencia_minima_anos', CASE WHEN jsonb_typeof(p_data->'experiencia_minima_anos') = 'number' THEN p_data->'experiencia_minima_anos' END,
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
    'tipo_documento_vehicular', CASE WHEN p_data->>'tipo_documento_vehicular' IN ('impuesto','revision_tecnica') THEN p_data->'tipo_documento_vehicular' END,
    'horarios', CASE WHEN jsonb_typeof(p_data->'horarios') = 'array' THEN (
      SELECT coalesce(jsonb_agg(jsonb_build_object(
        'dia_semana', item->'dia_semana', 'hora_apertura', item->'hora_apertura',
        'hora_cierre', item->'hora_cierre', 'cerrado', item->'cerrado'
      ) ORDER BY position), '[]'::jsonb)
      FROM jsonb_array_elements(p_data->'horarios') WITH ORDINALITY AS records(item, position)
    ) END,
    'nombre', CASE WHEN jsonb_typeof(p_data->'nombre') = 'string' THEN p_data->'nombre' END,
    'fecha_inicio', CASE WHEN jsonb_typeof(p_data->'fecha_inicio') = 'string' THEN p_data->'fecha_inicio' END,
    'fecha_fin', CASE WHEN jsonb_typeof(p_data->'fecha_fin') = 'string' THEN p_data->'fecha_fin' END,
    'porcentaje_incremento', CASE WHEN jsonb_typeof(p_data->'porcentaje_incremento') = 'number' THEN p_data->'porcentaje_incremento' END,
    'costo_unitario', CASE WHEN jsonb_typeof(p_data->'costo_unitario') = 'number' THEN p_data->'costo_unitario' END,
    'kilometros_diarios', CASE WHEN jsonb_typeof(p_data->'kilometros_diarios') = 'number' THEN p_data->'kilometros_diarios' END,
    'costo_diario', CASE WHEN jsonb_typeof(p_data->'costo_diario') = 'number' THEN p_data->'costo_diario' END,
    'costo_kilometro_adicional', CASE WHEN jsonb_typeof(p_data->'costo_kilometro_adicional') = 'number' THEN p_data->'costo_kilometro_adicional' END,
    'porcentaje', CASE WHEN jsonb_typeof(p_data->'porcentaje') = 'number' THEN p_data->'porcentaje' END,
    'motivo', CASE WHEN jsonb_typeof(p_data->'motivo') = 'string' THEN p_data->'motivo' END,
    'estado_solicitud', CASE WHEN p_data->>'estado_solicitud' IN ('pendiente','aprobada','rechazada') THEN p_data->'estado_solicitud' END
  )), '{}'::jsonb);
$$;

CREATE FUNCTION public.autoruta_pricing_write(
  p_action text, p_actor integer, p_kind text, p_item text, p_values jsonb
) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  result jsonb;
  before_values jsonb;
  after_values jsonb;
  entity text;
  entity_id text;
  category_id integer;
  season_id integer;
  extra_id integer;
  plan_id uuid;
  discount_id uuid;
  season public.temporada;
  extra public.extra;
  plan public.autoruta_plan_kilometraje;
  discount public.autoruta_regla_descuento;
  start_on date;
  end_on date;
BEGIN
  IF NOT public.autoruta_is_enabled_admin(p_actor) THEN RAISE EXCEPTION USING ERRCODE = 'AR403'; END IF;
  IF jsonb_typeof(p_values) IS DISTINCT FROM 'object' THEN RAISE EXCEPTION USING ERRCODE = 'AR422'; END IF;

  CASE p_kind
    WHEN 'rates' THEN
      category_id := coalesce(nullif(p_item, '')::integer, nullif(p_values->>'id_categoria', '')::integer);
      IF category_id IS NULL OR category_id <= 0 OR (p_action <> 'delete' AND (
        coalesce((p_values->>'tarifa_dia')::numeric, 0) <= 0
        OR coalesce((p_values->>'tarifa_semana')::numeric, 0) < 0
        OR coalesce((p_values->>'tarifa_mes')::numeric, 0) < 0)) THEN
        RAISE EXCEPTION USING ERRCODE = 'AR422';
      END IF;
      SELECT to_jsonb(r) INTO before_values FROM public.autoruta_tarifa_categoria r WHERE r.id_categoria = category_id FOR UPDATE;
      IF p_action = 'delete' THEN
        IF before_values IS NULL THEN RAISE EXCEPTION USING ERRCODE = 'AR404'; END IF;
        DELETE FROM public.autoruta_tarifa_categoria WHERE id_categoria = category_id;
        result := jsonb_build_object('id_categoria', category_id);
        after_values := NULL;
      ELSIF p_action IN ('create', 'update', 'upsert') THEN
        INSERT INTO public.autoruta_tarifa_categoria(id_categoria, tarifa_dia, tarifa_semana, tarifa_mes, actualizado_en)
        VALUES (category_id, (p_values->>'tarifa_dia')::numeric,
          coalesce((p_values->>'tarifa_semana')::numeric, 0), coalesce((p_values->>'tarifa_mes')::numeric, 0), statement_timestamp())
        ON CONFLICT (id_categoria) DO UPDATE SET tarifa_dia = excluded.tarifa_dia,
          tarifa_semana = excluded.tarifa_semana, tarifa_mes = excluded.tarifa_mes,
          actualizado_en = statement_timestamp()
        RETURNING jsonb_build_object('id_categoria', id_categoria, 'tarifa_dia', tarifa_dia,
          'tarifa_semana', tarifa_semana, 'tarifa_mes', tarifa_mes, 'actualizado_en', actualizado_en)
          INTO result;
        after_values := result;
      ELSE RAISE EXCEPTION USING ERRCODE = 'AR422';
      END IF;
      entity := 'tarifa_categoria'; entity_id := category_id::text;

    WHEN 'seasons' THEN
      LOCK TABLE public.temporada IN SHARE ROW EXCLUSIVE MODE;
      season_id := nullif(p_item, '')::integer;
      SELECT * INTO season FROM public.temporada WHERE id_temporada = season_id FOR UPDATE;
      IF season_id IS NOT NULL AND NOT FOUND THEN RAISE EXCEPTION USING ERRCODE = 'AR404'; END IF;
      IF p_action = 'delete' THEN
        before_values := to_jsonb(season);
        DELETE FROM public.temporada WHERE id_temporada = season_id;
        result := jsonb_build_object('id_temporada', season_id);
        after_values := NULL;
      ELSIF p_action IN ('create', 'update') THEN
        start_on := (p_values->>'fecha_inicio')::date;
        end_on := (p_values->>'fecha_fin')::date;
        IF length(btrim(coalesce(p_values->>'nombre', ''))) NOT BETWEEN 1 AND 100
          OR start_on IS NULL OR end_on < start_on
          OR coalesce((p_values->>'porcentaje_incremento')::numeric, -1) < 0 THEN
          RAISE EXCEPTION USING ERRCODE = 'AR422';
        END IF;
        IF EXISTS (SELECT 1 FROM public.temporada s WHERE s.id_temporada <> coalesce(season_id, -1)
          AND daterange(s.fecha_inicio, s.fecha_fin, '[]') && daterange(start_on, end_on, '[]')) THEN
          RAISE EXCEPTION USING ERRCODE = 'AR409';
        END IF;
        IF season_id IS NULL THEN
          INSERT INTO public.temporada(nombre, fecha_inicio, fecha_fin, porcentaje_incremento)
          VALUES (btrim(p_values->>'nombre'), start_on, end_on, (p_values->>'porcentaje_incremento')::numeric)
          RETURNING * INTO season;
        ELSE
          before_values := to_jsonb(season);
          UPDATE public.temporada SET nombre=btrim(p_values->>'nombre'), fecha_inicio=start_on,
            fecha_fin=end_on, porcentaje_incremento=(p_values->>'porcentaje_incremento')::numeric
          WHERE id_temporada=season_id RETURNING * INTO season;
        END IF;
        result := to_jsonb(season); after_values := result;
      ELSE RAISE EXCEPTION USING ERRCODE = 'AR422';
      END IF;
      entity := 'temporada'; entity_id := coalesce(season_id, (result->>'id_temporada')::integer)::text;

    WHEN 'extras' THEN
      extra_id := nullif(p_item, '')::integer;
      SELECT * INTO extra FROM public.extra WHERE id_extra = extra_id FOR UPDATE;
      IF extra_id IS NOT NULL AND NOT FOUND THEN RAISE EXCEPTION USING ERRCODE = 'AR404'; END IF;
      IF p_action = 'delete' THEN
        before_values := to_jsonb(extra);
        DELETE FROM public.extra WHERE id_extra = extra_id;
        result := jsonb_build_object('id_extra', extra_id);
        after_values := NULL;
      ELSIF p_action IN ('create', 'update') THEN
        IF length(btrim(coalesce(p_values->>'nombre', ''))) NOT BETWEEN 1 AND 100
          OR coalesce((p_values->>'costo_unitario')::numeric, -1) < 0 THEN
          RAISE EXCEPTION USING ERRCODE = 'AR422';
        END IF;
        IF extra_id IS NULL THEN
          INSERT INTO public.extra(nombre, costo_unitario) VALUES
            (btrim(p_values->>'nombre'), (p_values->>'costo_unitario')::numeric) RETURNING * INTO extra;
        ELSE
          before_values := to_jsonb(extra);
          UPDATE public.extra SET nombre=btrim(p_values->>'nombre'), costo_unitario=(p_values->>'costo_unitario')::numeric
            WHERE id_extra=extra_id RETURNING * INTO extra;
        END IF;
        result := to_jsonb(extra); after_values := result;
      ELSE RAISE EXCEPTION USING ERRCODE = 'AR422';
      END IF;
      entity := 'extra'; entity_id := coalesce(extra_id, (result->>'id_extra')::integer)::text;

    WHEN 'mileage' THEN
      plan_id := nullif(p_item, '')::uuid;
      SELECT * INTO plan FROM public.autoruta_plan_kilometraje WHERE id = plan_id FOR UPDATE;
      IF plan_id IS NOT NULL AND NOT FOUND THEN RAISE EXCEPTION USING ERRCODE = 'AR404'; END IF;
      IF p_action = 'delete' THEN
        before_values := to_jsonb(plan);
        DELETE FROM public.autoruta_plan_kilometraje WHERE id = plan_id;
        result := jsonb_build_object('id', plan_id);
        after_values := NULL;
      ELSIF p_action IN ('create', 'update') THEN
        IF length(btrim(coalesce(p_values->>'nombre', ''))) NOT BETWEEN 1 AND 100
          OR coalesce((p_values->>'kilometros_diarios')::integer, -1) < 0
          OR coalesce((p_values->>'costo_diario')::numeric, -1) < 0
          OR coalesce((p_values->>'costo_kilometro_adicional')::numeric, -1) < 0
          OR jsonb_typeof(p_values->'activo') IS DISTINCT FROM 'boolean' THEN
          RAISE EXCEPTION USING ERRCODE = 'AR422';
        END IF;
        IF plan_id IS NULL THEN
          INSERT INTO public.autoruta_plan_kilometraje(nombre, kilometros_diarios, costo_diario, costo_kilometro_adicional, activo)
          VALUES (btrim(p_values->>'nombre'), (p_values->>'kilometros_diarios')::integer,
            (p_values->>'costo_diario')::numeric, (p_values->>'costo_kilometro_adicional')::numeric,
            (p_values->>'activo')::boolean) RETURNING * INTO plan;
        ELSE
          before_values := to_jsonb(plan);
          UPDATE public.autoruta_plan_kilometraje SET nombre=btrim(p_values->>'nombre'),
            kilometros_diarios=(p_values->>'kilometros_diarios')::integer,
            costo_diario=(p_values->>'costo_diario')::numeric,
            costo_kilometro_adicional=(p_values->>'costo_kilometro_adicional')::numeric,
            activo=(p_values->>'activo')::boolean WHERE id=plan_id RETURNING * INTO plan;
        END IF;
        result := to_jsonb(plan); after_values := result;
      ELSE RAISE EXCEPTION USING ERRCODE = 'AR422';
      END IF;
      entity := 'plan_kilometraje'; entity_id := coalesce(plan_id, (result->>'id')::uuid)::text;

    WHEN 'discounts' THEN
      discount_id := nullif(p_item, '')::uuid;
      SELECT * INTO discount FROM public.autoruta_regla_descuento WHERE id = discount_id FOR UPDATE;
      IF discount_id IS NOT NULL AND NOT FOUND THEN RAISE EXCEPTION USING ERRCODE = 'AR404'; END IF;
      IF p_action = 'delete' THEN
        before_values := to_jsonb(discount);
        DELETE FROM public.autoruta_regla_descuento WHERE id = discount_id;
        result := jsonb_build_object('id', discount_id);
        after_values := NULL;
      ELSIF p_action IN ('create', 'update') THEN
        IF length(btrim(coalesce(p_values->>'nombre', ''))) NOT BETWEEN 1 AND 100
          OR coalesce((p_values->>'porcentaje')::numeric, 0) <= 0
          OR (p_values->>'porcentaje')::numeric > 100
          OR jsonb_typeof(p_values->'activo') IS DISTINCT FROM 'boolean'
          OR ((p_values->>'fecha_inicio') IS NOT NULL AND (p_values->>'fecha_fin') IS NOT NULL
            AND (p_values->>'fecha_fin')::date < (p_values->>'fecha_inicio')::date) THEN
          RAISE EXCEPTION USING ERRCODE = 'AR422';
        END IF;
        IF discount_id IS NULL THEN
          INSERT INTO public.autoruta_regla_descuento(nombre, porcentaje, fecha_inicio, fecha_fin, activo)
          VALUES (btrim(p_values->>'nombre'), (p_values->>'porcentaje')::numeric,
            nullif(p_values->>'fecha_inicio','')::date, nullif(p_values->>'fecha_fin','')::date,
            (p_values->>'activo')::boolean) RETURNING * INTO discount;
        ELSE
          before_values := to_jsonb(discount);
          UPDATE public.autoruta_regla_descuento SET nombre=btrim(p_values->>'nombre'),
            porcentaje=(p_values->>'porcentaje')::numeric, fecha_inicio=nullif(p_values->>'fecha_inicio','')::date,
            fecha_fin=nullif(p_values->>'fecha_fin','')::date, activo=(p_values->>'activo')::boolean
            WHERE id=discount_id RETURNING * INTO discount;
        END IF;
        result := to_jsonb(discount); after_values := result;
      ELSE RAISE EXCEPTION USING ERRCODE = 'AR422';
      END IF;
      entity := 'regla_descuento'; entity_id := coalesce(discount_id, (result->>'id')::uuid)::text;
    ELSE
      RAISE EXCEPTION USING ERRCODE = 'AR422';
  END CASE;

  PERFORM public.autoruta_append_audit(jsonb_build_object(
    'module', 'pricing', 'action', p_action, 'result', 'success',
    'actor_kind', 'empleado', 'actor_id', p_actor,
    'entity_kind', entity, 'entity_id', entity_id,
    'before', before_values, 'after', after_values
  ));
  RETURN result;
EXCEPTION WHEN data_exception OR not_null_violation OR check_violation THEN
  RAISE EXCEPTION USING ERRCODE = 'AR422';
END;
$$;

CREATE FUNCTION public.autoruta_pricing_submit_discount(
  p_actor integer, p_percentage numeric, p_subtotal numeric, p_fingerprint text, p_reason text
) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  actor_role text;
  request public.autoruta_solicitud_descuento;
BEGIN
  SELECT lower(btrim(r.nombre)) INTO actor_role FROM public.usuario u
    JOIN public.rol r ON r.id_rol = u.id_rol
    JOIN auth.users a ON a.id = u.auth_user_id
    WHERE u.id_usuario = p_actor AND lower(btrim(u.estado)) = 'activo'
      AND (u.bloqueado_hasta IS NULL OR u.bloqueado_hasta <= statement_timestamp())
      AND a.email_confirmed_at IS NOT NULL AND (a.banned_until IS NULL OR a.banned_until <= statement_timestamp())
      AND NOT public.autoruta_access_blocked(a.id)
      AND NOT EXISTS (SELECT 1 FROM public.cliente c WHERE c.auth_user_id = a.id);
  IF actor_role NOT IN ('vendedor', 'cajero') OR actor_role IS NULL
    OR p_percentage <= 0 OR p_percentage > 100 OR p_subtotal <= 0
    OR p_fingerprint !~ '^[0-9a-f]{64}$' OR length(btrim(p_reason)) NOT BETWEEN 3 AND 500 THEN
    RAISE EXCEPTION USING ERRCODE = 'AR403';
  END IF;
  INSERT INTO public.autoruta_solicitud_descuento(solicitante, porcentaje, subtotal, huella_cotizacion, motivo)
  VALUES (p_actor, p_percentage, p_subtotal, p_fingerprint, btrim(p_reason)) RETURNING * INTO request;
  PERFORM public.autoruta_append_audit(jsonb_build_object(
    'module','pricing','action','request_discount','result','submitted','actor_kind','empleado','actor_id',p_actor,
    'entity_kind','solicitud_descuento','entity_id',request.id,'after',jsonb_build_object(
      'porcentaje',request.porcentaje,'motivo',request.motivo,'estado_solicitud',request.estado
    )
  ));
  RETURN jsonb_build_object('id',request.id,'porcentaje',request.porcentaje,'estado',request.estado,
    'motivo',request.motivo,'solicitada_en',request.solicitada_en);
END;
$$;

CREATE FUNCTION public.autoruta_pricing_decide_discount(
  p_actor integer, p_request uuid, p_approved boolean
) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  request public.autoruta_solicitud_descuento;
BEGIN
  IF NOT public.autoruta_is_enabled_admin(p_actor) THEN RAISE EXCEPTION USING ERRCODE = 'AR403'; END IF;
  SELECT * INTO request FROM public.autoruta_solicitud_descuento WHERE id = p_request FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION USING ERRCODE = 'AR404'; END IF;
  IF request.estado <> 'pendiente' THEN RAISE EXCEPTION USING ERRCODE = 'AR409'; END IF;
  UPDATE public.autoruta_solicitud_descuento SET
    estado = CASE WHEN p_approved THEN 'aprobada' ELSE 'rechazada' END,
    aprobador = p_actor, decidida_en = statement_timestamp()
  WHERE id = p_request RETURNING * INTO request;
  PERFORM public.autoruta_append_audit(jsonb_build_object(
    'module','pricing','action','decide_discount','result','success','actor_kind','empleado','actor_id',p_actor,
    'entity_kind','solicitud_descuento','entity_id',request.id,'after',jsonb_build_object(
      'porcentaje',request.porcentaje,'estado_solicitud',request.estado
    )
  ));
  RETURN jsonb_build_object('id',request.id,'porcentaje',request.porcentaje,'estado',request.estado,
    'motivo',request.motivo,'solicitante',request.solicitante,'solicitada_en',request.solicitada_en);
END;
$$;

REVOKE ALL ON FUNCTION public.autoruta_pricing_write(text,integer,text,text,jsonb) FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON FUNCTION public.autoruta_pricing_submit_discount(integer,numeric,numeric,text,text) FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON FUNCTION public.autoruta_pricing_decide_discount(integer,uuid,boolean) FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.autoruta_pricing_write(text,integer,text,text,jsonb) TO service_role;
GRANT EXECUTE ON FUNCTION public.autoruta_pricing_submit_discount(integer,numeric,numeric,text,text) TO service_role;
GRANT EXECUTE ON FUNCTION public.autoruta_pricing_decide_discount(integer,uuid,boolean) TO service_role;

COMMIT;
