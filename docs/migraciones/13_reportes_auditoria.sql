-- Propuesta. Verificar fuentes y alcance del dueño antes de instalar.
BEGIN;
DO $$ BEGIN RAISE EXCEPTION 'AutoRuta 13 bloqueada: validar esquema, autoridades y resultados agregados'; END $$;

-- Mantener la bitácora única y las extensiones acumulativas de 08–11.
CREATE INDEX autoruta_audit_subject_lookup
  ON public.autoruta_audit_event(entity_kind,entity_id,occurred_at DESC,id DESC);
CREATE INDEX autoruta_audit_branch_before ON public.autoruta_audit_event((("before"->>'id_sucursal')));
CREATE INDEX autoruta_audit_branch_after ON public.autoruta_audit_event((("after"->>'id_sucursal')));
REVOKE INSERT,UPDATE,DELETE,TRUNCATE ON public.autoruta_audit_event FROM PUBLIC,anon,authenticated,service_role;

CREATE FUNCTION public.autoruta_business_report(p_actor integer,p_branch integer,p_kind text,p_filter jsonb)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE
  since_day date := (p_filter->>'start')::date;
  until_day date := (p_filter->>'end')::date;
  since_instant timestamptz;
  until_instant timestamptz;
  vehicle integer := (p_filter->>'vehicle')::integer;
  page_limit integer := coalesce((p_filter->>'limit')::integer,25);
  page_offset integer := coalesce((p_filter->>'offset')::integer,0);
  group_mode text := coalesce(p_filter->>'grouping','day');
  groups jsonb := '[]';
  unavailable jsonb := '[]';
  rows jsonb;
  external jsonb;
