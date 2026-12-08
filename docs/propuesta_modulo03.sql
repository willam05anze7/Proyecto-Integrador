-- PROPUESTA, no aplicar sin verificación en una instancia aislada.
-- Depende de las propuestas de los módulos 01 y 02 para autorización y bitácora.
BEGIN;

CREATE UNIQUE INDEX autoruta_modelo_normalizado
  ON public.modelo (lower(btrim(marca)), lower(btrim(nombre_modelo)));
CREATE UNIQUE INDEX autoruta_placa_normalizada ON public.vehiculo (upper(btrim(placa)));
CREATE UNIQUE INDEX autoruta_traslado_activo ON public.traslado (id_vehiculo) WHERE fecha_llegada IS NULL;

CREATE TABLE public.autoruta_documento_vehicular (
  id_documento integer GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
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
REVOKE ALL ON SEQUENCE public.autoruta_documento_vehicular_id_documento_seq FROM PUBLIC, anon, authenticated, service_role;
GRANT SELECT ON public.autoruta_documento_vehicular, public.autoruta_rastreador_vehiculo TO service_role;

ALTER TABLE public.autoruta_audit_event
  DROP CONSTRAINT autoruta_audit_event_entity_kind_check,
  ADD CONSTRAINT autoruta_audit_event_entity_kind_check
  CHECK (entity_kind IN ('empleado','cliente','sucursal','telefono_sucursal','categoria',
    'vehiculo','modelo','accesorio','seguro','documento','rastreador','traslado'));

CREATE OR REPLACE FUNCTION public.autoruta_audit_allowed_values(p_data jsonb)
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
    'estado_vehiculo', CASE WHEN p_data->>'estado_vehiculo' IN ('disponible','alquilado','en limpieza','en taller','en traslado','en_traslado') THEN p_data->'estado_vehiculo' END,
    'kilometraje_actual', CASE WHEN jsonb_typeof(p_data->'kilometraje_actual') = 'number' THEN p_data->'kilometraje_actual' END,
    'fecha_vencimiento', CASE WHEN jsonb_typeof(p_data->'fecha_vencimiento') = 'string' THEN p_data->'fecha_vencimiento' END,
    'horarios', CASE WHEN jsonb_typeof(p_data->'horarios') = 'array' THEN (
      SELECT coalesce(jsonb_agg(jsonb_build_object(
        'dia_semana', item->'dia_semana', 'hora_apertura', item->'hora_apertura',
        'hora_cierre', item->'hora_cierre', 'cerrado', item->'cerrado'
      ) ORDER BY position), '[]'::jsonb)
      FROM jsonb_array_elements(p_data->'horarios') WITH ORDINALITY AS records(item, position)
    ) END
  )), '{}'::jsonb);
$$;

-- Los estados operativos viven en vehiculo. Esta comprobación es independiente.
CREATE FUNCTION public.autoruta_control_traslado(p_vehicle integer)
RETURNS boolean LANGUAGE sql SET search_path = '' AS $$
  SELECT
    EXISTS (SELECT 1 FROM public.autoruta_rastreador_vehiculo g WHERE g.id_vehiculo = p_vehicle AND g.activo)
    AND coalesce((
      SELECT d.fecha_vencimiento >= (clock_timestamp() AT TIME ZONE 'America/La_Paz')::date
      FROM public.autoruta_documento_vehicular d WHERE d.id_vehiculo = p_vehicle AND d.tipo = 'revision_tecnica'
      ORDER BY d.id_documento DESC LIMIT 1
    ), false)
    AND EXISTS (
      SELECT 1 FROM public.seguro s WHERE s.id_vehiculo = p_vehicle
        AND lower(btrim(s.tipo_seguro)) IN ('obligatorio', 'seguro obligatorio')
        AND s.fecha_vencimiento >= (clock_timestamp() AT TIME ZONE 'America/La_Paz')::date
    )
    AND NOT EXISTS (
      SELECT 1 FROM public.reserva r WHERE r.id_vehiculo = p_vehicle
        AND lower(btrim(r.estado)) NOT IN ('cancelada','finalizada','no presentada')
    )
    AND NOT EXISTS (
      SELECT 1 FROM public.alquiler a JOIN public.reserva r ON r.id_reserva = a.id_reserva
      WHERE r.id_vehiculo = p_vehicle
        AND NOT EXISTS (SELECT 1 FROM public.devolucion d WHERE d.id_alquiler = a.id_alquiler)
    )
    -- No hay estado de mantenimiento concluido en el esquema de referencia.
    AND NOT EXISTS (
      SELECT 1 FROM public.mantenimiento m WHERE m.id_vehiculo = p_vehicle
        AND lower(btrim(m.tipo_mantenimiento)) = 'urgente'
    );
