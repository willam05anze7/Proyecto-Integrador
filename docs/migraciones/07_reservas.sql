-- Revisar en una instancia aislada antes de coordinar la instalación.
BEGIN;

DO $$
BEGIN
  IF to_regclass('public.autoruta_tarifa_categoria') IS NULL
    OR to_regclass('public.autoruta_documento_vehicular') IS NULL
    OR to_regclass('public.autoruta_rastreador_vehiculo') IS NULL
    OR to_regprocedure('public.autoruta_append_audit(jsonb,uuid)') IS NULL THEN
    RAISE EXCEPTION 'El paso 07 requiere las migraciones de Tarifas, Flota y Auditoría.';
  END IF;
END;
$$;

CREATE EXTENSION IF NOT EXISTS btree_gist;

-- Evidencia que completan los módulos propietarios a partir de documentos reales.
ALTER TABLE public.cliente ADD COLUMN IF NOT EXISTS fecha_expedicion_licencia date;
ALTER TABLE public.seguro
  ADD COLUMN IF NOT EXISTS es_obligatorio boolean,
  ADD COLUMN IF NOT EXISTS vigente_desde date;
ALTER TABLE public.mantenimiento
  ADD COLUMN IF NOT EXISTS es_urgente boolean,
  ADD COLUMN IF NOT EXISTS resuelto_en timestamptz;

CREATE TABLE public.autoruta_politica_reserva (
  version text PRIMARY KEY CHECK (length(btrim(version)) BETWEEN 1 AND 100),
  vigente_desde timestamptz NOT NULL UNIQUE,
  terminos text NOT NULL CHECK (length(btrim(terminos)) > 0),
  recargo_diario_joven numeric(12,2) CHECK (recargo_diario_joven >= 0 AND recargo_diario_joven < 'Infinity'::numeric)
);
ALTER TABLE public.autoruta_politica_reserva ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.autoruta_politica_reserva FROM PUBLIC, anon, authenticated, service_role;

ALTER TABLE public.reserva
  ADD COLUMN id_sucursal_salida integer REFERENCES public.sucursal,
  ADD COLUMN id_sucursal_recepcion integer REFERENCES public.sucursal,
  ADD COLUMN id_categoria_reservada integer REFERENCES public.categoria,
  ADD COLUMN revision bigint NOT NULL DEFAULT 1,
  ADD COLUMN vence_anticipo timestamptz,
  ADD COLUMN anticipo_requerido numeric(16,2),
  ADD COLUMN reembolso_previsto numeric(16,2),
  ADD COLUMN garantia_a_devolver numeric(16,2),
  ADD COLUMN excepcion_reembolso jsonb,
  ADD COLUMN motivo_cancelacion text,
  ADD COLUMN condiciones_reserva jsonb,
  ADD CONSTRAINT autoruta_reserva_periodo CHECK (fecha_fin > fecha_inicio),
  ADD CONSTRAINT autoruta_reserva_horario_exclusion EXCLUDE USING gist
    (id_vehiculo WITH =, tsrange(fecha_inicio, fecha_fin + interval '2 hours', '[)') WITH &&)
    WHERE (estado IN ('pendiente', 'confirmada', 'en curso'));

CREATE INDEX autoruta_reserva_cliente ON public.reserva (id_cliente, id_reserva DESC);
CREATE INDEX autoruta_reserva_sucursal ON public.reserva (id_sucursal_salida, id_reserva DESC);
CREATE INDEX autoruta_reserva_vencimiento ON public.reserva (vence_anticipo, id_reserva)
  WHERE estado = 'pendiente';
REVOKE INSERT, UPDATE, DELETE, TRUNCATE ON public.reserva, public.reserva_extra FROM PUBLIC, anon, authenticated;

CREATE TABLE public.autoruta_reservation_request (
  kind text NOT NULL,
  actor integer NOT NULL,
  key uuid NOT NULL,
  intent jsonb NOT NULL,
  reservation integer NOT NULL REFERENCES public.reserva(id_reserva),
  PRIMARY KEY (kind, actor, key)
);
ALTER TABLE public.autoruta_reservation_request ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.autoruta_reservation_request FROM PUBLIC, anon, authenticated, service_role;

CREATE FUNCTION public.autoruta_reservation_revision()
RETURNS trigger LANGUAGE plpgsql SET search_path = '' AS $$
BEGIN
  IF NEW IS DISTINCT FROM OLD THEN
    NEW.revision := OLD.revision + 1;
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER autoruta_reservation_revision BEFORE UPDATE ON public.reserva
  FOR EACH ROW EXECUTE FUNCTION public.autoruta_reservation_revision();

-- Las escrituras consultan estas fuentes bajo el bloqueo de vehículo y, cuando existe, de reserva.
CREATE FUNCTION public.autoruta_reservation_authoritative(p_action text, p_values jsonb)
RETURNS jsonb LANGUAGE plpgsql STABLE SET search_path = '' AS $$
DECLARE
  policy public.autoruta_politica_reserva;
  vehicle_id integer := (p_values->>'id_vehiculo')::integer;
  reserve_id integer := (p_values->>'id_reserva')::integer;
  customer_id integer := (p_values->>'id_cliente')::integer;
  starts_on date := ((p_values->>'fecha_inicio')::timestamptz AT TIME ZONE 'America/La_Paz')::date;
  ends_on date := ((p_values->>'fecha_fin')::timestamptz AT TIME ZONE 'America/La_Paz')::date;
  deadline timestamptz := (p_values->>'vence_anticipo')::timestamptz;
  decision jsonb;
  finance_context jsonb;
