-- Enlace interno 07/09. Ensayar en una instancia aislada antes de autorizar su instalación.
BEGIN;
DO $$
BEGIN
  RAISE EXCEPTION 'AutoRuta 09a bloqueada: falta validar el enlace en PostgreSQL aislado';
END;
$$;

CREATE FUNCTION public.autoruta_pagos_estado_reserva(
  p_reservation integer, p_deadline timestamptz, p_now timestamptz
) RETURNS jsonb LANGUAGE sql STABLE SET search_path = '' AS $$
  WITH RECURSIVE expediente AS (
    SELECT r.id_reserva, r.id_sucursal_salida AS branch, r.revision,
      r.condiciones_reserva->>'moneda' AS currency, r.costo_total,
      r.anticipo_requerido, (r.condiciones_reserva->>'guarantee')::numeric AS deposit
    FROM public.reserva r
    WHERE r.id_reserva = p_reservation
      AND r.vence_anticipo = p_deadline AND isfinite(p_deadline) AND isfinite(p_now)
      AND r.condiciones_reserva->>'moneda' = 'BOB'
      AND r.id_sucursal_salida IS NOT NULL
      AND r.costo_total > 0 AND r.costo_total < 'Infinity'::numeric AND r.anticipo_requerido > 0
      AND r.condiciones_reserva->>'guarantee' ~ '^[0-9]{1,18}([.][0-9]{1,10})?$'
  ), pagos AS (
    SELECT p.* FROM public.pago p
    JOIN expediente e USING (id_reserva)
    WHERE p.autoruta_registered_at <= p_now OR p.autoruta_registered_at IS NULL
  ), aportes AS (
    SELECT g.* FROM public.autoruta_guarantee_movement g
    JOIN expediente e USING (id_reserva) WHERE g.registered_at <= p_now
  ), raices AS (
    SELECT id_pago AS payment_id, NULL::uuid AS contribution_id,
      tipo_pago AS kind, monto AS amount, metodo_pago AS method,
      autoruta_effective_at AS effective_at, autoruta_registered_at AS registered_at
    FROM pagos WHERE autoruta_accreditation = 'acreditado'
      AND autoruta_accreditation_source IS NOT NULL
    UNION ALL
    SELECT NULL::integer, id, nature, amount, method, effective_at, registered_at
    FROM aportes WHERE accreditation = 'acreditado' AND accreditation_source IS NOT NULL
  ), ajustes AS (
    SELECT a.*, (
      approval.purpose = CASE WHEN a.operation = 'refund' THEN 'refund_exception' ELSE a.operation END
      AND approval.id_sucursal = a.id_sucursal AND approval.currency = a.currency
      AND approval.source_revision = a.source_revision AND approval.policy_revision = a.policy_revision
      AND approval.amount >= a.amount AND approval.approved_at <= a.registered_at
      AND (approval.expires_at IS NULL OR approval.expires_at > a.registered_at)
      AND (a.original_adjustment IS NULL OR approval.source_id = a.original_adjustment)
    ) IS TRUE AS authorized
    FROM public.autoruta_finance_adjustment a
    JOIN expediente e USING (id_reserva)
    LEFT JOIN public.autoruta_finance_authorization approval
      ON approval.id = a.authorization_id AND approval.id_reserva = a.id_reserva
    WHERE a.registered_at <= p_now
  ), cadena AS (
    SELECT a.id, a.amount, a.effective_at, a.registered_at, r.method,
      r.payment_id, r.contribution_id, ARRAY[a.id] AS path, -1 AS sign
    FROM ajustes a JOIN raices r ON
      (r.payment_id = a.original_payment OR r.contribution_id = a.original_contribution)
    JOIN expediente e ON a.id_sucursal = e.branch AND a.currency = e.currency
    WHERE a.method = r.method AND a.effective_at >= r.effective_at
      AND a.registered_at >= r.registered_at AND a.effective_at <= a.registered_at
      AND CASE
        WHEN a.operation = 'refund' THEN r.payment_id IS NOT NULL AND a.evidence_id IS NOT NULL
          AND (a.authorization_id IS NULL OR a.authorized)
        WHEN a.operation = 'guarantee_return' THEN r.contribution_id IS NOT NULL AND a.evidence_id IS NOT NULL
        WHEN a.operation = 'deduction' THEN r.contribution_id IS NOT NULL AND a.authorized
        WHEN a.operation = 'reversal' THEN a.authorized AND a.evidence_id IS NOT NULL
        ELSE false
      END
    UNION ALL
    SELECT a.id, a.amount, a.effective_at, a.registered_at, c.method,
      c.payment_id, c.contribution_id, c.path || a.id, -c.sign
    FROM cadena c JOIN ajustes a ON a.original_adjustment = c.id
    JOIN expediente e ON a.id_sucursal = e.branch AND a.currency = e.currency
    WHERE a.operation = 'reversal' AND NOT (a.id = ANY(c.path))
      AND a.authorized AND a.evidence_id IS NOT NULL
      AND a.method = c.method AND a.effective_at >= c.effective_at
      AND a.registered_at >= c.registered_at AND a.effective_at <= a.registered_at
  ), netos AS (
    SELECT r.*, r.amount + coalesce((
      SELECT sum(c.sign * c.amount) FROM cadena c
      WHERE c.payment_id = r.payment_id OR c.contribution_id = r.contribution_id
    ), 0) AS net
    FROM raices r
  )
  SELECT CASE WHEN
    EXISTS (SELECT 1 FROM pagos p WHERE
      p.autoruta_registered_at IS NULL OR p.autoruta_currency IS DISTINCT FROM e.currency
      OR p.autoruta_branch IS DISTINCT FROM e.branch
      OR (p.autoruta_accreditation IN ('registrado', 'acreditado')) IS NOT TRUE
      OR (p.autoruta_effective_at <= p.autoruta_registered_at) IS NOT TRUE
      OR NOT isfinite(p.autoruta_effective_at) OR NOT isfinite(p.autoruta_registered_at))
    OR EXISTS (SELECT 1 FROM aportes g WHERE
      g.currency <> e.currency OR g.id_sucursal <> e.branch
      OR g.accreditation NOT IN ('registrado', 'acreditado')
      OR g.effective_at > g.registered_at
      OR NOT isfinite(g.effective_at) OR NOT isfinite(g.registered_at))
    OR EXISTS (SELECT 1 FROM ajustes a WHERE NOT isfinite(a.registered_at)
      OR NOT isfinite(a.effective_at) OR NOT EXISTS (SELECT 1 FROM cadena c WHERE c.id = a.id))
    OR EXISTS (
      SELECT 1 FROM public.autoruta_finance_adjustment a
      WHERE a.id_reserva <> p_reservation AND a.registered_at <= p_now AND (
        EXISTS (SELECT 1 FROM raices r WHERE
          r.payment_id = a.original_payment OR r.contribution_id = a.original_contribution)
        OR EXISTS (SELECT 1 FROM cadena c WHERE c.id = a.original_adjustment)
      )
    )
    OR EXISTS (SELECT 1 FROM netos n WHERE n.net < 0 OR n.net > n.amount)
    OR EXISTS (SELECT 1 FROM cadena c WHERE
      (SELECT coalesce(sum(h.amount), 0) FROM cadena h
       WHERE h.path[cardinality(h.path) - 1] = c.id) > c.amount)
    OR EXISTS (SELECT 1 FROM raices r WHERE
      (SELECT coalesce(sum(c.amount), 0) FROM cadena c WHERE cardinality(c.path) = 1
       AND (c.payment_id = r.payment_id OR c.contribution_id = r.contribution_id)) > r.amount)
    THEN jsonb_build_object('verified', false)
    ELSE jsonb_build_object(
      'verified', true, 'revision', e.revision::text, 'currency', e.currency,
      'confirmed_price', e.costo_total, 'advance_required', e.anticipo_requerido,
      'deposit_required', e.deposit,
      'paid', coalesce(sum(n.net) FILTER (WHERE n.kind = 'adelanto'), 0),
      'timely', coalesce(sum(n.net) FILTER (WHERE n.kind = 'adelanto'
        AND n.effective_at < p_deadline AND n.registered_at < p_deadline), 0),
      'guarantee', coalesce(sum(n.net) FILTER (WHERE n.kind = 'aporte'), 0),
      'advance_references', coalesce(jsonb_agg('P-' || n.payment_id ORDER BY n.payment_id)
        FILTER (WHERE n.kind = 'adelanto' AND n.net > 0
          AND n.effective_at < p_deadline AND n.registered_at < p_deadline), '[]'::jsonb),
      'deposit_references', coalesce(jsonb_agg('G-' || n.contribution_id ORDER BY n.contribution_id)
        FILTER (WHERE n.kind = 'aporte' AND n.net > 0), '[]'::jsonb)
    )
  END
  FROM expediente e LEFT JOIN netos n ON true
  GROUP BY e.revision, e.currency, e.costo_total, e.anticipo_requerido, e.deposit, e.branch
  UNION ALL SELECT jsonb_build_object('verified', false)
    WHERE NOT EXISTS (SELECT 1 FROM expediente);