BEGIN
  IF (p_kind IN ('dashboard','financial','revenue','costs','vehicle-profitability','fleet','reservations',
    'rentals','customers','receivables','maintenance','incidents','cash-closings','monthly-summary')) IS NOT TRUE
    OR since_day IS NULL OR until_day IS NULL OR NOT isfinite(since_day) OR NOT isfinite(until_day)
    OR until_day-since_day NOT BETWEEN 1 AND 366 OR page_limit NOT BETWEEN 1 AND 100 OR page_offset<0
    OR group_mode NOT IN ('day','month','year','vehicle','employee','method')
  THEN RAISE EXCEPTION USING ERRCODE='AN422'; END IF;
  IF NOT EXISTS(
    SELECT 1 FROM public.usuario u JOIN public.rol r USING(id_rol) JOIN auth.users a ON a.id=u.auth_user_id
    WHERE u.id_usuario=p_actor AND u.id_sucursal=p_branch AND lower(btrim(r.nombre))='administrador'
      AND lower(u.estado)='activo' AND a.email_confirmed_at IS NOT NULL
      AND (a.banned_until IS NULL OR a.banned_until<=statement_timestamp())
      AND (u.bloqueado_hasta IS NULL OR u.bloqueado_hasta<=statement_timestamp())
      AND NOT public.autoruta_access_blocked(a.id)
  ) THEN RAISE EXCEPTION USING ERRCODE='AN403'; END IF;
  IF vehicle IS NOT NULL AND NOT EXISTS(SELECT 1 FROM public.vehiculo
    WHERE id_vehiculo=vehicle AND id_sucursal=p_branch)
  THEN RAISE EXCEPTION USING ERRCODE='AN404'; END IF;
  since_instant:=since_day::timestamp AT TIME ZONE 'America/La_Paz';
  until_instant:=until_day::timestamp AT TIME ZONE 'America/La_Paz';

  IF p_kind IN ('dashboard','fleet','monthly-summary') THEN
    SELECT coalesce(jsonb_agg(jsonb_build_object('label',estado,'value',total::text) ORDER BY estado),'[]')
      INTO rows FROM (SELECT v.estado,count(*) AS total FROM public.vehiculo v
        WHERE v.id_sucursal=p_branch AND (vehicle IS NULL OR v.id_vehiculo=vehicle) GROUP BY v.estado) fleet;
    groups:=groups||jsonb_build_array(jsonb_build_object('name','Estado actual de flota','rows',rows));
    unavailable:=unavailable||jsonb_build_array('Ocupación histórica y aptitud completa');
  END IF;

  IF p_kind IN ('dashboard','rentals','monthly-summary') THEN
    SELECT jsonb_build_array(
      jsonb_build_object('label','Alquileres registrados','value',count(*)::text),
      jsonb_build_object('label','Alquileres sin devolución registrada','value',
        (count(*) FILTER(WHERE NOT EXISTS(SELECT 1 FROM public.devolucion d WHERE d.id_alquiler=a.id_alquiler)))::text)
    ) INTO rows FROM public.alquiler a JOIN public.reserva r USING(id_reserva)
      WHERE a.id_sucursal=p_branch AND (vehicle IS NULL OR r.id_vehiculo=vehicle)
        AND a.fecha_alquiler>=since_day AND a.fecha_alquiler<until_day;
    groups:=groups||jsonb_build_array(jsonb_build_object('name','Alquileres por fecha efectiva','rows',rows));
    unavailable:=unavailable||jsonb_build_array('Retrasos y próximos alquileres verificados');
  END IF;

  IF p_kind IN ('dashboard','financial','revenue','vehicle-profitability','monthly-summary') THEN
    IF EXISTS(SELECT 1 FROM pg_attribute WHERE attrelid='public.pago'::regclass
      AND attname='autoruta_accreditation' AND NOT attisdropped) THEN
      SELECT coalesce(jsonb_agg(jsonb_build_object('label',label,'value',total::text,'detail',currency) ORDER BY label,currency),'[]')
      INTO rows FROM (
        SELECT concat(CASE group_mode
          WHEN 'month' THEN to_char(p.autoruta_effective_at AT TIME ZONE 'America/La_Paz','YYYY-MM')
          WHEN 'year' THEN to_char(p.autoruta_effective_at AT TIME ZONE 'America/La_Paz','YYYY')
          WHEN 'vehicle' THEN concat('Vehículo #',r.id_vehiculo)
          WHEN 'employee' THEN concat('Empleado #',p.autoruta_actor)
          WHEN 'method' THEN p.metodo_pago
          ELSE (p.autoruta_effective_at AT TIME ZONE 'America/La_Paz')::date::text END,' / ',p.tipo_pago) AS label,
          p.autoruta_currency AS currency,sum(p.monto) AS total
        FROM public.pago p JOIN public.reserva r USING(id_reserva)
        WHERE p.autoruta_accreditation='acreditado' AND p.autoruta_branch=p_branch AND p.autoruta_currency IS NOT NULL
          AND p.autoruta_effective_at>=since_instant AND p.autoruta_effective_at<until_instant
          AND (vehicle IS NULL OR r.id_vehiculo=vehicle)
        GROUP BY 1,2 ORDER BY 1,2 LIMIT page_limit OFFSET page_offset
      ) payments;
      groups:=groups||jsonb_build_array(jsonb_build_object('name','Cobros brutos acreditados','rows',rows));
    ELSE unavailable:=unavailable||jsonb_build_array('Cobros acreditados');
    END IF;

    IF to_regclass('public.autoruta_finance_adjustment') IS NOT NULL AND
      to_regclass('public.autoruta_guarantee_movement') IS NOT NULL THEN
      SELECT coalesce(jsonb_agg(jsonb_build_object('label',operation,'value',total::text,'detail',currency)
        ORDER BY operation,currency),'[]') INTO rows FROM (
        SELECT operation,currency,sum(amount) total FROM (
          SELECT x.operation,x.currency,x.amount FROM public.autoruta_finance_adjustment x
            JOIN public.reserva r USING(id_reserva)
            WHERE x.id_sucursal=p_branch AND (vehicle IS NULL OR r.id_vehiculo=vehicle)
              AND x.effective_at>=since_instant AND x.effective_at<until_instant
          UNION ALL
          SELECT 'garantias_acreditadas',g.currency,g.amount FROM public.autoruta_guarantee_movement g
            JOIN public.reserva r USING(id_reserva)
            WHERE g.id_sucursal=p_branch AND g.accreditation='acreditado'
              AND (vehicle IS NULL OR r.id_vehiculo=vehicle)
              AND g.effective_at>=since_instant AND g.effective_at<until_instant
        ) movements GROUP BY operation,currency
      ) totals;
      groups:=groups||jsonb_build_array(jsonb_build_object('name','Garantías y ajustes por separado','rows',rows));
    ELSE unavailable:=unavailable||jsonb_build_array('Ajustes y garantías acreditadas');
    END IF;
    unavailable:=unavailable||jsonb_build_array('Ingresos reconocidos, custodia neta y rentabilidad completa');
  END IF;

  IF p_kind IN ('costs','maintenance','vehicle-profitability','monthly-summary') THEN
    IF EXISTS(SELECT 1 FROM pg_attribute WHERE attrelid='public.mantenimiento'::regclass
      AND attname='autoruta_completed_at' AND NOT attisdropped) THEN
      SELECT coalesce(jsonb_agg(jsonb_build_object('label',label,'value',registered::text,'detail',currency)
        ORDER BY label,currency),'[]') INTO rows FROM (
        SELECT concat('#',id_vehiculo,' / taller #',id_taller) AS label, autoruta_currency AS currency,
          sum(costo_total) AS registered
        FROM public.mantenimiento
        WHERE autoruta_branch=p_branch AND (vehicle IS NULL OR id_vehiculo=vehicle) AND autoruta_currency IS NOT NULL
          AND autoruta_completed_at>=since_instant AND autoruta_completed_at<until_instant
        GROUP BY 1,2 ORDER BY 1,2 LIMIT page_limit OFFSET page_offset
      ) costs;
      groups:=groups||jsonb_build_array(jsonb_build_object('name','Costos finales de mantenimiento registrados','rows',rows));
      IF p_kind='maintenance' THEN
        SELECT coalesce(jsonb_agg(jsonb_build_object('label',label,'value',amount::text,'detail',currency)
          ORDER BY label,currency),'[]') INTO rows FROM (
          SELECT concat(to_char(autoruta_completed_at AT TIME ZONE 'America/La_Paz','YYYY-MM'),
            ' / vehículo #',id_vehiculo,' / taller #',id_taller,' / ',measure.name) AS label,
            autoruta_currency AS currency,sum(measure.amount) AS amount
          FROM public.mantenimiento CROSS JOIN LATERAL (VALUES
            ('estimado',costo_estimado),('cobrado por taller',costo_total)) AS measure(name,amount)
          WHERE autoruta_branch=p_branch AND (vehicle IS NULL OR id_vehiculo=vehicle) AND autoruta_currency IS NOT NULL
            AND autoruta_completed_at>=since_instant AND autoruta_completed_at<until_instant
          GROUP BY 1,2 ORDER BY 1,2 LIMIT page_limit OFFSET page_offset
        ) comparison;
        groups:=groups||jsonb_build_array(jsonb_build_object('name','Comparación estimado y registrado','rows',rows));
        SELECT jsonb_build_array(
          jsonb_build_object('label','Programados sin conclusión','value',
            (count(*) FILTER(WHERE autoruta_completed_at IS NULL))::text),
          jsonb_build_object('label','Urgentes sin conclusión','value',
            (count(*) FILTER(WHERE autoruta_completed_at IS NULL AND autoruta_urgent))::text),
          jsonb_build_object('label','Estimaciones registradas','value',(count(costo_estimado))::text)
        ) INTO rows FROM public.mantenimiento WHERE autoruta_branch=p_branch AND autoruta_revision IS NOT NULL
          AND (vehicle IS NULL OR id_vehiculo=vehicle) AND fecha_programada>=since_day AND fecha_programada<until_day;
        groups:=groups||jsonb_build_array(jsonb_build_object('name','Programación de mantenimiento','rows',rows));
      END IF;
    ELSE unavailable:=unavailable||jsonb_build_array('Costos y mantenimiento verificado');
    END IF;
    unavailable:=unavailable||jsonb_build_array('Otros gastos y tiempo completo fuera de servicio');
  END IF;

  IF p_kind IN ('incidents','monthly-summary') THEN
    IF EXISTS(SELECT 1 FROM pg_attribute WHERE attrelid='public.incidente'::regclass
      AND attname='autoruta_effective_at' AND NOT attisdropped) THEN
      SELECT coalesce(jsonb_agg(jsonb_build_object('label',concat(tipo,' / ',state),'value',total::text)
        ORDER BY tipo,state),'[]') INTO rows FROM (
        SELECT tipo,autoruta_state AS state,count(*) AS total FROM public.incidente
        WHERE autoruta_branch=p_branch AND (vehicle IS NULL OR id_vehiculo=vehicle)
          AND autoruta_effective_at>=since_instant AND autoruta_effective_at<until_instant GROUP BY 1,2
      ) incidents;
      groups:=groups||jsonb_build_array(jsonb_build_object('name','Incidentes registrados por tipo y estado','rows',rows));
    ELSE unavailable:=unavailable||jsonb_build_array('Incidentes verificados');
    END IF;
    unavailable:=unavailable||jsonb_build_array('Recuperaciones de daños conciliadas');
  END IF;

  IF p_kind='cash-closings' THEN
    IF vehicle IS NOT NULL THEN RAISE EXCEPTION USING ERRCODE='AN422'; END IF;
    IF to_regclass('public.autoruta_cash_closing') IS NOT NULL THEN
      SELECT coalesce(jsonb_agg(jsonb_build_object('label',label,'value',difference::text,'detail',currency)
        ORDER BY label,closing),'[]') INTO rows FROM (
        SELECT c.id AS closing,concat(c.business_day,' / empleado #',c.employee) AS label,c.currency,
          c.counted_cash-c.opening_cash-m.expected_flow AS difference
        FROM public.autoruta_cash_closing c LEFT JOIN public.autoruta_cash_closing_method m
          ON m.closing_id=c.id AND m.method='efectivo'
        WHERE c.id_sucursal=p_branch AND c.business_day>=since_day AND c.business_day<until_day
        ORDER BY c.business_day,c.employee,c.id LIMIT page_limit OFFSET page_offset
      ) closures;
      groups:=groups||jsonb_build_array(jsonb_build_object('name','Diferencia de efectivo en cierres registrados','rows',rows));
    ELSE unavailable:=unavailable||jsonb_build_array('Cierres de caja');
    END IF;
  END IF;

  IF p_kind='reservations' THEN
    SELECT coalesce(jsonb_agg(jsonb_build_object('label',state,'value',total::text) ORDER BY state),'[]')
      INTO rows FROM (
        SELECT r.estado AS state,count(*) AS total FROM public.reserva r
        WHERE r.fecha_reserva>=since_day AND r.fecha_reserva<until_day
          AND (vehicle IS NULL OR r.id_vehiculo=vehicle)
          AND EXISTS(SELECT 1 FROM public.alquiler a WHERE a.id_reserva=r.id_reserva AND a.id_sucursal=p_branch)
        GROUP BY r.estado
      ) base;
    groups:=groups||jsonb_build_array(jsonb_build_object('name','Reservas vinculadas a alquileres de la sucursal','rows',rows));
  ELSIF p_kind='customers' THEN
    SELECT coalesce(jsonb_agg(jsonb_build_object('label',concat('Cliente #',customer),'value',total::text)
      ORDER BY total DESC,customer),'[]') INTO rows FROM (
      SELECT r.id_cliente AS customer,count(*) AS total FROM public.alquiler a JOIN public.reserva r USING(id_reserva)
      WHERE a.id_sucursal=p_branch AND a.fecha_alquiler>=since_day AND a.fecha_alquiler<until_day
        AND (vehicle IS NULL OR r.id_vehiculo=vehicle)
      GROUP BY r.id_cliente ORDER BY total DESC,customer LIMIT page_limit OFFSET page_offset
    ) ranking;
    groups:=groups||jsonb_build_array(jsonb_build_object('name','Alquileres registrados por cliente','rows',rows));
  ELSIF p_kind='receivables' AND to_regclass('public.autoruta_receivable') IS NOT NULL THEN
    SELECT coalesce(jsonb_agg(jsonb_build_object('label',concat('Cliente #',customer),'value',total::text,'detail',currency)
      ORDER BY customer,currency),'[]') INTO rows FROM (
      SELECT r.id_cliente AS customer,o.currency,sum(o.amount) AS total FROM public.autoruta_receivable o
        JOIN public.reserva r USING(id_reserva)
      WHERE o.id_sucursal=p_branch AND o.originated_on>=since_day AND o.originated_on<until_day
        AND (vehicle IS NULL OR r.id_vehiculo=vehicle) GROUP BY customer,o.currency
      ORDER BY customer,o.currency LIMIT page_limit OFFSET page_offset
    ) original;
    groups:=groups||jsonb_build_array(jsonb_build_object('name','Importe original de obligaciones registradas','rows',rows));
  END IF;

  IF p_kind IN ('reservations','customers','receivables','dashboard','monthly-summary') THEN
    IF to_regprocedure('public.autoruta_business_authoritative(integer,integer,text,jsonb)') IS NOT NULL THEN
      EXECUTE 'SELECT public.autoruta_business_authoritative($1,$2,$3,$4)'
        INTO external USING p_actor,p_branch,p_kind,p_filter;
    END IF;
    IF external->'verified'='true'::jsonb AND jsonb_typeof(external->'groups')='array'
      AND jsonb_typeof(external->'unavailable')='array' THEN
      groups:=groups||(external->'groups'); unavailable:=unavailable||(external->'unavailable');
    ELSE unavailable:=unavailable||jsonb_build_array('Cartera, clientes y estados de reservas verificados');
    END IF;
  END IF;
  RETURN jsonb_build_object('branch',p_branch,'start',since_day,'end',until_day,'generated_at',statement_timestamp(),
    'partial',jsonb_array_length(unavailable)>0,'groups',groups,'unavailable',unavailable);
END $$;
REVOKE ALL ON FUNCTION public.autoruta_business_report(integer,integer,text,jsonb) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.autoruta_business_report(integer,integer,text,jsonb) TO service_role;
COMMIT;