BEGIN
  CASE p_action
    WHEN 'fitness' THEN
      RETURN jsonb_build_object('verified', true, 'eligible',
        EXISTS (SELECT 1 FROM public.seguro s WHERE s.id_vehiculo = vehicle_id
          AND s.es_obligatorio IS TRUE AND s.vigente_desde <= starts_on AND s.fecha_vencimiento >= ends_on)
        AND NOT EXISTS (SELECT 1 FROM public.mantenimiento m WHERE m.id_vehiculo = vehicle_id
          AND m.resuelto_en IS NULL AND m.es_urgente IS DISTINCT FROM false));
    WHEN 'experience' THEN
      RETURN jsonb_build_object('verified', true, 'eligible', EXISTS (
        SELECT 1 FROM public.cliente c WHERE c.id_cliente = customer_id
          AND nullif(btrim(c.numero_licencia), '') IS NOT NULL
          AND c.fecha_nacimiento <= (starts_on - interval '21 years')::date
          AND c.vencimiento_licencia >= ends_on
          AND c.fecha_expedicion_licencia <= (starts_on - make_interval(
            years => greatest(1, (p_values->>'experiencia_minima_anos')::integer)))::date
      ));
    WHEN 'terms' THEN
      SELECT * INTO policy FROM public.autoruta_politica_reserva
        WHERE vigente_desde <= statement_timestamp() ORDER BY vigente_desde DESC LIMIT 1;
      IF FOUND THEN
        RETURN jsonb_build_object('verified', true, 'version', policy.version, 'text', policy.terminos);
      END IF;
    WHEN 'young_driver' THEN
      SELECT * INTO policy FROM public.autoruta_politica_reserva
        WHERE vigente_desde <= (p_values->>'fecha_inicio')::timestamptz
        ORDER BY vigente_desde DESC LIMIT 1;
      IF FOUND AND policy.recargo_diario_joven IS NOT NULL THEN
        RETURN jsonb_build_object('verified', true, 'daily', policy.recargo_diario_joven);
      END IF;
    WHEN 'payments' THEN
      IF to_regprocedure('public.autoruta_pagos_estado_reserva(integer,timestamptz,timestamptz)') IS NOT NULL THEN
        EXECUTE 'SELECT public.autoruta_pagos_estado_reserva($1,$2,$3)' INTO decision
          USING reserve_id, deadline, (p_values->>'ahora')::timestamptz;
        RETURN decision;
      END IF;
      -- El callback del paso 09 ya está en la transacción del pago. Reutiliza la
      -- proyección de Pagos si su responsable todavía no instaló el adaptador de saldos.
      IF p_values->>'id_pago' IS NOT NULL
        AND to_regprocedure('public.autoruta_finance_context(text,integer,integer,integer,jsonb)') IS NOT NULL
        AND to_regprocedure('public.autoruta_finance_projection(integer,jsonb)') IS NOT NULL THEN
        EXECUTE 'SELECT public.autoruta_finance_context($1,$2,$3,$4,$5)' INTO finance_context
          USING 'verification'::text, (p_values->>'actor')::integer, (p_values->>'sucursal')::integer, reserve_id, '{}'::jsonb;
        EXECUTE 'SELECT public.autoruta_finance_projection($1,$2)' INTO decision USING reserve_id, finance_context;
        IF decision->>'currency' = 'BOB' AND NOT EXISTS (
          SELECT 1 FROM public.pago p WHERE p.id_reserva = reserve_id AND p.tipo_pago = 'adelanto'
            AND to_jsonb(p)->>'autoruta_accreditation' = 'acreditado'
            AND (((to_jsonb(p)->>'autoruta_effective_at')::timestamptz < deadline
              AND (to_jsonb(p)->>'autoruta_registered_at')::timestamptz < deadline) IS NOT TRUE)
        ) THEN
          RETURN jsonb_build_object('verified', true, 'paid', decision->>'advance_amount',
            'timely', decision->>'advance_amount', 'guarantee', decision->>'deposit_amount');
        END IF;
      END IF;
      -- Sin registros de pago hay saldo cero. Un registro existente requiere conciliación de Pagos.
      IF NOT EXISTS (SELECT 1 FROM public.pago p WHERE p.id_reserva = reserve_id) THEN
        RETURN jsonb_build_object('verified', true, 'paid', 0, 'timely', 0, 'guarantee', 0);
      END IF;
    WHEN 'customer_credit' THEN
      IF to_regprocedure('public.autoruta_cobranzas_elegibilidad_reserva(integer,integer,numeric)') IS NOT NULL THEN
        EXECUTE 'SELECT public.autoruta_cobranzas_elegibilidad_reserva($1,$2,$3)' INTO decision
          USING customer_id, reserve_id, (p_values->>'total')::numeric;
        RETURN decision;
      END IF;
    ELSE NULL;
  END CASE;
  RETURN jsonb_build_object('verified', false);
END;
$$;

CREATE FUNCTION public.autoruta_reservation_authority(p_action text, p_values jsonb)
RETURNS jsonb LANGUAGE plpgsql STABLE SET search_path = '' AS $$
DECLARE decision jsonb;
BEGIN
  decision := public.autoruta_reservation_authoritative(p_action, p_values);
  IF decision->'verified' IS DISTINCT FROM 'true'::jsonb THEN
    RAISE EXCEPTION USING ERRCODE = 'RS503', MESSAGE = CASE p_action
      WHEN 'terms' THEN 'Todavía no se han publicado los términos vigentes del alquiler.'
      WHEN 'young_driver' THEN 'Falta configurar el recargo vigente para conductor joven.'
      WHEN 'payments' THEN 'Pagos aún no ha verificado los importes de la reserva.'
      WHEN 'customer_credit' THEN 'Cuentas por cobrar aún no ha verificado el crédito de la empresa.'
      ELSE 'No se pudieron verificar los requisitos de la reserva.' END;
  END IF;
  RETURN decision;
END;
$$;

CREATE FUNCTION public.autoruta_reservation_branch_open(p_branch integer, p_at timestamp, p_return boolean)
RETURNS boolean LANGUAGE sql STABLE SET search_path = '' AS $$
  SELECT EXISTS (
    SELECT 1
    FROM public.sucursal_horario h
    CROSS JOIN LATERAL (
      SELECT p_at::date - CASE WHEN h.dia_semana = extract(isodow FROM p_at) THEN 0 ELSE 1 END AS day
    ) d
    CROSS JOIN LATERAL (
      SELECT d.day + h.hora_apertura AS opens,
        d.day + h.hora_cierre + CASE WHEN h.hora_cierre < h.hora_apertura
          THEN interval '1 day' ELSE interval '0' END AS closes
    ) t
    WHERE h.id_sucursal = p_branch AND NOT h.cerrado
      AND h.dia_semana = extract(isodow FROM d.day)
      AND p_at >= t.opens AND (p_at < t.closes OR (p_return AND p_at = t.closes))
  );
$$;