$$;

-- La autoridad se invoca desde las RPC existentes. No se expone por PostgREST.
REVOKE ALL ON FUNCTION public.autoruta_pagos_estado_reserva(integer,timestamptz,timestamptz)
  FROM PUBLIC, anon, authenticated, service_role;

CREATE FUNCTION public.autoruta_finance_agreed_advance(p_reservation integer, p_context jsonb)
RETURNS numeric LANGUAGE sql STABLE SET search_path = '' AS $$
  SELECT r.anticipo_requerido FROM public.reserva r
  WHERE r.id_reserva = p_reservation
    AND r.revision::text = p_context->>'revision'
    AND r.costo_total = (p_context->>'confirmed_price')::numeric
    AND r.condiciones_reserva->>'moneda' = 'BOB'
    AND p_context->>'currency' = 'BOB' AND p_context->>'currency_scale' = '2';
$$;

REVOKE ALL ON FUNCTION public.autoruta_finance_agreed_advance(integer,jsonb)
  FROM PUBLIC, anon, authenticated, service_role;

-- Usar el umbral persistido también al registrar y proyectar pagos en 09.
DO $$
DECLARE
  definition text := pg_get_functiondef('public.autoruta_finance_projection(integer,jsonb)'::regprocedure);
  previous text := '(p_context->>''confirmed_price'')::numeric * 0.30';
  parts text[];
