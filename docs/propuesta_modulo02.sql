-- PROPUESTA. Requiere las funciones de autorización y bitácora de los prompts 02 y 03.
-- No aplicar fuera del entorno aprobado. No cambia las cuatro tablas del dominio.
BEGIN;

ALTER TABLE public.autoruta_audit_event
  DROP CONSTRAINT autoruta_audit_event_entity_kind_check,
  ADD CONSTRAINT autoruta_audit_event_entity_kind_check
    CHECK (entity_kind IN ('empleado', 'cliente', 'sucursal', 'telefono_sucursal', 'categoria'));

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
    'horarios', CASE WHEN jsonb_typeof(p_data->'horarios') = 'array' THEN (
      SELECT coalesce(jsonb_agg(jsonb_build_object(
        'dia_semana', item->'dia_semana', 'hora_apertura', item->'hora_apertura',
        'hora_cierre', item->'hora_cierre', 'cerrado', item->'cerrado'
      ) ORDER BY position), '[]'::jsonb)
      FROM jsonb_array_elements(p_data->'horarios') WITH ORDINALITY AS records(item, position)
    ) END
  )), '{}'::jsonb);
$$;

CREATE FUNCTION public.autoruta_branch_snapshot(p_branch integer)
RETURNS jsonb LANGUAGE sql STABLE SET search_path = '' AS $$
  SELECT jsonb_build_object(
    'id_sucursal', b.id_sucursal, 'nombre', b.nombre, 'direccion', b.direccion,
    'horario_atencion', b.horario_atencion,
    'telefonos', coalesce((
      SELECT jsonb_agg(jsonb_build_object('id_telefono', p.id_telefono, 'id_sucursal', p.id_sucursal, 'telefono', p.telefono)
        ORDER BY p.id_telefono)
      FROM public.sucursal_telefono p WHERE p.id_sucursal = b.id_sucursal
    ), '[]'::jsonb),
    'horarios', coalesce((
      SELECT jsonb_agg(jsonb_build_object('id_horario', h.id_horario, 'id_sucursal', h.id_sucursal,
        'dia_semana', h.dia_semana, 'hora_apertura', h.hora_apertura,
        'hora_cierre', h.hora_cierre, 'cerrado', h.cerrado)
        ORDER BY h.dia_semana, h.hora_apertura, h.id_horario)
      FROM public.sucursal_horario h WHERE h.id_sucursal = b.id_sucursal
    ), '[]'::jsonb)
  ) FROM public.sucursal b WHERE b.id_sucursal = p_branch;
$$;

CREATE FUNCTION public.autoruta_validate_branch_schedules(p_items jsonb)
RETURNS void LANGUAGE plpgsql SET search_path = '' AS $$
DECLARE has_overlap boolean;
BEGIN
  IF jsonb_typeof(p_items) IS DISTINCT FROM 'array' THEN
    RAISE EXCEPTION USING ERRCODE = 'AR422';
  END IF;
  IF EXISTS (
    SELECT 1 FROM jsonb_to_recordset(p_items)
      AS h(dia_semana smallint, hora_apertura time, hora_cierre time, cerrado boolean)
    WHERE h.dia_semana IS NULL OR h.dia_semana NOT BETWEEN 1 AND 7 OR h.cerrado IS NULL
      OR (h.cerrado AND (h.hora_apertura IS NOT NULL OR h.hora_cierre IS NOT NULL))
      OR (NOT h.cerrado AND (h.hora_apertura IS NULL OR h.hora_cierre IS NULL
          OR h.hora_apertura = h.hora_cierre OR h.hora_apertura = time '24:00:00'))
  ) THEN
    RAISE EXCEPTION USING ERRCODE = 'AR422';
  END IF;

  WITH slots AS (
    SELECT ordinal, (item->>'dia_semana')::int AS day,
      coalesce(extract(epoch FROM (item->>'hora_apertura')::time), 0) AS opens,
      coalesce(extract(epoch FROM (item->>'hora_cierre')::time), 86400) AS closes
    FROM jsonb_array_elements(p_items) WITH ORDINALITY AS h(item, ordinal)
  ), bounds AS (
    SELECT ordinal, (day - 1) * 86400 + opens AS first,
      (day - 1) * 86400 + closes + CASE WHEN closes < opens THEN 86400 ELSE 0 END AS last
    FROM slots
  ), spans AS (
    SELECT ordinal, numrange(first, least(last, 604800), '[)') AS span FROM bounds
    UNION ALL
    SELECT ordinal, numrange(0, last - 604800, '[)') FROM bounds WHERE last > 604800
  )
  SELECT EXISTS (SELECT 1 FROM spans a JOIN spans b ON a.ordinal < b.ordinal AND a.span && b.span)
    INTO has_overlap;
  IF has_overlap THEN
    RAISE EXCEPTION USING ERRCODE = 'AR422';
  END IF;