CREATE FUNCTION public.autoruta_reservation_slot(
  p_vehicle public.vehiculo, p_start timestamp, p_end timestamp, p_excluding integer,
  p_pickup integer, p_return integer, p_in_progress boolean DEFAULT false
)
RETURNS boolean LANGUAGE plpgsql STABLE SET search_path = '' AS $$
DECLARE decision jsonb;
BEGIN
  IF (p_vehicle.estado <> 'disponible' AND NOT (
      p_vehicle.estado = 'alquilado' AND (p_in_progress OR EXISTS (
        SELECT 1 FROM public.reserva actual WHERE actual.id_vehiculo = p_vehicle.id_vehiculo
          AND actual.estado = 'en curso' AND actual.id_sucursal_recepcion = p_pickup
          AND actual.fecha_fin >= statement_timestamp() AT TIME ZONE 'America/La_Paz'
          AND actual.fecha_fin + interval '2 hours' <= p_start
      ))))
    OR (NOT p_in_progress AND p_vehicle.id_sucursal <> p_pickup)
    OR (NOT p_in_progress AND NOT public.autoruta_reservation_branch_open(p_pickup, p_start, false))
    OR NOT public.autoruta_reservation_branch_open(p_return, p_end, true)
    OR EXISTS (
      SELECT 1 FROM public.traslado t WHERE t.id_vehiculo = p_vehicle.id_vehiculo
        AND t.estado IN ('en_traslado', 'en traslado')
    )
    OR NOT EXISTS (
      SELECT 1 FROM public.autoruta_documento_vehicular d
      WHERE d.id_documento = (
        SELECT latest.id_documento FROM public.autoruta_documento_vehicular latest
        WHERE latest.id_vehiculo = p_vehicle.id_vehiculo AND latest.tipo = 'revision_tecnica'
        ORDER BY latest.creado_en DESC, latest.id_documento DESC LIMIT 1
      ) AND d.fecha_vencimiento >= p_end::date
    )
    OR NOT EXISTS (
      SELECT 1 FROM public.autoruta_rastreador_vehiculo t WHERE t.id_vehiculo = p_vehicle.id_vehiculo AND t.activo
    )
    OR EXISTS (
      SELECT 1 FROM public.reserva r WHERE r.id_vehiculo = p_vehicle.id_vehiculo
        AND r.id_reserva IS DISTINCT FROM p_excluding
        AND r.estado IN ('pendiente', 'confirmada', 'en curso')
        AND tsrange(r.fecha_inicio, r.fecha_fin + interval '2 hours', '[)') &&
            tsrange(p_start, p_end + interval '2 hours', '[)')
    ) THEN
    RETURN false;
  END IF;
  decision := public.autoruta_reservation_authority('fitness', jsonb_build_object(
    'id_vehiculo', p_vehicle.id_vehiculo, 'fecha_inicio', p_start AT TIME ZONE 'America/La_Paz',
    'fecha_fin', p_end AT TIME ZONE 'America/La_Paz'));
  IF jsonb_typeof(decision->'eligible') IS DISTINCT FROM 'boolean' THEN
    RAISE EXCEPTION USING ERRCODE = 'RS503', MESSAGE = 'La fuente de aptitud devolvió datos inválidos.';
  END IF;
  RETURN decision->'eligible' = 'true'::jsonb;
END;
$$;

CREATE FUNCTION public.autoruta_reservation_availability(
  p_start timestamp, p_end timestamp, p_vehicle integer, p_branch integer, p_offset integer, p_limit integer,
  p_category integer DEFAULT NULL
)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = '' AS $$
BEGIN
  IF p_start IS NULL OR p_end IS NULL OR p_end <= p_start
    OR p_start <= (statement_timestamp() AT TIME ZONE 'America/La_Paz') THEN
    RAISE EXCEPTION USING ERRCODE = 'RS422', MESSAGE = 'Indica una recogida futura y una devolución posterior.';
  END IF;
  RETURN coalesce((SELECT jsonb_agg(v.id_vehiculo ORDER BY v.id_vehiculo) FROM (
    SELECT f.id_vehiculo FROM public.vehiculo f
    WHERE (p_vehicle IS NULL OR f.id_vehiculo = p_vehicle)
      AND (p_branch IS NULL OR f.id_sucursal = p_branch)
      AND (p_category IS NULL OR f.id_categoria = p_category)
      AND public.autoruta_reservation_slot(f, p_start, p_end, NULL, f.id_sucursal, f.id_sucursal)
    ORDER BY f.id_vehiculo OFFSET greatest(0, p_offset) LIMIT least(100, greatest(1, p_limit))
  ) v), '[]'::jsonb);
END;
$$;

CREATE FUNCTION public.autoruta_reservation_scope(p_kind text, p_actor integer, p_write boolean)
RETURNS integer LANGUAGE plpgsql STABLE SET search_path = '' AS $$
DECLARE branch integer;
BEGIN
  IF p_kind = 'cliente' AND EXISTS (
    SELECT 1 FROM public.cliente c WHERE c.id_cliente = p_actor AND lower(trim(c.estado)) = 'activo'
  ) THEN
    RETURN NULL;
  END IF;
  IF p_kind = 'empleado' THEN
    SELECT u.id_sucursal INTO branch FROM public.usuario u JOIN public.rol r USING (id_rol)
    WHERE u.id_usuario = p_actor AND lower(trim(u.estado)) = 'activo'
      AND (u.bloqueado_hasta IS NULL OR u.bloqueado_hasta <= statement_timestamp())
      AND (lower(trim(r.nombre)) IN ('administrador', 'vendedor')
        OR (NOT p_write AND lower(trim(r.nombre)) IN ('entrega y recepción', 'entrega y recepcion', 'cajero')));
    IF FOUND THEN RETURN branch; END IF;
  END IF;
  RAISE EXCEPTION USING ERRCODE = 'RS403', MESSAGE = 'Perfil sin permiso.';
END;
$$;

CREATE FUNCTION public.autoruta_reservation_project(p_row public.reserva)
RETURNS jsonb LANGUAGE sql STABLE SET search_path = '' AS $$
  SELECT (to_jsonb(p_row) - 'excepcion_reembolso') || jsonb_build_object(
    'placa', v.placa,
    'extras', coalesce((SELECT jsonb_agg(to_jsonb(e) - 'id_reserva' ORDER BY e.id_extra)
      FROM public.reserva_extra e WHERE e.id_reserva = p_row.id_reserva), '[]'::jsonb))
  FROM public.vehiculo v WHERE v.id_vehiculo = p_row.id_vehiculo;
$$;

CREATE FUNCTION public.autoruta_reservation_intent(p_values jsonb)
RETURNS jsonb LANGUAGE sql IMMUTABLE SET search_path = '' AS $$
  SELECT p_values - ARRAY['cliente_revision','id_categoria','id_temporada','cotizacion','extras_cotizados'];
$$;

CREATE FUNCTION public.autoruta_reservation_terms()
RETURNS jsonb LANGUAGE plpgsql STABLE SET search_path = '' AS $$
DECLARE decision jsonb;
BEGIN
  decision := public.autoruta_reservation_authority('terms', '{}'::jsonb);
  IF jsonb_typeof(decision->'version') IS DISTINCT FROM 'string'
     OR length(trim(decision->>'version')) NOT BETWEEN 1 AND 100
     OR jsonb_typeof(decision->'text') IS DISTINCT FROM 'string' OR trim(decision->>'text') = '' THEN
    RAISE EXCEPTION USING ERRCODE = 'RS503', MESSAGE = 'Los términos de alquiler todavía no están disponibles.';
  END IF;
  RETURN jsonb_build_object('version', decision->>'version', 'text', decision->>'text');
END;
$$;

