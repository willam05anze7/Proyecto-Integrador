-- BORRADOR NO APLICABLE. Especificación para consolidar con 08_entrega_propuesta.sql.
BEGIN;
DO $$
BEGIN
  RAISE EXCEPTION 'Borrador de devolución: faltan contratos, decisiones y pruebas de integración.';
END;
$$;

-- Confirmar en el esquema objetivo las columnas, nulabilidades e índices de 05–07.
-- Revisar devoluciones duplicadas y alquileres ambiguos antes de añadir unicidad.
-- Las referencias históricas quedan opcionales. Las nuevas RPC exigen actor y sucursal.
ALTER TABLE public.devolucion
  ADD CONSTRAINT devolucion_alquiler_unique UNIQUE (id_alquiler),
  ADD COLUMN id_usuario_recepcion integer REFERENCES public.usuario(id_usuario),
  ADD COLUMN id_sucursal_recepcion integer REFERENCES public.sucursal(id_sucursal);

-- Incorporar directamente estas variantes al DDL de Entrega durante la consolidación.
-- Aquí los nombres de partida corresponden únicamente al borrador local de Entrega.
ALTER TABLE public.autoruta_delivery_preparation RENAME TO autoruta_handover_preparation;
ALTER TABLE public.autoruta_handover_preparation
  ADD COLUMN phase text NOT NULL DEFAULT 'delivery' CHECK (phase IN ('delivery', 'return')),
  ADD COLUMN id_alquiler integer REFERENCES public.alquiler(id_alquiler),
  ADD CONSTRAINT handover_preparation_phase CHECK ((phase = 'return') = (id_alquiler IS NOT NULL));
-- document y document_sha256 conservarán el contexto y huella exactos de cada fase.

ALTER TABLE public.autoruta_delivery_inspection RENAME TO autoruta_handover_inspection;
ALTER TABLE public.autoruta_handover_inspection
  DROP CONSTRAINT autoruta_delivery_inspection_id_alquiler_key,
  ADD COLUMN id_devolucion integer UNIQUE REFERENCES public.devolucion(id_devolucion),
  ADD COLUMN cleaning text CHECK (cleaning IN ('no_requiere', 'ordinaria', 'especial')),
  ADD COLUMN damages jsonb CHECK (jsonb_typeof(damages) = 'array');
CREATE UNIQUE INDEX autoruta_handover_delivery_once
  ON public.autoruta_handover_inspection(id_alquiler) WHERE id_devolucion IS NULL;
-- En 08 comprobar fase y correspondencia acta/devolución/alquiler/preparación dentro de la RPC.
-- Odómetro y combustible finales se conservan en devolucion. La recepción proviene del reloj de la RPC.

ALTER TABLE public.autoruta_delivery_evidence RENAME TO autoruta_handover_evidence;
ALTER TABLE public.autoruta_handover_evidence
  ADD COLUMN act_sha256 text CHECK (act_sha256 ~ '^[a-f0-9]{64}$'),
  ADD CONSTRAINT handover_evidence_signature_context CHECK (
    (kind = 'signature' OR act_sha256 IS NULL)
    AND NOT (act_sha256 IS NOT NULL AND contract_sha256 IS NOT NULL)
  );
-- Vincular evidencia provisional a fase, expediente y huella. Una firma de contrato
-- de entrega no acredita un acta de devolución. La misma estructura guarda ambas fases.

ALTER TABLE public.autoruta_delivery_receipt RENAME TO autoruta_handover_receipt;
ALTER TABLE public.autoruta_handover_receipt
  DROP CONSTRAINT autoruta_delivery_receipt_pkey,
  ADD COLUMN operation text NOT NULL DEFAULT 'delivery' CHECK (operation IN ('delivery', 'return', 'cleaning')),
  ADD COLUMN resource_key text,
  ADD PRIMARY KEY (id_usuario, id_sucursal, operation, key);

CREATE TABLE public.autoruta_return_charge (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  id_devolucion integer NOT NULL REFERENCES public.devolucion(id_devolucion),
  concept text NOT NULL CHECK (concept IN ('combustible','llenado','kilometraje','retraso','limpieza','danos','accesorios')),
  status text NOT NULL CHECK (status IN ('calculado','no_aplicable','pendiente')),
  quantity numeric CHECK (quantity >= 0 AND quantity::text NOT IN ('NaN','Infinity')),
  unit text,
  rate numeric CHECK (rate >= 0 AND rate::text NOT IN ('NaN','Infinity')),
  amount numeric CHECK (amount >= 0 AND amount::text NOT IN ('NaN','Infinity')),
  currency text NOT NULL CHECK (currency ~ '^[A-Z]{3}$'),
  policy_reference text,
  policy_version text,
  reason text NOT NULL,
  UNIQUE (id_devolucion, concept),
  CHECK ((status = 'calculado') = (amount IS NOT NULL))
);