END;
$$;

CREATE FUNCTION public.autoruta_write_branch(
  p_action text, p_actor integer, p_branch integer, p_item integer, p_values jsonb
) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  branch public.sucursal;
  phone public.sucursal_telefono;
  new_name text := nullif(btrim(p_values->>'nombre'), '');
  new_address text := nullif(btrim(p_values->>'direccion'), '');
  new_phone text := btrim(p_values->>'telefono');
  before_values jsonb;
  after_values jsonb;
  result jsonb;
  entity text := 'sucursal';
  entity_id integer;
  current_revision jsonb;
BEGIN
  IF NOT public.autoruta_is_enabled_admin(p_actor) THEN
    RAISE EXCEPTION USING ERRCODE = 'AR403';
  END IF;

  IF p_action = 'create' THEN
    IF new_name IS NULL OR new_address IS NULL THEN RAISE EXCEPTION USING ERRCODE = 'AR422'; END IF;
    INSERT INTO public.sucursal (nombre, direccion) VALUES (new_name, new_address) RETURNING * INTO branch;
    after_values := jsonb_build_object('nombre_sucursal', branch.nombre, 'direccion_sucursal', branch.direccion);
    result := public.autoruta_branch_snapshot(branch.id_sucursal);
    entity_id := branch.id_sucursal;
  ELSE
    -- Un mismo bloqueo de padre ordena modificaciones, teléfonos y sustituciones de horario.
    SELECT * INTO branch FROM public.sucursal WHERE id_sucursal = p_branch FOR UPDATE;
    IF NOT FOUND THEN RAISE EXCEPTION USING ERRCODE = 'AR404'; END IF;
    entity_id := p_branch;

    CASE p_action
      WHEN 'edit' THEN
        IF (p_values ? 'nombre' AND new_name IS NULL) OR
           (p_values ? 'direccion' AND new_address IS NULL) THEN
          RAISE EXCEPTION USING ERRCODE = 'AR422';
        END IF;
        before_values := jsonb_build_object('nombre_sucursal', branch.nombre, 'direccion_sucursal', branch.direccion);
        UPDATE public.sucursal SET nombre = coalesce(new_name, nombre), direccion = coalesce(new_address, direccion)
          WHERE id_sucursal = p_branch RETURNING * INTO branch;
        after_values := jsonb_build_object('nombre_sucursal', branch.nombre, 'direccion_sucursal', branch.direccion);
        result := public.autoruta_branch_snapshot(p_branch);
      WHEN 'add_phone', 'edit_phone', 'remove_phone' THEN
        entity := 'telefono_sucursal';
        IF p_action <> 'add_phone' THEN
          SELECT * INTO phone FROM public.sucursal_telefono
            WHERE id_sucursal = p_branch AND id_telefono = p_item FOR UPDATE;
          IF NOT FOUND THEN RAISE EXCEPTION USING ERRCODE = 'AR404'; END IF;
          before_values := jsonb_build_object('id_sucursal', p_branch);
        END IF;
        IF p_action = 'remove_phone' THEN
          DELETE FROM public.sucursal_telefono WHERE id_sucursal = p_branch AND id_telefono = p_item;
        ELSE
          IF new_phone IS NULL OR new_phone !~ '^\+?[0-9 .()-]+$'
             OR length(regexp_replace(new_phone, '[^0-9]', '', 'g')) NOT BETWEEN 3 AND 20 THEN
            RAISE EXCEPTION USING ERRCODE = 'AR422';
          END IF;
          IF EXISTS (
            SELECT 1 FROM public.sucursal_telefono t WHERE t.id_sucursal = p_branch
              AND (p_action = 'add_phone' OR t.id_telefono <> p_item)
              AND regexp_replace(t.telefono, '[^0-9]', '', 'g') = regexp_replace(new_phone, '[^0-9]', '', 'g')
          ) THEN
            RAISE EXCEPTION USING ERRCODE = '23505';
          END IF;
          IF p_action = 'add_phone' THEN
            INSERT INTO public.sucursal_telefono (id_sucursal, telefono) VALUES (p_branch, new_phone) RETURNING * INTO phone;
          ELSE
            UPDATE public.sucursal_telefono SET telefono = new_phone
              WHERE id_sucursal = p_branch AND id_telefono = p_item RETURNING * INTO phone;
          END IF;
          after_values := jsonb_build_object('id_sucursal', p_branch);
        END IF;
        entity_id := phone.id_telefono;
        result := jsonb_build_object('id_telefono', phone.id_telefono, 'id_sucursal', p_branch, 'telefono', phone.telefono);
      WHEN 'replace_schedules' THEN
        SELECT coalesce(jsonb_agg(id_horario ORDER BY id_horario), '[]'::jsonb) INTO current_revision
          FROM public.sucursal_horario WHERE id_sucursal = p_branch;
        IF current_revision IS DISTINCT FROM (p_values->'revision') THEN
          RAISE EXCEPTION USING ERRCODE = 'AR409';
        END IF;
        PERFORM public.autoruta_validate_branch_schedules(p_values->'horarios');
        before_values := jsonb_build_object('horarios', public.autoruta_branch_snapshot(p_branch)->'horarios');
        DELETE FROM public.sucursal_horario WHERE id_sucursal = p_branch;
        INSERT INTO public.sucursal_horario (id_sucursal, dia_semana, hora_apertura, hora_cierre, cerrado)
          SELECT p_branch, h.dia_semana, h.hora_apertura, h.hora_cierre, h.cerrado
          FROM jsonb_to_recordset(p_values->'horarios')
            AS h(dia_semana smallint, hora_apertura time, hora_cierre time, cerrado boolean);
        result := public.autoruta_branch_snapshot(p_branch);
        after_values := jsonb_build_object('horarios', result->'horarios');
      ELSE
        RAISE EXCEPTION USING ERRCODE = 'AR422';
    END CASE;
  END IF;
  PERFORM public.autoruta_append_audit(jsonb_build_object(
    'module', 'branches', 'action', p_action, 'result', 'success',
    'actor_kind', 'empleado', 'actor_id', p_actor, 'entity_kind', entity, 'entity_id', entity_id,
    'before', before_values, 'after', after_values
  ));
  RETURN result;
