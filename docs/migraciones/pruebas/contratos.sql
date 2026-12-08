\set ON_ERROR_STOP on
-- Instancia aislada con un administrador confirmado y un vehículo sintéticos.
-- psql -v actor_id=... -v vehicle_id=... -f docs/migraciones/pruebas/contratos.sql
BEGIN;
SELECT set_config('autoruta.test_actor', :'actor_id', true),
       set_config('autoruta.test_vehicle', :'vehicle_id', true);

DO $$
DECLARE
  actor integer := current_setting('autoruta.test_actor')::integer;
  vehicle integer := current_setting('autoruta.test_vehicle')::integer;
  test_code text := 'synthetic-' || gen_random_uuid()::text;
  session_id text := repeat('a', 64);
  identity_id uuid;
  previous_events uuid[];
BEGIN
  IF NOT public.autoruta_is_enabled_admin(actor) THEN RAISE EXCEPTION 'Fixture: administrador no operativo'; END IF;
  IF NOT EXISTS (SELECT 1 FROM public.vehiculo v WHERE v.id_vehiculo = vehicle) THEN RAISE EXCEPTION 'Fixture: vehículo ausente'; END IF;
  SELECT u.auth_user_id INTO identity_id FROM public.usuario u WHERE u.id_usuario = actor;

  IF has_function_privilege('anon','public.autoruta_fleet_write(text,integer,integer,integer,jsonb)','EXECUTE')
    OR has_function_privilege('authenticated','public.autoruta_prepare_account(uuid,text,text,jsonb,integer)','EXECUTE')
  THEN RAISE EXCEPTION 'Privilegios de escritura inesperados'; END IF;

  BEGIN
    PERFORM public.autoruta_validate_branch_schedules(
      '[{"dia_semana":1,"hora_apertura":"08:00","hora_cierre":"12:00","cerrado":false},
        {"dia_semana":1,"hora_apertura":"14:00","hora_cierre":"18:00","cerrado":false}]');
    RAISE EXCEPTION 'Horario partido aceptado';
  EXCEPTION WHEN SQLSTATE 'AR422' THEN NULL;
  END;

  BEGIN
    PERFORM public.autoruta_fleet_write('edit_vehicle',actor,vehicle,NULL,'{"tarifa_dia":-1}');
    RAISE EXCEPTION 'Tarifa negativa aceptada';
  EXCEPTION WHEN SQLSTATE 'AR422' THEN NULL;
  END;
  BEGIN
    PERFORM public.autoruta_fleet_write('start_transfer',actor,vehicle,NULL,'{}');
    RAISE EXCEPTION 'Traslado habilitado antes de confirmar dependencias';
  EXCEPTION WHEN SQLSTATE 'AR410' THEN NULL;
  END;

  SELECT coalesce(array_agg(id), ARRAY[]::uuid[]) INTO previous_events FROM public.autoruta_audit_event;
  PERFORM public.autoruta_fleet_write('set_tracker',actor,vehicle,NULL,jsonb_build_object('codigo',test_code,'activo',true));
  IF NOT EXISTS (
    SELECT 1 FROM public.autoruta_audit_event e
      WHERE NOT (e.id = ANY(previous_events)) AND e.actor_id=actor AND e.entity_kind='rastreador' AND e.entity_id=vehicle::text
        AND e.action='set_tracker' AND e."after"->'activo'='true'::jsonb
        AND position(test_code IN to_jsonb(e)::text)=0
  ) THEN RAISE EXCEPTION 'Evento de rastreador incorrecto'; END IF;

  PERFORM public.autoruta_session_create(session_id,identity_id,'synthetic',1,600,300);
  IF NOT public.autoruta_session_claim(session_id,300,0) THEN RAISE EXCEPTION 'Primera reclamación rechazada'; END IF;
  IF public.autoruta_session_claim(session_id,300,0) THEN RAISE EXCEPTION 'Reclamación duplicada'; END IF;
  UPDATE public.autoruta_web_session SET refresh_deadline=statement_timestamp()-interval '1 second' WHERE digest=session_id;
  IF public.autoruta_session_read(session_id,300) IS NOT NULL
    OR public.autoruta_session_claim(session_id,300,0)
    OR public.autoruta_session_complete(session_id,300,0,'synthetic-rotated',999999)
  THEN RAISE EXCEPTION 'Se reutilizó una reclamación vencida'; END IF;

  IF (
    SELECT count(*) FROM public.usuario u WHERE public.autoruta_is_recoverable_admin(u.id_usuario)
  ) <> 1 THEN RAISE EXCEPTION 'Fixture: se requiere un único administrador recuperable'; END IF;
  BEGIN
    PERFORM public.autoruta_update_employee(actor,actor,'{"estado":"inactivo"}');
    RAISE EXCEPTION 'Se desactivó el último administrador';
  EXCEPTION WHEN SQLSTATE 'AR412' THEN NULL;
  END;
END;
$$;
ROLLBACK;