CREATE FUNCTION public.autoruta_reservation_refund(p_paid numeric, p_pickup timestamp, p_cancelled timestamp)
RETURNS numeric LANGUAGE sql IMMUTABLE SET search_path = '' AS $$
  SELECT CASE WHEN p_pickup - p_cancelled >= interval '48 hours' THEN p_paid
    WHEN p_cancelled::date < p_pickup::date THEN round(p_paid * 0.50, 2)
    ELSE 0 END;
$$;

CREATE FUNCTION public.autoruta_read_reservations(p_kind text, p_actor integer, p_action text, p_values jsonb)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  branch integer := public.autoruta_reservation_scope(p_kind, p_actor, p_action IN ('context', 'retry'));
  row_data public.reserva;
  previous public.autoruta_reservation_request;
  response jsonb;
  search text := coalesce(p_values->>'q', '');
  born date;
  pickup date := (p_values->>'fecha_inicio')::date;
  charge numeric := 0;
BEGIN
  IF p_action = 'scope' THEN
    RETURN jsonb_build_object('id_sucursal', branch);
  ELSIF p_action = 'terms' THEN
    RETURN public.autoruta_reservation_terms();
  ELSIF p_action = 'retry' THEN
    SELECT * INTO previous FROM public.autoruta_reservation_request k
      WHERE k.kind = p_kind AND k.actor = p_actor AND k.key = (p_values->>'clave')::uuid;
    IF NOT FOUND THEN RETURN NULL; END IF;
    IF previous.intent <> public.autoruta_reservation_intent(p_values) THEN
      RAISE EXCEPTION USING ERRCODE = 'RS409', MESSAGE = 'La clave de reintento ya se usó para otra solicitud.';
    END IF;
    RETURN public.autoruta_read_reservations(p_kind, p_actor, 'detail',
      jsonb_build_object('id_reserva', previous.reservation));
  ELSIF p_action = 'context' THEN
    SELECT jsonb_build_object('id_categoria', v.id_categoria, 'cliente_revision', c.xmin::text), c.fecha_nacimiento
      INTO response, born FROM public.vehiculo v CROSS JOIN public.cliente c
      WHERE v.id_vehiculo = (p_values->>'id_vehiculo')::integer
        AND c.id_cliente = (p_values->>'id_cliente')::integer
        AND ((p_kind = 'cliente' AND c.id_cliente = p_actor) OR v.id_sucursal = branch);
    IF FOUND THEN
      IF pickup >= (born + interval '21 years')::date AND pickup < (born + interval '25 years')::date THEN
        charge := (public.autoruta_reservation_authority('young_driver', jsonb_build_object(
          'fecha_inicio', (p_values->>'fecha_inicio')::timestamp AT TIME ZONE 'America/La_Paz'))->>'daily')::numeric;
        IF charge IS NULL OR charge < 0 OR charge >= 'Infinity'::numeric THEN
          RAISE EXCEPTION USING ERRCODE = 'RS503', MESSAGE = 'No se pudo verificar el recargo por conductor joven.';
        END IF;
      END IF;
      RETURN response || jsonb_build_object('recargo_diario', charge);
    END IF;
  ELSIF p_action = 'detail' THEN
    SELECT r.* INTO row_data FROM public.reserva r
      WHERE r.id_reserva = (p_values->>'id_reserva')::integer
        AND ((p_kind = 'cliente' AND r.id_cliente = p_actor) OR r.id_sucursal_salida = branch);
    IF FOUND THEN RETURN public.autoruta_reservation_project(row_data); END IF;
  ELSIF p_action = 'list' THEN
    RETURN coalesce((
      SELECT jsonb_agg(public.autoruta_reservation_project(result.record) ORDER BY result.id_reserva DESC)
      FROM (
        SELECT r AS record, r.id_reserva FROM public.reserva r
        JOIN public.vehiculo v USING (id_vehiculo) JOIN public.cliente c USING (id_cliente)
        WHERE ((p_kind = 'cliente' AND r.id_cliente = p_actor) OR r.id_sucursal_salida = branch)
          AND (p_values->>'estado' IS NULL OR r.estado = p_values->>'estado')
          AND (p_values->>'fecha_desde' IS NULL OR r.fecha_fin >= (p_values->>'fecha_desde')::date)
          AND (p_values->>'fecha_hasta' IS NULL OR r.fecha_inicio < (p_values->>'fecha_hasta')::date + 1)
          AND (search = '' OR r.id_reserva::text = search OR strpos(upper(v.placa), upper(search)) > 0
            OR (p_kind = 'empleado' AND (r.id_cliente::text = search
              OR strpos(lower(concat_ws(' ', c.nombre, c.apellido)), lower(search)) > 0)))
        ORDER BY r.id_reserva DESC
        OFFSET greatest(0, (p_values->>'offset')::integer)
        LIMIT least(100, greatest(1, (p_values->>'limit')::integer))
      ) result
    ), '[]'::jsonb);
  END IF;
  RAISE EXCEPTION USING ERRCODE = 'RS404', MESSAGE = 'Reserva o recurso no encontrado.';
END;
$$;

CREATE FUNCTION public.autoruta_write_reservation(p_kind text, p_actor integer, p_action text, p_values jsonb)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  branch integer;
  vehicle public.vehiculo;
  row_data public.reserva;
  reservation integer := (p_values->>'id_reserva')::integer;
  vehicle_id integer := (p_values->>'id_vehiculo')::integer;
  previous_vehicle_id integer;
  replacement integer := (p_values->>'id_vehiculo_reemplazo')::integer;
  previous_vehicle public.vehiculo;
  customer integer := (p_values->>'id_cliente')::integer;
  request_key uuid := (p_values->>'clave')::uuid;
  starts timestamp := (p_values->>'fecha_inicio')::timestamp;
  ends timestamp := (p_values->>'fecha_fin')::timestamp;
  terms jsonb := p_values->'cotizacion';
  now_at timestamptz;
  local_now timestamp;
  customer_revision text;
  customer_kind text;
  paid numeric;
  timely numeric;
  payment jsonb;
  response jsonb;
  experience integer;
  departure integer;
  reception integer;
  refund numeric;
  guarantee numeric;
  accepted_terms jsonb;
  in_progress boolean := false;
  refund_exception jsonb := nullif(p_values->'excepcion_reembolso', 'null'::jsonb);
  exception_percent numeric;
  confirms boolean := p_action IN ('confirm', 'payment_confirm');
  finance_payment integer := (p_values->>'id_pago')::integer;