BEGIN
  parts := string_to_array(definition, previous);
  IF cardinality(parts) <> 2 THEN
    RAISE EXCEPTION 'AutoRuta 09a requiere la proyección financiera del paso 09';
  END IF;
  EXECUTE parts[1] || 'public.autoruta_finance_agreed_advance(p_reservation,p_context)' || parts[2];
END;
$$;

-- PaymentVerificationAdapter conserva el contrato y los permisos del paso 09.
CREATE OR REPLACE FUNCTION public.autoruta_finance_verification(
  p_actor integer, p_branch integer, p_reservation integer, p_revision text
) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  expediente public.reserva%ROWTYPE;
  balance jsonb;
BEGIN
  PERFORM public.autoruta_finance_actor(p_actor, p_branch, ARRAY[2,5]);
  SELECT * INTO expediente FROM public.reserva
    WHERE id_reserva = p_reservation AND id_sucursal_salida = p_branch;
  IF NOT FOUND THEN RAISE EXCEPTION USING ERRCODE = 'AF404'; END IF;
  IF expediente.revision::text IS DISTINCT FROM p_revision THEN
    RAISE EXCEPTION USING ERRCODE = 'AF412';
  END IF;
  balance := public.autoruta_pagos_estado_reserva(p_reservation, expediente.vence_anticipo, statement_timestamp());
  IF balance->'verified' IS DISTINCT FROM 'true'::jsonb THEN
    RAISE EXCEPTION USING ERRCODE = 'AF503';
  END IF;
  IF balance->>'revision' IS DISTINCT FROM p_revision THEN
    RAISE EXCEPTION USING ERRCODE = 'AF412';
  END IF;
  RETURN jsonb_build_object(
    'currency', balance->>'currency', 'revision', p_revision,
    'advance_required', balance->>'advance_required', 'deposit_required', balance->>'deposit_required',
    'advance_amount', balance->>'timely', 'deposit_amount', balance->>'guarantee',
    'advance_accredited', (balance->>'timely')::numeric >= (balance->>'advance_required')::numeric,
    'deposit_accredited', (balance->>'guarantee')::numeric >= (balance->>'deposit_required')::numeric,
    'advance_references', balance->'advance_references', 'deposit_references', balance->'deposit_references'
  );
END;
$$;

COMMIT;
