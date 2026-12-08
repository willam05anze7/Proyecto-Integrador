-- Validar primero en PostgreSQL/Supabase aislado.
BEGIN;

DO $$
BEGIN
  IF to_regprocedure('public.autoruta_write_branch(text,integer,integer,integer,jsonb)') IS NULL THEN
    RAISE EXCEPTION 'Falta el paso anterior de AutoRuta';
  END IF;
END;
$$;

CREATE UNIQUE INDEX autoruta_modelo_normalizado
  ON public.modelo (lower(btrim(marca)), lower(btrim(nombre_modelo)));
CREATE UNIQUE INDEX autoruta_placa_normalizada ON public.vehiculo (upper(btrim(placa)));

CREATE TABLE public.autoruta_documento_vehicular (
  id_documento uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  creado_en timestamptz NOT NULL DEFAULT statement_timestamp(),
  id_vehiculo integer NOT NULL REFERENCES public.vehiculo(id_vehiculo),
  tipo text NOT NULL CHECK (tipo IN ('impuesto', 'revision_tecnica')),
  fecha_vencimiento date NOT NULL
);
CREATE TABLE public.autoruta_rastreador_vehiculo (
  id_vehiculo integer PRIMARY KEY REFERENCES public.vehiculo(id_vehiculo),
  codigo text NOT NULL UNIQUE,
  activo boolean NOT NULL
);
ALTER TABLE public.autoruta_documento_vehicular ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.autoruta_rastreador_vehiculo ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.autoruta_documento_vehicular, public.autoruta_rastreador_vehiculo FROM PUBLIC, anon, authenticated, service_role;
GRANT SELECT ON public.autoruta_documento_vehicular, public.autoruta_rastreador_vehiculo TO service_role;

CREATE FUNCTION public.autoruta_fleet_write(
  p_action text, p_actor integer, p_vehicle integer, p_item integer, p_values jsonb
) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  v public.vehiculo;
  input_vehicle public.vehiculo;
  model public.modelo;
  previous_model public.modelo;
  accessory public.vehiculo_accesorio;
  policy public.seguro;
  document public.autoruta_documento_vehicular;
  tracker public.autoruta_rastreador_vehiculo;
  target_vehicle integer := p_vehicle;
  entity text := 'vehiculo';
  entity_id text;
  prior jsonb;
  next_values jsonb;
  output jsonb;