BEGIN
  IF p_action NOT IN ('create', 'change', 'confirm', 'payment_confirm', 'cancel', 'no_show', 'expire') THEN
    RAISE EXCEPTION USING ERRCODE = 'RS422', MESSAGE = 'Operación de reserva inválida.';
  END IF;
  IF p_action IN ('expire', 'payment_confirm') AND p_kind IS NULL AND p_actor IS NULL THEN
    branch := NULL;
  ELSIF p_action = 'payment_confirm' THEN
    IF p_kind IS DISTINCT FROM 'empleado' OR NOT EXISTS (
      SELECT 1 FROM public.usuario u JOIN public.rol r USING (id_rol)
      WHERE u.id_usuario = p_actor AND lower(trim(r.nombre)) IN
        ('administrador', 'vendedor', 'cajero', 'entrega y recepción', 'entrega y recepcion')
    ) THEN
      RAISE EXCEPTION USING ERRCODE = 'RS403', MESSAGE = 'La acreditación requiere un actor autorizado.';
    END IF;
    branch := public.autoruta_reservation_scope(p_kind, p_actor, false);
  ELSE
    branch := public.autoruta_reservation_scope(p_kind, p_actor, true);
  END IF;
  IF p_action IN ('confirm', 'no_show') AND p_kind IS DISTINCT FROM 'empleado' THEN
    RAISE EXCEPTION USING ERRCODE = 'RS403', MESSAGE = 'La operación corresponde al personal de mostrador.';
  END IF;
  IF p_action = 'create' THEN
    IF request_key IS NULL OR (p_kind = 'cliente' AND (customer <> p_actor
       OR p_values->>'canal' NOT IN ('web', 'movil')))
       OR (p_kind = 'empleado' AND p_values->>'canal' NOT IN ('mostrador','telefono','whatsapp','redes')) THEN
      RAISE EXCEPTION USING ERRCODE = 'RS403', MESSAGE = 'Canal o cliente no autorizado.';
    END IF;
    PERFORM pg_advisory_xact_lock(hashtextextended('reservation:' || p_kind || ':' || p_actor || ':' || request_key, 0));
    response := public.autoruta_read_reservations(p_kind, p_actor, 'retry', p_values);
    IF response IS NOT NULL THEN RETURN response; END IF;
  ELSE
    SELECT r.id_vehiculo INTO previous_vehicle_id FROM public.reserva r
      WHERE r.id_reserva = reservation
      AND ((p_kind = 'cliente' AND r.id_cliente = p_actor) OR r.id_sucursal_salida = branch
        OR (p_action IN ('expire','payment_confirm') AND p_kind IS NULL AND p_actor IS NULL));
    vehicle_id := coalesce(replacement, previous_vehicle_id);
    IF previous_vehicle_id IS NULL THEN
      RAISE EXCEPTION USING ERRCODE = 'RS404', MESSAGE = 'Reserva no encontrada.';
    END IF;
  END IF;

  -- Orden común con Entrega, Mantenimiento, Flota y Pagos: vehículo → reserva → fuentes.
  IF replacement IS NOT NULL THEN
    IF p_action <> 'change' OR p_kind IS DISTINCT FROM 'empleado' OR replacement = previous_vehicle_id THEN
      RAISE EXCEPTION USING ERRCODE = 'RS403', MESSAGE = 'El reemplazo corresponde al personal de mostrador.';
    END IF;
    PERFORM 1 FROM public.vehiculo v WHERE v.id_vehiculo IN (previous_vehicle_id, replacement)
      ORDER BY v.id_vehiculo FOR UPDATE;
    SELECT * INTO previous_vehicle FROM public.vehiculo v WHERE v.id_vehiculo = previous_vehicle_id;
  END IF;
  SELECT * INTO vehicle FROM public.vehiculo v WHERE v.id_vehiculo = vehicle_id FOR UPDATE;
  IF NOT FOUND OR (p_action = 'create' AND branch IS NOT NULL AND branch <> vehicle.id_sucursal) THEN
    RAISE EXCEPTION USING ERRCODE = 'RS404', MESSAGE = 'Vehículo o reserva no encontrado.';
  END IF;
  IF p_action <> 'create' THEN
    SELECT * INTO row_data FROM public.reserva r WHERE r.id_reserva = reservation FOR UPDATE;
    IF NOT FOUND OR row_data.id_vehiculo <> previous_vehicle_id OR
      (p_kind = 'cliente' AND row_data.id_cliente <> p_actor) OR
      (p_kind = 'empleado' AND row_data.id_sucursal_salida IS DISTINCT FROM branch) THEN
      RAISE EXCEPTION USING ERRCODE = 'RS409', MESSAGE = 'La asignación de la reserva cambió.';
    END IF;
    IF (p_action NOT IN ('expire','payment_confirm') OR finance_payment IS NOT NULL)
      AND row_data.revision IS DISTINCT FROM (p_values->>'revision')::bigint THEN
      RAISE EXCEPTION USING ERRCODE = 'RS409', MESSAGE = 'La reserva cambió. Actualiza el expediente.';
    END IF;
    customer := row_data.id_cliente;
    in_progress := row_data.estado = 'en curso';
    IF p_action <> 'change' THEN
      starts := row_data.fecha_inicio;
      ends := row_data.fecha_fin;
    END IF;
  END IF;
  now_at := clock_timestamp();
  local_now := now_at AT TIME ZONE 'America/La_Paz';
  IF p_action = 'payment_confirm' AND row_data.estado = 'confirmada' THEN
    RETURN public.autoruta_reservation_project(row_data);
  END IF;
  IF p_action = 'expire' THEN
    IF p_kind IS NOT NULL OR p_actor IS NOT NULL THEN
      RAISE EXCEPTION USING ERRCODE = 'RS403', MESSAGE = 'Vencimiento reservado al proceso interno.';
    END IF;
    IF row_data.estado <> 'pendiente' OR row_data.vence_anticipo IS NULL OR row_data.vence_anticipo > now_at THEN
      RETURN NULL;
    END IF;
  ELSIF (confirms AND (row_data.estado <> 'pendiente'
       OR row_data.vence_anticipo IS NULL OR row_data.fecha_inicio <= local_now))
    OR (p_action = 'change' AND (
      row_data.estado NOT IN ('pendiente', 'confirmada', 'en curso')
      OR (row_data.estado = 'pendiente' AND (row_data.vence_anticipo IS NULL OR row_data.vence_anticipo <= now_at))
      OR (NOT in_progress AND row_data.fecha_inicio <= local_now)
      OR (in_progress AND (starts IS DISTINCT FROM row_data.fecha_inicio
        OR ends <= greatest(row_data.fecha_fin, local_now)))))
    OR (p_action = 'no_show' AND (row_data.estado <> 'confirmada' OR starts > local_now))
    OR (p_action = 'cancel' AND (row_data.estado NOT IN ('pendiente','confirmada') OR starts <= local_now)) THEN
    RAISE EXCEPTION USING ERRCODE = 'RS409', MESSAGE = 'El estado o plazo de la reserva impide la operación.';
  END IF;

  IF p_action <> 'create' THEN
    IF finance_payment IS NOT NULL AND NOT EXISTS (
      SELECT 1 FROM public.pago p WHERE p.id_pago = finance_payment AND p.id_reserva = reservation
        AND p.tipo_pago = 'adelanto' AND p.monto > 0
        AND to_jsonb(p)->>'autoruta_actor' = p_actor::text
        AND to_jsonb(p)->>'autoruta_branch' = row_data.id_sucursal_salida::text
        AND to_jsonb(p)->>'autoruta_currency' = 'BOB'
        AND to_jsonb(p)->>'autoruta_accreditation' = 'acreditado'
        AND to_jsonb(p)->>'autoruta_accreditation_source' IS NOT NULL
        AND (to_jsonb(p)->>'autoruta_effective_at')::timestamptz >=
          (row_data.fecha_reserva AT TIME ZONE 'America/La_Paz')
        AND (to_jsonb(p)->>'autoruta_effective_at')::timestamptz <= now_at
        AND (to_jsonb(p)->>'autoruta_effective_at')::timestamptz < row_data.vence_anticipo
        AND (to_jsonb(p)->>'autoruta_registered_at')::timestamptz <= now_at
        AND (to_jsonb(p)->>'autoruta_registered_at')::timestamptz < row_data.vence_anticipo
    ) THEN
      RAISE EXCEPTION USING ERRCODE = 'RS409', MESSAGE = 'El pago no acredita un adelanto de esta reserva, sucursal y plazo.';
    END IF;
    payment := public.autoruta_reservation_authority('payments', jsonb_build_object(
      'id_reserva', reservation, 'vence_anticipo', row_data.vence_anticipo, 'ahora', now_at,
      'id_pago', finance_payment, 'actor', p_actor, 'sucursal', row_data.id_sucursal_salida));
    paid := (payment->>'paid')::numeric;
    timely := (payment->>'timely')::numeric;
    IF paid IS NULL OR timely IS NULL OR timely < 0 OR paid < timely OR paid >= 'Infinity'::numeric THEN
      RAISE EXCEPTION USING ERRCODE = 'RS503', MESSAGE = 'La fuente de pagos devolvió datos inválidos.';
    END IF;
    IF p_action = 'expire' AND timely >= row_data.anticipo_requerido THEN RETURN NULL; END IF;
    IF confirms AND (timely < row_data.anticipo_requerido OR row_data.anticipo_requerido IS NULL) THEN
      IF p_action = 'payment_confirm' AND finance_payment IS NULL AND row_data.anticipo_requerido IS NOT NULL THEN
        RETURN public.autoruta_reservation_project(row_data);
      END IF;
      RAISE EXCEPTION USING ERRCODE = 'RS409', MESSAGE = 'El anticipo acreditado dentro del plazo todavía no alcanza el monto requerido.';
    END IF;
  END IF;

  IF p_action IN ('create', 'change') OR confirms THEN
    departure := CASE WHEN p_action = 'create' THEN vehicle.id_sucursal ELSE row_data.id_sucursal_salida END;
    reception := CASE WHEN p_action = 'create' THEN vehicle.id_sucursal ELSE row_data.id_sucursal_recepcion END;
    IF starts IS NULL OR ends IS NULL OR (NOT in_progress AND starts <= local_now) OR ends <= starts THEN
      RAISE EXCEPTION USING ERRCODE = 'RS422', MESSAGE = 'Indica una recogida futura y una devolución posterior.';
    END IF;
    SELECT c.xmin::text, c.tipo_cliente INTO customer_revision, customer_kind FROM public.cliente c
      WHERE c.id_cliente = customer AND lower(trim(c.estado)) = 'activo' FOR SHARE;
    SELECT c.experiencia_minima_anos INTO experience FROM public.categoria c
      WHERE c.id_categoria = vehicle.id_categoria FOR SHARE;
    IF customer_revision IS NULL OR (p_action <> 'payment_confirm' AND (
       customer_revision IS DISTINCT FROM p_values->>'cliente_revision'
       OR vehicle.id_categoria IS DISTINCT FROM (p_values->>'id_categoria')::integer))
       OR (p_action <> 'create' AND vehicle.id_categoria IS DISTINCT FROM row_data.id_categoria_reservada) THEN
      RAISE EXCEPTION USING ERRCODE = 'RS409', MESSAGE = 'Cambiaron los requisitos del cliente o del vehículo.';
    END IF;
    IF public.autoruta_reservation_authority('experience', jsonb_build_object(
      'id_cliente', customer, 'id_categoria', vehicle.id_categoria, 'experiencia_minima_anos', greatest(1, experience),
      'fecha_inicio', starts AT TIME ZONE 'America/La_Paz', 'fecha_fin', ends AT TIME ZONE 'America/La_Paz'
    ))->'eligible' IS DISTINCT FROM 'true'::jsonb THEN
      RAISE EXCEPTION USING ERRCODE = 'RS409', MESSAGE = 'La licencia no acredita la vigencia o antigüedad requeridas.';
    END IF;
    IF lower(trim(customer_kind)) = 'empresa' AND public.autoruta_reservation_authority('customer_credit', jsonb_build_object(
      'id_cliente', customer, 'id_reserva', reservation,
      'total', coalesce(terms->>'total', row_data.costo_total::text)))->'eligible' IS DISTINCT FROM 'true'::jsonb THEN
      RAISE EXCEPTION USING ERRCODE = 'RS409', MESSAGE = 'La empresa tiene un bloqueo de crédito para esta reserva.';
    END IF;
    PERFORM 1 FROM public.sucursal s WHERE s.id_sucursal IN (departure, reception)
      ORDER BY s.id_sucursal FOR SHARE;
    IF replacement IS NOT NULL AND (row_data.estado <> 'confirmada'
      OR starts IS DISTINCT FROM row_data.fecha_inicio OR ends IS DISTINCT FROM row_data.fecha_fin
      OR public.autoruta_reservation_slot(previous_vehicle, starts, ends, reservation, departure, reception) IS TRUE) THEN
      RAISE EXCEPTION USING ERRCODE = 'RS409', MESSAGE = 'El reemplazo exige una reserva confirmada cuyo vehículo no se pueda entregar.';
    END IF;
    IF departure IS NULL OR reception IS NULL OR public.autoruta_reservation_slot(
        vehicle, starts, ends, reservation, departure, reception, in_progress) IS DISTINCT FROM true THEN
      RAISE EXCEPTION USING ERRCODE = 'RS409', MESSAGE = 'El vehículo o el horario no está disponible.';
    END IF;
  END IF;

  IF p_action IN ('create', 'change') AND (
    (terms->>'total')::numeric IS NULL OR (terms->>'total')::numeric <= 0
    OR (terms->>'guarantee')::numeric IS DISTINCT FROM round(vehicle.monto_garantia, 2)
    OR (terms->>'advance')::numeric IS DISTINCT FROM round((terms->>'total')::numeric * 0.30, 2)
  ) THEN
    RAISE EXCEPTION USING ERRCODE = 'RS409', MESSAGE = 'La cotización ya no es válida.';
  END IF;
  IF p_action = 'create' THEN
    accepted_terms := public.autoruta_reservation_terms();
    IF p_values->'terminos_aceptados' IS DISTINCT FROM 'true'::jsonb
      OR p_values->>'version_terminos' IS DISTINCT FROM accepted_terms->>'version' THEN
      RAISE EXCEPTION USING ERRCODE = 'RS409', MESSAGE = 'Debes aceptar los términos vigentes del alquiler.';
    END IF;
    terms := terms || jsonb_build_object('terminos_aceptados', accepted_terms || jsonb_build_object('fecha', now_at));
    INSERT INTO public.reserva (id_cliente, id_vehiculo, id_temporada, fecha_reserva, fecha_inicio,
      fecha_fin, canal, estado, precio_aplicado, descuento, costo_total, anticipo_requerido,
      vence_anticipo, id_sucursal_salida, id_sucursal_recepcion, id_categoria_reservada, condiciones_reserva)
    VALUES (customer, vehicle_id, (p_values->>'id_temporada')::integer, local_now, starts, ends,
      p_values->>'canal', 'pendiente', (terms->>'base')::numeric, (terms->>'discount')::numeric,
      (terms->>'total')::numeric, (terms->>'advance')::numeric,
      now_at + interval '24 hours',
      departure, reception, vehicle.id_categoria, terms)
    RETURNING * INTO row_data;
    INSERT INTO public.autoruta_reservation_request VALUES
      (p_kind, p_actor, request_key, public.autoruta_reservation_intent(p_values), row_data.id_reserva);
  ELSIF p_action = 'change' THEN
    IF row_data.condiciones_reserva->'terminos_aceptados' IS NULL THEN
      RAISE EXCEPTION USING ERRCODE = 'RS409', MESSAGE = 'La reserva requiere conciliar sus términos originales.';
    END IF;
    terms := terms || jsonb_build_object('terminos_aceptados', row_data.condiciones_reserva->'terminos_aceptados');
    UPDATE public.reserva SET fecha_inicio = starts, fecha_fin = ends, id_vehiculo = vehicle_id,
      id_temporada = (p_values->>'id_temporada')::integer, precio_aplicado = (terms->>'base')::numeric,
      descuento = (terms->>'discount')::numeric, costo_total = (terms->>'total')::numeric,
      anticipo_requerido = CASE WHEN estado = 'pendiente' THEN (terms->>'advance')::numeric ELSE anticipo_requerido END,
      condiciones_reserva = terms
    WHERE id_reserva = reservation RETURNING * INTO row_data;
    DELETE FROM public.reserva_extra WHERE id_reserva = reservation;
  ELSIF confirms THEN
    UPDATE public.reserva SET estado = 'confirmada' WHERE id_reserva = reservation RETURNING * INTO row_data;
  ELSE
    IF p_action IN ('cancel', 'no_show', 'expire') THEN
      refund := CASE p_action WHEN 'no_show' THEN 0 WHEN 'expire' THEN
        public.autoruta_reservation_refund(paid, starts, row_data.vence_anticipo AT TIME ZONE 'America/La_Paz')
        ELSE public.autoruta_reservation_refund(paid, starts, local_now) END;
      IF refund_exception IS NOT NULL AND p_action IN ('cancel', 'no_show') THEN
        IF p_kind IS DISTINCT FROM 'empleado' OR NOT EXISTS (
          SELECT 1 FROM public.usuario u JOIN public.rol r USING (id_rol)
          WHERE u.id_usuario = p_actor AND lower(trim(r.nombre)) = 'administrador'
        ) THEN
          RAISE EXCEPTION USING ERRCODE = 'RS403', MESSAGE = 'Solo el dueño puede autorizar esta excepción.';
        END IF;
        exception_percent := (refund_exception->>'porcentaje')::numeric;
        IF (p_action = 'cancel' AND local_now::date <> starts::date)
          OR exception_percent IS NULL OR exception_percent <= 0 OR exception_percent > 100
          OR length(trim(coalesce(refund_exception->>'motivo', ''))) NOT BETWEEN 3 AND 500 THEN
          RAISE EXCEPTION USING ERRCODE = 'RS422', MESSAGE = 'Indica una excepción válida para cancelación el mismo día o inasistencia.';
        END IF;
        refund := round(paid * exception_percent / 100, 2);
        refund_exception := jsonb_build_object('porcentaje', exception_percent, 'motivo', trim(refund_exception->>'motivo'),
          'id_usuario', p_actor, 'fecha', now_at);
      END IF;
      guarantee := (payment->>'guarantee')::numeric;
      IF guarantee IS NULL OR guarantee < 0 OR guarantee >= 'Infinity'::numeric THEN
        RAISE EXCEPTION USING ERRCODE = 'RS503', MESSAGE = 'No se pudo verificar la garantía en custodia.';
      END IF;
    END IF;
    UPDATE public.reserva SET estado = CASE WHEN p_action = 'no_show' THEN 'no presentada' ELSE 'cancelada' END,
      reembolso_previsto = refund, garantia_a_devolver = guarantee, excepcion_reembolso = refund_exception,
      motivo_cancelacion = CASE p_action WHEN 'expire' THEN 'anticipo_vencido' WHEN 'no_show' THEN 'inasistencia'
        ELSE 'solicitada' END
    WHERE id_reserva = reservation RETURNING * INTO row_data;
  END IF;
  IF p_action IN ('create', 'change') THEN
    INSERT INTO public.reserva_extra (id_reserva, id_extra, cantidad, precio_cobrado)
    SELECT row_data.id_reserva, e.id_extra, e.cantidad, e.precio_cobrado
      FROM jsonb_to_recordset(p_values->'extras_cotizados') e(id_extra integer, cantidad integer, precio_cobrado numeric);
  END IF;
  PERFORM public.autoruta_append_audit(jsonb_build_object(
    'module', 'reservations', 'action', p_action, 'result', 'success',
    'actor_kind', p_kind, 'actor_id', p_actor, 'entity_kind', 'vehiculo', 'entity_id', vehicle_id));
  RETURN public.autoruta_reservation_project(row_data);