END;
$$;

CREATE FUNCTION public.autoruta_write_category(p_actor integer, p_category integer, p_values jsonb)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  category public.categoria;
  new_name text := nullif(btrim(p_values->>'nombre'), '');
  experience integer := (p_values->>'experiencia_minima_anos')::integer;
  previous_experience integer;
  before_values jsonb;
BEGIN
  IF NOT public.autoruta_is_enabled_admin(p_actor) THEN RAISE EXCEPTION USING ERRCODE = 'AR403'; END IF;
  IF (p_values ? 'nombre' AND new_name IS NULL)
    OR (p_values ? 'experiencia_minima_anos' AND (experience IS NULL OR experience < 0))
    OR (p_category IS NULL AND (experience IS NULL OR new_name IS NULL)) THEN
    RAISE EXCEPTION USING ERRCODE = 'AR422';
  END IF;

  IF p_category IS NULL THEN
    INSERT INTO public.categoria (nombre, experiencia_minima_anos) VALUES (new_name, experience) RETURNING * INTO category;
  ELSE
    SELECT * INTO category FROM public.categoria WHERE id_categoria = p_category FOR UPDATE;
    IF NOT FOUND THEN RAISE EXCEPTION USING ERRCODE = 'AR404'; END IF;
    previous_experience := category.experiencia_minima_anos;
    before_values := jsonb_build_object('nombre_categoria', category.nombre, 'experiencia_minima_anos', previous_experience);
    UPDATE public.categoria SET nombre = coalesce(new_name, nombre),
      experiencia_minima_anos = coalesce(experience, experiencia_minima_anos)
      WHERE id_categoria = p_category RETURNING * INTO category;
  END IF;
  PERFORM public.autoruta_append_audit(jsonb_build_object(
    'module', 'categories',
    'action', CASE WHEN p_category IS NULL THEN 'create'
                   WHEN previous_experience IS DISTINCT FROM category.experiencia_minima_anos THEN 'change_experience'
                   ELSE 'edit' END,
    'result', 'success', 'actor_kind', 'empleado', 'actor_id', p_actor,
    'entity_kind', 'categoria', 'entity_id', category.id_categoria, 'before', before_values,
    'after', jsonb_build_object('nombre_categoria', category.nombre, 'experiencia_minima_anos', category.experiencia_minima_anos)
  ));
  RETURN jsonb_build_object('id_categoria', category.id_categoria, 'nombre', category.nombre,
    'experiencia_minima_anos', category.experiencia_minima_anos);
END;
$$;

REVOKE ALL ON FUNCTION public.autoruta_audit_allowed_values(jsonb) FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON FUNCTION public.autoruta_branch_snapshot(integer) FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON FUNCTION public.autoruta_validate_branch_schedules(jsonb) FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON FUNCTION public.autoruta_write_branch(text, integer, integer, integer, jsonb) FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON FUNCTION public.autoruta_write_category(integer, integer, jsonb) FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.autoruta_write_branch(text, integer, integer, integer, jsonb) TO service_role;
GRANT EXECUTE ON FUNCTION public.autoruta_write_category(integer, integer, jsonb) TO service_role;

COMMIT;