CREATE TABLE public.autoruta_cleaning_task (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  id_devolucion integer NOT NULL UNIQUE REFERENCES public.devolucion(id_devolucion),
  id_vehiculo integer NOT NULL REFERENCES public.vehiculo(id_vehiculo),
  id_sucursal integer NOT NULL REFERENCES public.sucursal(id_sucursal),
  created_at timestamptz NOT NULL DEFAULT statement_timestamp(),
  completed_at timestamptz,
  completed_by integer REFERENCES public.usuario(id_usuario),
  CHECK ((completed_at IS NULL) = (completed_by IS NULL))
);
CREATE INDEX autoruta_cleaning_pending_branch ON public.autoruta_cleaning_task(id_sucursal, created_at, id)
  WHERE completed_at IS NULL;
CREATE INDEX autoruta_cleaning_pending_vehicle ON public.autoruta_cleaning_task(id_vehiculo)
  WHERE completed_at IS NULL;
ALTER TABLE public.autoruta_return_charge ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.autoruta_cleaning_task ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.autoruta_return_charge, public.autoruta_cleaning_task
  FROM PUBLIC, anon, authenticated, service_role;
-- Las tablas comunes conservan RLS y revocaciones del borrador de Entrega.

-- Contratos de RPC pendientes de 08 (ver RentalRepository):
-- autoruta_read_rentals, autoruta_read_rental, autoruta_late_rentals, autoruta_prepare_return,
-- autoruta_return_preparation, autoruta_return_receipt, autoruta_confirm_return,
-- autoruta_cleaning_tasks, autoruta_cleaning_task, autoruta_cleaning_receipt,
-- autoruta_complete_cleaning. Comprobar actor, rol, sucursal y expediente.
-- Para lecturas resolver sucursal pactada en 07, no a partir de vehiculo.id_sucursal.
-- Estado activo: comprobar alquiler sin devolución única y reserva en curso.
-- Cualquier discrepancia lleva a proyección inconsistente y bloquea confirmación.
-- No reclasificar alquileres históricos ni asumir seguros o mantenimientos.
--
-- Confirmar devolución, en una sola transacción:
-- 1. Validar actor activo rol 5 y alcance. Buscar comprobante de actor + sucursal
--    + operación + clave, cotejando recurso e intención. Conflicto AD410.
-- 2. Bloquear vehículo, reserva, alquiler y dependencias en ese orden. Reclamar
--    clave idempotente y releer comprobante antes de rechazar un alquiler cerrado.
-- 3. Releer revisión, estado, asignación, acta, evidencias, firma, odómetro,
--    contrato y política. Comparar huella, verificar alcance y validar sello.
-- 4. Fijar fecha de recepción de servidor y recalcular el resultado económico a
--    esa fecha bajo política verificada. Validar autorización de cierre operativo
--    con determinación pendiente. El cálculo preliminar de Python no es deuda.
-- 5. Insertar devolución y acta, vincular evidencias provisionales, insertar
--    cargos y, si corresponde, tarea de limpieza. Con ∃ cargos pendientes,
--    cargos_adicionales permanece NULL hasta determinación. No actualizar pago
--    ni garantia_devuelta, no descontar garantías ni facturar.
-- 6. Consumir transición en curso -> finalizada por el contrato de 07. Cerrar
--    operativamente por la devolución única, actualizar el odómetro y aplicar
--    únicamente el estado autorizado. Los casos combinados mantienen exclusión
--    hasta que se acuerde la prioridad entre taller y limpieza.
-- 7. Escribir comprobante y autoruta_append_audit de devolución, acta, cargo,
--    tarea, vehículo y alerta cuando corresponda. La migración 08 amplía el
--    vocabulario, IDs y filtros de auditoría sin editar migraciones instaladas.
--
-- Completar limpieza: rol 4, mantener el mismo bloqueo del vehículo y validar
-- la tarea pendiente en sucursal. Resolver idempotencia, registrar fecha/actor,
-- y volver a comprobar otras tareas, taller, daños y aptitud. Si hay bloqueo o
-- dato incierto, cerrar tarea y conservar el estado del vehículo. El indicador
-- de Python es un límite (false nunca libera), no una prueba. Solo pasar de
-- 'en limpieza' a 'disponible' al verificar todas las condiciones.
--
-- RLS habilitado. RPC con SECURITY DEFINER, search_path vacío, validación
-- explícita, sin permiso para anon ni authenticated. Otorgar al servidor
-- solamente después de verificar los adaptadores, las RPC y auditoría.
ROLLBACK;