END;
$$;

-- Pagos avisa de una acreditación ya persistida. No recibe montos ni registra pagos.
CREATE FUNCTION public.autoruta_confirm_reservation_after_payment(p_reservation integer, p_actor integer DEFAULT NULL)
RETURNS jsonb LANGUAGE sql SET search_path = '' AS $$
  SELECT public.autoruta_write_reservation(CASE WHEN p_actor IS NOT NULL THEN 'empleado' END, p_actor, 'payment_confirm',
    jsonb_build_object('id_reserva', p_reservation));
$$;

-- Firma utilizada por feature/pagos-garantias tras insertar el movimiento acreedor.
CREATE FUNCTION public.autoruta_confirm_paid_reservation(
  p_actor integer, p_branch integer, p_reservation integer, p_revision text, p_payment integer
)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
BEGIN
  IF p_actor IS NULL OR p_branch IS NULL OR p_payment IS NULL OR p_revision IS NULL
    OR public.autoruta_reservation_scope('empleado', p_actor, false) IS DISTINCT FROM p_branch THEN
    RAISE EXCEPTION USING ERRCODE = 'RS403', MESSAGE = 'La sucursal del pago no pertenece al operador.';
  END IF;
  RETURN public.autoruta_write_reservation('empleado', p_actor, 'payment_confirm',
    jsonb_build_object('id_reserva', p_reservation, 'revision', p_revision, 'id_pago', p_payment));