$$;

CREATE FUNCTION public.autoruta_fleet_write(
  p_action text, p_actor integer, p_vehicle integer, p_item integer, p_values jsonb
) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  v public.vehiculo;
  input_vehicle public.vehiculo;
  model public.modelo;
  accessory public.vehiculo_accesorio;
  policy public.seguro;
  document public.autoruta_documento_vehicular;
  tracker public.autoruta_rastreador_vehiculo;
  transfer public.traslado;
  target_vehicle integer := p_vehicle;
  entity text := 'vehiculo';
  entity_id integer;
  prior jsonb;
  next_values jsonb;
  output jsonb;
  arrived timestamp;
BEGIN
  IF NOT public.autoruta_is_enabled_admin(p_actor) THEN RAISE EXCEPTION USING ERRCODE = 'AR403'; END IF;

  IF p_action IN ('add_model','edit_model') THEN
    IF nullif(btrim(p_values->>'marca'),'') IS NULL OR nullif(btrim(p_values->>'nombre_modelo'),'') IS NULL THEN
      RAISE EXCEPTION USING ERRCODE = 'AR422';
    END IF;
    IF p_action = 'add_model' THEN
      INSERT INTO public.modelo(marca,nombre_modelo)
      VALUES (btrim(p_values->>'marca'),btrim(p_values->>'nombre_modelo')) RETURNING * INTO model;
    ELSE
      UPDATE public.modelo SET marca = btrim(p_values->>'marca'), nombre_modelo = btrim(p_values->>'nombre_modelo')
      WHERE id_modelo = p_item RETURNING * INTO model;
      IF NOT FOUND THEN RAISE EXCEPTION USING ERRCODE = 'AR404'; END IF;
    END IF;
    entity := 'modelo'; entity_id := model.id_modelo;
    output := jsonb_build_object('id_modelo',model.id_modelo,'marca',model.marca,'nombre_modelo',model.nombre_modelo);
  ELSIF p_action = 'create_vehicle' THEN
    input_vehicle := jsonb_populate_record(NULL::public.vehiculo, p_values);
    INSERT INTO public.vehiculo(placa,anio,color,id_sucursal,id_categoria,id_modelo,
      kilometraje_actual,monto_garantia,tarifa_dia,tarifa_semana,tarifa_mes,sector_estacionamiento,tipo_combustible,transmision)
    VALUES (upper(btrim(input_vehicle.placa)),input_vehicle.anio,input_vehicle.color,input_vehicle.id_sucursal,
      input_vehicle.id_categoria,input_vehicle.id_modelo,coalesce(input_vehicle.kilometraje_actual,0),
      coalesce(input_vehicle.monto_garantia,0),coalesce(input_vehicle.tarifa_dia,0),coalesce(input_vehicle.tarifa_semana,0),
      coalesce(input_vehicle.tarifa_mes,0),input_vehicle.sector_estacionamiento,coalesce(input_vehicle.tipo_combustible,'gasolina'),
      coalesce(input_vehicle.transmision,'manual')) RETURNING * INTO v;
    entity_id := v.id_vehiculo; output := to_jsonb(v.id_vehiculo);
    next_values := jsonb_build_object('id_sucursal',v.id_sucursal,'estado_vehiculo',v.estado,'kilometraje_actual',v.kilometraje_actual);
  ELSE
    IF p_action = 'complete_transfer' THEN
      SELECT id_vehiculo INTO target_vehicle FROM public.traslado WHERE id_traslado = p_item;
    END IF;
    SELECT * INTO v FROM public.vehiculo WHERE id_vehiculo = target_vehicle FOR UPDATE;
    IF NOT FOUND THEN RAISE EXCEPTION USING ERRCODE = 'AR404'; END IF;
    entity_id := v.id_vehiculo;
    CASE p_action
      WHEN 'edit_vehicle' THEN
        IF p_values ?| ARRAY['estado','id_sucursal','placa','imagen_url'] THEN RAISE EXCEPTION USING ERRCODE = 'AR422'; END IF;
        input_vehicle := jsonb_populate_record(v, p_values);
        prior := jsonb_build_object('kilometraje_actual',v.kilometraje_actual);
        UPDATE public.vehiculo SET anio=input_vehicle.anio,color=input_vehicle.color,
          id_categoria=input_vehicle.id_categoria,id_modelo=input_vehicle.id_modelo,
          kilometraje_actual=input_vehicle.kilometraje_actual,monto_garantia=input_vehicle.monto_garantia,
          tarifa_dia=input_vehicle.tarifa_dia,tarifa_semana=input_vehicle.tarifa_semana,tarifa_mes=input_vehicle.tarifa_mes,
          sector_estacionamiento=input_vehicle.sector_estacionamiento,tipo_combustible=input_vehicle.tipo_combustible,
          transmision=input_vehicle.transmision WHERE id_vehiculo=target_vehicle;
        next_values := jsonb_build_object('kilometraje_actual',input_vehicle.kilometraje_actual);
        output := to_jsonb(target_vehicle);
      WHEN 'image' THEN
        UPDATE public.vehiculo SET imagen_url=p_values->>'imagen_url' WHERE id_vehiculo=target_vehicle;
        output := to_jsonb(target_vehicle);
      WHEN 'add_accessory','edit_accessory','remove_accessory' THEN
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
      WHEN 'add_insurance','edit_insurance' THEN
        policy := jsonb_populate_record(NULL::public.seguro, p_values);
        IF policy.deducible < 0 THEN RAISE EXCEPTION USING ERRCODE = 'AR422'; END IF;
        IF p_action='add_insurance' THEN
          INSERT INTO public.seguro(id_vehiculo,tipo_seguro,aseguradora,deducible,fecha_vencimiento)
          VALUES(target_vehicle,policy.tipo_seguro,policy.aseguradora,policy.deducible,policy.fecha_vencimiento)
          RETURNING * INTO policy;
        ELSE
          SELECT jsonb_build_object('fecha_vencimiento',s.fecha_vencimiento) INTO prior FROM public.seguro s
          WHERE s.id_vehiculo=target_vehicle AND s.id_seguro=p_item;
          UPDATE public.seguro SET tipo_seguro=policy.tipo_seguro,aseguradora=policy.aseguradora,
            deducible=policy.deducible,fecha_vencimiento=policy.fecha_vencimiento
          WHERE id_vehiculo=target_vehicle AND id_seguro=p_item RETURNING * INTO policy;
        END IF;
        IF NOT FOUND THEN RAISE EXCEPTION USING ERRCODE = 'AR404'; END IF;
        entity := 'seguro'; entity_id := policy.id_seguro; output := to_jsonb(policy);
        next_values := jsonb_build_object('fecha_vencimiento',policy.fecha_vencimiento);
      WHEN 'add_document' THEN
        INSERT INTO public.autoruta_documento_vehicular(id_vehiculo,tipo,fecha_vencimiento)
        VALUES(target_vehicle,p_values->>'tipo',(p_values->>'fecha_vencimiento')::date) RETURNING * INTO document;
        entity := 'documento'; entity_id := document.id_documento; output := to_jsonb(document);
        next_values := jsonb_build_object('fecha_vencimiento',document.fecha_vencimiento);
      WHEN 'set_tracker' THEN
        INSERT INTO public.autoruta_rastreador_vehiculo(id_vehiculo,codigo,activo)
        VALUES(target_vehicle,p_values->>'codigo',(p_values->>'activo')::boolean)
        ON CONFLICT(id_vehiculo) DO UPDATE SET codigo=excluded.codigo,activo=excluded.activo RETURNING * INTO tracker;
        entity := 'rastreador'; output := to_jsonb(tracker);
      WHEN 'start_transfer' THEN
        transfer := jsonb_populate_record(NULL::public.traslado,p_values);
        IF transfer.id_sucursal_origen = transfer.id_sucursal_destino OR transfer.fecha_salida > clock_timestamp() AT TIME ZONE 'America/La_Paz' THEN
          RAISE EXCEPTION USING ERRCODE = 'AR422';
        END IF;
        IF transfer.id_sucursal_origen IS DISTINCT FROM v.id_sucursal OR v.estado <> 'disponible'
          OR NOT public.autoruta_control_traslado(v.id_vehiculo)
          OR EXISTS (SELECT 1 FROM public.traslado t WHERE t.id_vehiculo=v.id_vehiculo AND t.fecha_llegada IS NULL) THEN
          RAISE EXCEPTION USING ERRCODE = 'AR409';
        END IF;
        INSERT INTO public.traslado(id_vehiculo,id_sucursal_origen,id_sucursal_destino,id_usuario,fecha_salida,estado)
        VALUES(v.id_vehiculo,transfer.id_sucursal_origen,transfer.id_sucursal_destino,p_actor,transfer.fecha_salida,'en_traslado')
        RETURNING * INTO transfer;
        UPDATE public.vehiculo SET estado='en traslado' WHERE id_vehiculo=v.id_vehiculo;
        entity := 'traslado'; entity_id := transfer.id_traslado; output := to_jsonb(transfer);
        prior := jsonb_build_object('id_sucursal',v.id_sucursal,'estado_vehiculo',v.estado);
        next_values := jsonb_build_object('id_sucursal',v.id_sucursal,'estado_vehiculo','en traslado');
      WHEN 'complete_transfer' THEN
        SELECT * INTO transfer FROM public.traslado WHERE id_traslado=p_item FOR UPDATE;
        arrived := (p_values->>'fecha_llegada')::timestamp;
        IF arrived IS NULL OR arrived < transfer.fecha_salida OR arrived > clock_timestamp() AT TIME ZONE 'America/La_Paz' THEN
          RAISE EXCEPTION USING ERRCODE = 'AR422';
        END IF;
        IF transfer.estado <> 'en_traslado' OR transfer.fecha_llegada IS NOT NULL
          OR v.estado NOT IN ('en traslado','en_traslado') OR v.id_sucursal <> transfer.id_sucursal_origen THEN
          RAISE EXCEPTION USING ERRCODE = 'AR409';
        END IF;
        UPDATE public.traslado SET estado='completado',fecha_llegada=arrived WHERE id_traslado=p_item RETURNING * INTO transfer;
        UPDATE public.vehiculo SET id_sucursal=transfer.id_sucursal_destino,estado='disponible' WHERE id_vehiculo=v.id_vehiculo;
        entity := 'traslado'; entity_id := transfer.id_traslado; output := to_jsonb(transfer);
        prior := jsonb_build_object('id_sucursal',v.id_sucursal,'estado_vehiculo',v.estado);
        next_values := jsonb_build_object('id_sucursal',transfer.id_sucursal_destino,'estado_vehiculo','disponible');
      ELSE RAISE EXCEPTION USING ERRCODE = 'AR422';
    END CASE;
  END IF;
  PERFORM public.autoruta_append_audit(jsonb_build_object(
    'module','fleet','action',p_action,'result','success','actor_kind','empleado','actor_id',p_actor,
    'entity_kind',entity,'entity_id',entity_id,'before',prior,'after',next_values
  ));
  RETURN output;
END;
$$;

REVOKE ALL ON FUNCTION public.autoruta_control_traslado(integer) FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON FUNCTION public.autoruta_fleet_write(text,integer,integer,integer,jsonb) FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.autoruta_fleet_write(text,integer,integer,integer,jsonb) TO service_role;

COMMIT;