BEGIN
  IF NOT public.autoruta_is_enabled_admin(p_actor) THEN RAISE EXCEPTION USING ERRCODE = 'AR403'; END IF;

  IF jsonb_typeof(p_values) IS DISTINCT FROM 'object' THEN RAISE EXCEPTION USING ERRCODE = 'AR422'; END IF;
  IF p_action IN ('start_transfer','complete_transfer') THEN RAISE EXCEPTION USING ERRCODE = 'AR410'; END IF;

  IF p_action IN ('add_model','edit_model') THEN
    IF jsonb_typeof(p_values->'marca') IS DISTINCT FROM 'string'
      OR jsonb_typeof(p_values->'nombre_modelo') IS DISTINCT FROM 'string'
      OR length(btrim(p_values->>'marca')) NOT BETWEEN 1 AND 150
      OR length(btrim(p_values->>'nombre_modelo')) NOT BETWEEN 1 AND 150 THEN
      RAISE EXCEPTION USING ERRCODE = 'AR422';
    END IF;
    IF p_action = 'add_model' THEN
      INSERT INTO public.modelo(marca,nombre_modelo)
      VALUES (btrim(p_values->>'marca'),btrim(p_values->>'nombre_modelo')) RETURNING * INTO model;
    ELSE
      SELECT * INTO previous_model FROM public.modelo WHERE id_modelo = p_item FOR UPDATE;
      IF NOT FOUND THEN RAISE EXCEPTION USING ERRCODE = 'AR404'; END IF;
      prior := jsonb_build_object('marca',previous_model.marca,'nombre_modelo',previous_model.nombre_modelo);
      UPDATE public.modelo SET marca = btrim(p_values->>'marca'), nombre_modelo = btrim(p_values->>'nombre_modelo')
      WHERE id_modelo = p_item RETURNING * INTO model;
      IF NOT FOUND THEN RAISE EXCEPTION USING ERRCODE = 'AR404'; END IF;
    END IF;
    entity := 'modelo'; entity_id := model.id_modelo;
    next_values := jsonb_build_object('marca',model.marca,'nombre_modelo',model.nombre_modelo);
    output := next_values || jsonb_build_object('id_modelo',model.id_modelo);
  ELSIF p_action = 'create_vehicle' THEN
    IF p_values ?| ARRAY['estado','imagen_url','id_vehiculo']
      OR jsonb_typeof(p_values->'placa') IS DISTINCT FROM 'string'
      OR upper(btrim(p_values->>'placa')) !~ '^[A-Z0-9-]{1,20}$'
    THEN RAISE EXCEPTION USING ERRCODE = 'AR422'; END IF;
    input_vehicle := jsonb_populate_record(NULL::public.vehiculo, p_values);
    IF input_vehicle.anio IS NULL OR input_vehicle.anio NOT BETWEEN 1886 AND extract(year FROM current_date) + 1
      OR input_vehicle.id_modelo IS NULL OR input_vehicle.id_categoria IS NULL OR input_vehicle.id_sucursal IS NULL
      OR input_vehicle.kilometraje_actual < 0
      OR EXISTS (SELECT 1 FROM unnest(ARRAY[input_vehicle.monto_garantia,input_vehicle.tarifa_dia,
        input_vehicle.tarifa_semana,input_vehicle.tarifa_mes]) AS vals(amount)
        WHERE amount < 0 OR amount::text IN ('NaN','Infinity','-Infinity'))
      OR EXISTS (SELECT 1 FROM unnest(ARRAY[input_vehicle.color,input_vehicle.sector_estacionamiento,
        input_vehicle.tipo_combustible,input_vehicle.transmision]) AS vals(label)
        WHERE label IS NOT NULL AND length(btrim(label)) NOT BETWEEN 1 AND 150)
    THEN RAISE EXCEPTION USING ERRCODE = 'AR422'; END IF;
    INSERT INTO public.vehiculo(placa,anio,color,id_sucursal,id_categoria,id_modelo,
      kilometraje_actual,monto_garantia,tarifa_dia,tarifa_semana,tarifa_mes,sector_estacionamiento,tipo_combustible,transmision,estado)
    VALUES (upper(btrim(input_vehicle.placa)),input_vehicle.anio,input_vehicle.color,input_vehicle.id_sucursal,
      input_vehicle.id_categoria,input_vehicle.id_modelo,coalesce(input_vehicle.kilometraje_actual,0),
      coalesce(input_vehicle.monto_garantia,0),coalesce(input_vehicle.tarifa_dia,0),coalesce(input_vehicle.tarifa_semana,0),
      coalesce(input_vehicle.tarifa_mes,0),input_vehicle.sector_estacionamiento,coalesce(input_vehicle.tipo_combustible,'gasolina'),
      coalesce(input_vehicle.transmision,'manual'),'disponible') RETURNING * INTO v;
    entity_id := v.id_vehiculo; output := to_jsonb(v.id_vehiculo);
    next_values := to_jsonb(v) - 'estado' || jsonb_build_object('estado_vehiculo',v.estado);
  ELSE
    SELECT * INTO v FROM public.vehiculo WHERE id_vehiculo = target_vehicle FOR UPDATE;
    IF NOT FOUND THEN RAISE EXCEPTION USING ERRCODE = 'AR404'; END IF;
    entity_id := v.id_vehiculo;
    CASE p_action
      WHEN 'edit_vehicle' THEN
        IF p_values ?| ARRAY['estado','id_sucursal','placa','imagen_url'] THEN RAISE EXCEPTION USING ERRCODE = 'AR422'; END IF;
        input_vehicle := jsonb_populate_record(v, p_values);
        IF input_vehicle.anio IS NULL OR input_vehicle.anio NOT BETWEEN 1886 AND extract(year FROM current_date) + 1
          OR input_vehicle.id_modelo IS NULL OR input_vehicle.id_categoria IS NULL OR input_vehicle.id_sucursal IS NULL
          OR input_vehicle.kilometraje_actual < 0
          OR EXISTS (SELECT 1 FROM unnest(ARRAY[input_vehicle.monto_garantia,input_vehicle.tarifa_dia,
            input_vehicle.tarifa_semana,input_vehicle.tarifa_mes]) AS vals(amount)
            WHERE amount < 0 OR amount::text IN ('NaN','Infinity','-Infinity'))
          OR EXISTS (SELECT 1 FROM unnest(ARRAY[input_vehicle.color,input_vehicle.sector_estacionamiento,
            input_vehicle.tipo_combustible,input_vehicle.transmision]) AS vals(label)
            WHERE label IS NOT NULL AND length(btrim(label)) NOT BETWEEN 1 AND 150)
        THEN RAISE EXCEPTION USING ERRCODE = 'AR422'; END IF;
        IF input_vehicle.kilometraje_actual IS NULL OR input_vehicle.monto_garantia IS NULL
          OR input_vehicle.tarifa_dia IS NULL OR input_vehicle.tarifa_semana IS NULL OR input_vehicle.tarifa_mes IS NULL
          OR input_vehicle.tipo_combustible IS NULL OR input_vehicle.transmision IS NULL
        THEN RAISE EXCEPTION USING ERRCODE = 'AR422'; END IF;
        prior := to_jsonb(v) - 'estado';
        UPDATE public.vehiculo SET anio=input_vehicle.anio,color=input_vehicle.color,
          id_categoria=input_vehicle.id_categoria,id_modelo=input_vehicle.id_modelo,
          kilometraje_actual=input_vehicle.kilometraje_actual,monto_garantia=input_vehicle.monto_garantia,
          tarifa_dia=input_vehicle.tarifa_dia,tarifa_semana=input_vehicle.tarifa_semana,tarifa_mes=input_vehicle.tarifa_mes,
          sector_estacionamiento=input_vehicle.sector_estacionamiento,tipo_combustible=input_vehicle.tipo_combustible,
          transmision=input_vehicle.transmision WHERE id_vehiculo=target_vehicle;
        next_values := to_jsonb(input_vehicle) - 'estado';
        output := to_jsonb(target_vehicle);
      WHEN 'image' THEN
        IF jsonb_typeof(p_values->'imagen_url') IS DISTINCT FROM 'string'
          OR p_values->>'imagen_url' !~ (
            '^https?://[A-Za-z0-9.:-]+/storage/v1/object/public/vehiculos/' || target_vehicle || '/[a-f0-9]{32}[.](jpg|png|webp)$')
        THEN RAISE EXCEPTION USING ERRCODE = 'AR422'; END IF;
        UPDATE public.vehiculo SET imagen_url=p_values->>'imagen_url' WHERE id_vehiculo=target_vehicle;
        output := to_jsonb(target_vehicle);
      WHEN 'add_accessory','edit_accessory','remove_accessory' THEN
        IF p_action <> 'remove_accessory' AND (
          jsonb_typeof(p_values->'nombre_accesorio') IS DISTINCT FROM 'string'
          OR length(btrim(p_values->>'nombre_accesorio')) NOT BETWEEN 1 AND 150
        ) THEN RAISE EXCEPTION USING ERRCODE = 'AR422'; END IF;
        IF p_action <> 'add_accessory' THEN
          SELECT jsonb_build_object('nombre_accesorio', a.nombre_accesorio) INTO prior
            FROM public.vehiculo_accesorio a WHERE a.id_vehiculo = target_vehicle AND a.id_accesorio = p_item;
        END IF;
        IF p_action='add_accessory' THEN
          INSERT INTO public.vehiculo_accesorio(id_vehiculo,nombre_accesorio)
          VALUES(target_vehicle,p_values->>'nombre_accesorio') RETURNING * INTO accessory;
        ELSIF p_action='edit_accessory' THEN
          UPDATE public.vehiculo_accesorio SET nombre_accesorio=p_values->>'nombre_accesorio'
          WHERE id_vehiculo=target_vehicle AND id_accesorio=p_item RETURNING * INTO accessory;
        ELSE
          DELETE FROM public.vehiculo_accesorio WHERE id_vehiculo=target_vehicle AND id_accesorio=p_item RETURNING * INTO accessory;
        END IF;
        IF NOT FOUND THEN RAISE EXCEPTION USING ERRCODE = 'AR404'; END IF;
        entity := 'accesorio'; entity_id := accessory.id_accesorio; output := to_jsonb(accessory);
        IF p_action <> 'remove_accessory' THEN
          next_values := jsonb_build_object('nombre_accesorio',accessory.nombre_accesorio);
        END IF;
      WHEN 'add_insurance','edit_insurance' THEN
        policy := jsonb_populate_record(NULL::public.seguro, p_values);
        IF policy.deducible < 0 OR policy.deducible::text IN ('NaN','Infinity','-Infinity')
          OR coalesce(length(btrim(policy.tipo_seguro)),0) NOT BETWEEN 1 AND 150
          OR coalesce(length(btrim(policy.aseguradora)),0) NOT BETWEEN 1 AND 150
          OR policy.fecha_vencimiento IS NULL OR NOT isfinite(policy.fecha_vencimiento)
        THEN RAISE EXCEPTION USING ERRCODE = 'AR422'; END IF;
        IF p_action='add_insurance' THEN
          INSERT INTO public.seguro(id_vehiculo,tipo_seguro,aseguradora,deducible,fecha_vencimiento)
          VALUES(target_vehicle,policy.tipo_seguro,policy.aseguradora,policy.deducible,policy.fecha_vencimiento)
          RETURNING * INTO policy;
        ELSE
          SELECT jsonb_build_object('fecha_vencimiento',s.fecha_vencimiento,'deducible',s.deducible) INTO prior FROM public.seguro s
          WHERE s.id_vehiculo=target_vehicle AND s.id_seguro=p_item;
          UPDATE public.seguro SET tipo_seguro=policy.tipo_seguro,aseguradora=policy.aseguradora,
            deducible=policy.deducible,fecha_vencimiento=policy.fecha_vencimiento
          WHERE id_vehiculo=target_vehicle AND id_seguro=p_item RETURNING * INTO policy;
        END IF;
        IF NOT FOUND THEN RAISE EXCEPTION USING ERRCODE = 'AR404'; END IF;
        entity := 'seguro'; entity_id := policy.id_seguro; output := to_jsonb(policy);
        next_values := jsonb_build_object('fecha_vencimiento',policy.fecha_vencimiento,'deducible',policy.deducible);
      WHEN 'add_document' THEN
        IF coalesce(p_values->>'tipo','') NOT IN ('impuesto','revision_tecnica')
          OR NOT coalesce(isfinite((p_values->>'fecha_vencimiento')::date),false)
        THEN RAISE EXCEPTION USING ERRCODE = 'AR422'; END IF;
        INSERT INTO public.autoruta_documento_vehicular(id_vehiculo,tipo,fecha_vencimiento)
        VALUES(target_vehicle,p_values->>'tipo',(p_values->>'fecha_vencimiento')::date) RETURNING * INTO document;
        entity := 'documento'; entity_id := document.id_documento; output := to_jsonb(document);
        next_values := jsonb_build_object('fecha_vencimiento',document.fecha_vencimiento,'tipo_documento_vehicular',document.tipo);
      WHEN 'set_tracker' THEN
        IF jsonb_typeof(p_values->'codigo') IS DISTINCT FROM 'string'
          OR coalesce(length(btrim(p_values->>'codigo')),0) NOT BETWEEN 1 AND 150
          OR jsonb_typeof(p_values->'activo') IS DISTINCT FROM 'boolean'
        THEN RAISE EXCEPTION USING ERRCODE = 'AR422'; END IF;
        SELECT jsonb_build_object('activo', r.activo) INTO prior
          FROM public.autoruta_rastreador_vehiculo r WHERE r.id_vehiculo = target_vehicle;
        INSERT INTO public.autoruta_rastreador_vehiculo(id_vehiculo,codigo,activo)
        VALUES(target_vehicle,p_values->>'codigo',(p_values->>'activo')::boolean)
        ON CONFLICT(id_vehiculo) DO UPDATE SET codigo=excluded.codigo,activo=excluded.activo RETURNING * INTO tracker;
        entity := 'rastreador'; output := to_jsonb(tracker);
        next_values := jsonb_build_object('activo', tracker.activo);
      ELSE RAISE EXCEPTION USING ERRCODE = 'AR422';
    END CASE;
  END IF;
  PERFORM public.autoruta_append_audit(jsonb_build_object(
    'module','fleet','action',p_action,'result','success','actor_kind','empleado','actor_id',p_actor,
    'entity_kind',entity,'entity_id',entity_id,'before',prior,'after',next_values
  ));
  RETURN output;
EXCEPTION WHEN data_exception OR not_null_violation OR check_violation THEN
  RAISE EXCEPTION USING ERRCODE = 'AR422';
END;
$$;

REVOKE ALL ON FUNCTION public.autoruta_fleet_write(text,integer,integer,integer,jsonb) FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.autoruta_fleet_write(text,integer,integer,integer,jsonb) TO service_role;

COMMIT;