END;
$$;

CREATE FUNCTION public.autoruta_reservation_payment_terms(p_actor integer, p_branch integer, p_reservation integer)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = '' AS $$
DECLARE result jsonb;
BEGIN
  IF p_branch IS NULL OR public.autoruta_reservation_scope('empleado', p_actor, false) IS DISTINCT FROM p_branch THEN
    RAISE EXCEPTION USING ERRCODE = 'RS403', MESSAGE = 'La reserva no pertenece a la sucursal del operador.';
  END IF;
  SELECT jsonb_build_object('reservation_id', r.id_reserva, 'branch_id', r.id_sucursal_salida,
    'customer_id', r.id_cliente, 'vehicle_id', r.id_vehiculo, 'revision', r.revision::text, 'state', r.estado,
    'currency', r.condiciones_reserva->>'moneda', 'confirmed_price', r.costo_total::text,
    'deposit_required', r.condiciones_reserva->>'guarantee', 'advance_required', r.anticipo_requerido::text,
    'advance_deadline', r.vence_anticipo,
    'advance_open', r.estado = 'pendiente' AND r.vence_anticipo > statement_timestamp(),
    'available_to_confirm', r.fecha_inicio > statement_timestamp() AT TIME ZONE 'America/La_Paz'
      AND public.autoruta_reservation_slot(v, r.fecha_inicio, r.fecha_fin, r.id_reserva,
        r.id_sucursal_salida, r.id_sucursal_recepcion))
  INTO result FROM public.reserva r JOIN public.vehiculo v USING (id_vehiculo)
  WHERE r.id_reserva = p_reservation AND r.id_sucursal_salida = p_branch AND r.condiciones_reserva IS NOT NULL;
  IF NOT FOUND THEN
    RAISE EXCEPTION USING ERRCODE = 'RS404', MESSAGE = 'La reserva no tiene un expediente financiero verificable.';
  END IF;
  RETURN result;
