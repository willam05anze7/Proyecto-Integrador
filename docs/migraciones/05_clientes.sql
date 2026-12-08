-- Módulo 04 · Gestión de Clientes y Licencias
-- Validar primero en PostgreSQL/Supabase aislado antes de aplicar en producción.
BEGIN;

-- Verificar que las dependencias del módulo anterior estén presentes.
DO $$
BEGIN
  IF to_regprocedure('public.autoruta_write_branch(text,integer,integer,integer,jsonb)') IS NULL THEN
    RAISE EXCEPTION 'Falta el paso anterior de AutoRuta (módulo 03)';
  END IF;
END;
$$;

-- -----------------------------------------------------------------------------
-- Índices de búsqueda y rendimiento
-- -----------------------------------------------------------------------------

-- Búsqueda por nombre y apellido sin distinción de mayúsculas.
CREATE INDEX IF NOT EXISTS autoruta_cliente_nombre_idx
  ON public.cliente (lower(btrim(nombre)), lower(btrim(apellido)));

-- Filtro rápido por estado (activo, inactivo, bloqueado).
CREATE INDEX IF NOT EXISTS autoruta_cliente_estado_idx
  ON public.cliente (estado);

-- Búsqueda por número de documento normalizado (ya existe unique en 01, pero sin índice de búsqueda parcial).
CREATE INDEX IF NOT EXISTS autoruta_cliente_documento_idx
  ON public.cliente (upper(btrim(tipo_documento)), upper(btrim(numero_documento)));

-- -----------------------------------------------------------------------------
-- Ampliar lista de entidades auditables para incluir 'cliente'
-- (el CHECK existente en autoruta_audit_event ya lo tiene; esta sección
--  documenta que las acciones del módulo usan entity_kind = 'cliente')
-- -----------------------------------------------------------------------------

-- -----------------------------------------------------------------------------
-- RPC principal de escritura de clientes
-- Solo el service_role puede ejecutarla.
-- Acciones:
--   edit           → editar datos personales (Admin o Vendedor)
--   update_status  → cambiar estado activo/inactivo/bloqueado (solo Admin)
--   update_license → registrar o actualizar licencia (Admin o Vendedor)
-- -----------------------------------------------------------------------------

CREATE OR REPLACE FUNCTION public.autoruta_write_customer(
  p_action   text,
  p_actor    integer,
  p_customer integer,
  p_values   jsonb
) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  c            public.cliente;
  prior        jsonb;
  next_values  jsonb;
  new_estado   text  := btrim(coalesce(p_values->>'estado', ''));
  new_licencia text  := nullif(btrim(coalesce(p_values->>'numero_licencia', '')), '');
  new_venc     date;
  actor_rol    text;