END;
$$;

CREATE FUNCTION public.autoruta_due_reservations(p_after integer, p_limit integer)
RETURNS jsonb LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  SELECT coalesce(jsonb_agg(r.id_reserva ORDER BY r.id_reserva), '[]'::jsonb) FROM (
    SELECT id_reserva FROM public.reserva WHERE estado = 'pendiente' AND vence_anticipo <= statement_timestamp()
      AND id_reserva > p_after ORDER BY id_reserva LIMIT least(100, greatest(1, p_limit))
  ) r;
$$;

CREATE FUNCTION public.autoruta_confirmed_reservations(
  p_branch integer, p_reservation integer, p_vehicle integer, p_offset integer, p_limit integer,
  p_from timestamptz DEFAULT NULL
)
RETURNS jsonb LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  SELECT coalesce(jsonb_agg(jsonb_build_object(
    'id', r.id_reserva, 'revision', r.revision::text, 'status', r.estado,
    'customer_id', r.id_cliente, 'vehicle_id', r.id_vehiculo, 'category_id', r.id_categoria_reservada,
    'starts_at', r.fecha_inicio AT TIME ZONE 'America/La_Paz', 'ends_at', r.fecha_fin AT TIME ZONE 'America/La_Paz',
    'pickup_branch_id', r.id_sucursal_salida, 'return_branch_id', r.id_sucursal_recepcion,
    'terms_version', r.condiciones_reserva#>>'{terminos_aceptados,version}'
  ) ORDER BY r.fecha_inicio, r.id_reserva), '[]'::jsonb)
  FROM (
    SELECT * FROM public.reserva WHERE estado = 'confirmada'
      AND condiciones_reserva#>>'{terminos_aceptados,version}' IS NOT NULL
      AND id_sucursal_salida = p_branch AND id_sucursal_recepcion IS NOT NULL AND id_categoria_reservada IS NOT NULL
      AND (p_reservation IS NULL OR id_reserva = p_reservation)
      AND (p_vehicle IS NULL OR id_vehiculo = p_vehicle)
      AND (p_from IS NULL OR fecha_inicio >= p_from AT TIME ZONE 'America/La_Paz')
    ORDER BY fecha_inicio, id_reserva OFFSET greatest(0, p_offset) LIMIT least(100, greatest(1, p_limit))
  ) r;
$$;

REVOKE ALL ON FUNCTION public.autoruta_reservation_revision(),
  public.autoruta_reservation_authority(text,jsonb), public.autoruta_reservation_authoritative(text,jsonb),
  public.autoruta_reservation_branch_open(integer,timestamp,boolean),
  public.autoruta_reservation_slot(public.vehiculo,timestamp,timestamp,integer,integer,integer,boolean),
  public.autoruta_reservation_terms(), public.autoruta_reservation_refund(numeric,timestamp,timestamp),
  public.autoruta_reservation_scope(text,integer,boolean),
  public.autoruta_reservation_project(public.reserva), public.autoruta_reservation_intent(jsonb),
  public.autoruta_reservation_availability(timestamp,timestamp,integer,integer,integer,integer,integer),
  public.autoruta_read_reservations(text,integer,text,jsonb), public.autoruta_write_reservation(text,integer,text,jsonb),
  public.autoruta_confirm_reservation_after_payment(integer,integer),
  public.autoruta_confirm_paid_reservation(integer,integer,integer,text,integer),
  public.autoruta_reservation_payment_terms(integer,integer,integer),
  public.autoruta_due_reservations(integer,integer), public.autoruta_confirmed_reservations(integer,integer,integer,integer,integer,timestamptz)
  FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION
  public.autoruta_reservation_availability(timestamp,timestamp,integer,integer,integer,integer,integer),
  public.autoruta_read_reservations(text,integer,text,jsonb), public.autoruta_write_reservation(text,integer,text,jsonb),
  public.autoruta_confirm_reservation_after_payment(integer,integer),
  public.autoruta_confirm_paid_reservation(integer,integer,integer,text,integer),
  public.autoruta_reservation_payment_terms(integer,integer,integer),
  public.autoruta_due_reservations(integer,integer), public.autoruta_confirmed_reservations(integer,integer,integer,integer,integer,timestamptz)
  TO service_role;

COMMIT;