BEGIN
  -- Verificar que el actor exista, esté activo y obtener su rol.
  SELECT lower(btrim(r.nombre)) INTO actor_rol
    FROM public.usuario u
    JOIN public.rol r ON r.id_rol = u.id_rol
    WHERE u.id_usuario = p_actor
      AND lower(btrim(u.estado)) = 'activo';

  IF actor_rol IS NULL THEN
    RAISE EXCEPTION USING ERRCODE = 'AR403';
  END IF;

  -- update_status solo lo puede hacer el Administrador.
  IF p_action = 'update_status' AND actor_rol <> 'administrador' THEN
    RAISE EXCEPTION USING ERRCODE = 'AR403';
  END IF;

  -- edit y update_license lo pueden hacer Administrador y Vendedor.
  IF p_action IN ('edit', 'update_license')
     AND actor_rol NOT IN ('administrador', 'vendedor') THEN
    RAISE EXCEPTION USING ERRCODE = 'AR403';
  END IF;

  IF jsonb_typeof(p_values) IS DISTINCT FROM 'object' THEN
    RAISE EXCEPTION USING ERRCODE = 'AR422';
  END IF;

  -- Bloquear la fila del cliente para escritura concurrente segura.
  SELECT * INTO c FROM public.cliente WHERE id_cliente = p_customer FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION USING ERRCODE = 'AR404'; END IF;

  CASE p_action

    WHEN 'edit' THEN
      IF NOT (p_values ?| ARRAY['nombre','apellido','telefono','tipo_documento',
                                 'numero_documento','fecha_nacimiento','tipo_cliente']) THEN
        RAISE EXCEPTION USING ERRCODE = 'AR422';
      END IF;
      -- Validar campos presentes.
      IF (p_values ? 'nombre'
            AND (jsonb_typeof(p_values->'nombre') IS DISTINCT FROM 'string'
                 OR length(btrim(p_values->>'nombre')) NOT BETWEEN 1 AND 100))
        OR (p_values ? 'apellido'
            AND (jsonb_typeof(p_values->'apellido') IS DISTINCT FROM 'string'
                 OR length(btrim(p_values->>'apellido')) NOT BETWEEN 1 AND 100))
        OR (p_values ? 'telefono'
            AND (jsonb_typeof(p_values->'telefono') IS DISTINCT FROM 'string'
                 OR length(btrim(p_values->>'telefono')) NOT BETWEEN 1 AND 30))
        OR (p_values ? 'tipo_cliente'
            AND p_values->>'tipo_cliente' NOT IN ('local', 'turista'))
        OR (p_values ? 'fecha_nacimiento'
            AND NOT isfinite((p_values->>'fecha_nacimiento')::date))
      THEN
        RAISE EXCEPTION USING ERRCODE = 'AR422';
      END IF;
      -- Edad mínima 21 años al editar fecha_nacimiento.
      IF p_values ? 'fecha_nacimiento' THEN
        IF extract(year FROM age(current_date, (p_values->>'fecha_nacimiento')::date)) < 21 THEN
          RAISE EXCEPTION USING ERRCODE = 'AR422';
        END IF;
      END IF;

      prior := jsonb_build_object(
        'nombre', c.nombre, 'apellido', c.apellido,
        'telefono', c.telefono, 'tipo_cliente', c.tipo_cliente
      );
      UPDATE public.cliente SET
        nombre           = coalesce(nullif(btrim(p_values->>'nombre'), ''), nombre),
        apellido         = coalesce(nullif(btrim(p_values->>'apellido'), ''), apellido),
        telefono         = coalesce(nullif(btrim(p_values->>'telefono'), ''), telefono),
        tipo_documento   = coalesce(nullif(btrim(p_values->>'tipo_documento'), ''), tipo_documento),
        numero_documento = coalesce(nullif(btrim(p_values->>'numero_documento'), ''), numero_documento),
        fecha_nacimiento = coalesce((p_values->>'fecha_nacimiento')::date, fecha_nacimiento),
        tipo_cliente     = coalesce(nullif(btrim(p_values->>'tipo_cliente'), ''), tipo_cliente)
      WHERE id_cliente = p_customer RETURNING * INTO c;
      next_values := jsonb_build_object(
        'nombre', c.nombre, 'apellido', c.apellido,
        'telefono', c.telefono, 'tipo_cliente', c.tipo_cliente
      );

    WHEN 'update_status' THEN
      IF new_estado NOT IN ('activo', 'inactivo', 'bloqueado') THEN
        RAISE EXCEPTION USING ERRCODE = 'AR422';
      END IF;
      prior       := jsonb_build_object('estado', c.estado);
      UPDATE public.cliente SET estado = new_estado WHERE id_cliente = p_customer RETURNING * INTO c;
      next_values := jsonb_build_object('estado', c.estado);

    WHEN 'update_license' THEN
      IF new_licencia IS NULL
         OR jsonb_typeof(p_values->'vencimiento_licencia') IS DISTINCT FROM 'string'
         OR NOT isfinite((p_values->>'vencimiento_licencia')::date) THEN
        RAISE EXCEPTION USING ERRCODE = 'AR422';
      END IF;
      new_venc := (p_values->>'vencimiento_licencia')::date;
      IF new_venc <= current_date THEN
        RAISE EXCEPTION USING ERRCODE = 'AR422';
      END IF;
      prior := jsonb_build_object(
        'numero_licencia', c.numero_licencia,
        'vencimiento_licencia', c.vencimiento_licencia
      );
      UPDATE public.cliente
        SET numero_licencia    = new_licencia,
            vencimiento_licencia = new_venc
        WHERE id_cliente = p_customer RETURNING * INTO c;
      next_values := jsonb_build_object(
        'numero_licencia', c.numero_licencia,
        'vencimiento_licencia', c.vencimiento_licencia
      );

    ELSE
      RAISE EXCEPTION USING ERRCODE = 'AR422';
  END CASE;

  -- Registrar en la bitácora.
  PERFORM public.autoruta_append_audit(jsonb_build_object(
    'module',      'customers',
    'action',      p_action,
    'result',      'success',
    'actor_kind',  'empleado',
    'actor_id',    p_actor,
    'entity_kind', 'cliente',
    'entity_id',   p_customer,
    'before',      prior,
    'after',       next_values
  ));

  RETURN to_jsonb(c);

EXCEPTION WHEN data_exception OR not_null_violation OR check_violation THEN
  RAISE EXCEPTION USING ERRCODE = 'AR422';
END;
$$;

REVOKE ALL ON FUNCTION public.autoruta_write_customer(text, integer, integer, jsonb)
  FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.autoruta_write_customer(text, integer, integer, jsonb)
  TO service_role;

COMMIT;
