-- BORRADOR NO APLICABLE. Solo entrega. La migración 08 final incluirá devolución.
-- Dependencias: 05 Clientes, 06 Tarifas y 07 Reservas, adaptadores de Pagos,
-- aptitud de Flota/Mantenimiento, firma versionada y Storage privado.
BEGIN;
DO $$
BEGIN
  RAISE EXCEPTION 'Borrador de entrega. Faltan contratos y verificaciones de integración.';
END;
$$;

-- Comprobar en remoto columnas, tipos, grants, índices, duplicados y estado legado
-- con la consulta agrupada de la auditoría. Coordinar en 07 la revisión y el bloqueo
-- del vehículo. Toda duplicidad histórica requiere revisión antes del UNIQUE.
ALTER TABLE public.alquiler ADD CONSTRAINT alquiler_reserva_entrega_unique UNIQUE (id_reserva);
ALTER TABLE public.contrato ADD CONSTRAINT contrato_alquiler_entrega_unique UNIQUE (id_alquiler);
ALTER TABLE public.contrato
  ADD COLUMN entrega_version_documento text,
  ADD COLUMN entrega_documento_sha256 text CHECK (entrega_documento_sha256 ~ '^[a-f0-9]{64}$');

CREATE TABLE public.autoruta_delivery_preparation (
  id uuid PRIMARY KEY,
  id_reserva integer NOT NULL REFERENCES public.reserva(id_reserva),
  id_usuario integer NOT NULL REFERENCES public.usuario(id_usuario),
  id_sucursal integer NOT NULL REFERENCES public.sucursal(id_sucursal),
  document jsonb NOT NULL CHECK (jsonb_typeof(document) = 'object'),
  document_sha256 text NOT NULL CHECK (document_sha256 ~ '^[a-f0-9]{64}$'),
  created_at timestamptz NOT NULL DEFAULT statement_timestamp()
);

CREATE TABLE public.autoruta_delivery_inspection (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  id_alquiler integer NOT NULL UNIQUE REFERENCES public.alquiler(id_alquiler),
  preparation_id uuid NOT NULL UNIQUE REFERENCES public.autoruta_delivery_preparation(id),
  recorded_at timestamptz NOT NULL DEFAULT statement_timestamp(),
  physical_condition text NOT NULL CHECK (length(btrim(physical_condition)) BETWEEN 1 AND 2000),
  observations text CHECK (length(observations) <= 2000),
  accessories jsonb NOT NULL CHECK (jsonb_typeof(accessories) = 'array')
);

CREATE TABLE public.autoruta_delivery_evidence (
  id uuid PRIMARY KEY,
  preparation_id uuid NOT NULL REFERENCES public.autoruta_delivery_preparation(id),
  inspection_id uuid REFERENCES public.autoruta_delivery_inspection(id),
  kind text NOT NULL CHECK (kind IN ('photo', 'signature')),
  sha256 text NOT NULL CHECK (sha256 ~ '^[a-f0-9]{64}$'),
  mime text NOT NULL,
  byte_size bigint NOT NULL CHECK (byte_size > 0),
  captured_at timestamptz NOT NULL,
  received_at timestamptz NOT NULL DEFAULT statement_timestamp(),
  -- La referencia privada y la prueba de firma se cerrarán con Storage.
  contract_sha256 text CHECK (contract_sha256 ~ '^[a-f0-9]{64}$'),
  signer_customer_id integer REFERENCES public.cliente(id_cliente),
  signature_verified_at timestamptz,
  CHECK (kind = 'signature' OR
        (contract_sha256 IS NULL AND signer_customer_id IS NULL AND signature_verified_at IS NULL))
);
CREATE INDEX autoruta_delivery_evidence_preparation ON public.autoruta_delivery_evidence(preparation_id);

CREATE TABLE public.autoruta_delivery_receipt (
  id_usuario integer NOT NULL REFERENCES public.usuario(id_usuario),
  id_sucursal integer NOT NULL REFERENCES public.sucursal(id_sucursal),
  key uuid NOT NULL,
  intent_sha256 text NOT NULL CHECK (intent_sha256 ~ '^[a-f0-9]{64}$'),
  receipt jsonb,
  PRIMARY KEY (id_usuario, id_sucursal, key)
);

ALTER TABLE public.autoruta_delivery_preparation ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.autoruta_delivery_inspection ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.autoruta_delivery_evidence ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.autoruta_delivery_receipt ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.autoruta_delivery_preparation, public.autoruta_delivery_inspection,
  public.autoruta_delivery_evidence, public.autoruta_delivery_receipt
  FROM PUBLIC, anon, authenticated, service_role;

-- RPC previstas y consumidas por RentalRepository
-- autoruta_prepare_delivery(integer, integer, jsonb)
-- autoruta_delivery_preparation(integer, integer, uuid)
-- autoruta_delivery_receipt(integer, integer, uuid, text)
-- autoruta_confirm_delivery(integer, integer, jsonb, text)
--
-- Todas SECURITY DEFINER, search_path vacío. Validar actor de servicio, empleado
-- activo rol 5, identidad, bloqueo y sucursal en cada RPC. Limitar la preparación y
-- el comprobante al actor y sucursal. Revisar vencimiento/retención en la migración final.
--
-- Algoritmo de autoruta_confirm_delivery, en la única transacción de la RPC:
-- 1. Autorizar y consultar comprobante por actor/sucursal/clave. Hash distinto: AD410.
-- 2. Bloquear vehiculo FOR UPDATE, luego reserva FOR UPDATE. Releer asignación,
--    revisión, sucursal pactada y estado. Diferencia de revisión o asignación: AD412.
-- 3. Reclamar clave con INSERT ... ON CONFLICT DO NOTHING y releer el comprobante
--    bajo bloqueo. Repetición idéntica devuelve exactamente el resultado anterior.
--    Esta segunda comprobación precede incluso al rechazo por reserva ya consumida.
-- 4. Bloquear preparación, evidencias y datos dependientes según contratos de 05–07
--    y de Pagos/Aptitud. La RPC debe verificar las constancias a partir de datos de
--    servidor bajo el mismo bloqueo/versiones. No acepta booleanos del navegador.
--    Verificar contrato vigente, firma del cliente ligada al hash, fotos del
--    expediente, vehículo disponible, sin traslado ni alquiler incompatible,
--    sin impedimentos de aptitud, accesorios y odómetro. No inferir seguro por
--    nombre ni urgencia resuelta por costo. Comprobación ausente: detener.
-- 5. INSERT alquiler (id_reserva, id_usuario, id_sucursal, fecha_alquiler,
--    kilometraje_entrega, combustible_entrega) ... RETURNING id_alquiler.
--    Usar fecha de servidor y la zona acordada para columnas sin zona.
--    INSERT contrato (...) ... RETURNING id_contrato. INSERT acta y vincular solo
--    evidencia provisional del expediente; foto y firma quedan inmutables.
-- 6. Consumir la reserva, en la misma transacción, con la operación de 07 para
--    confirmada -> en curso. UPDATE vehiculo SET estado = 'alquilado',
--    kilometraje_actual = ... WHERE id_vehiculo = ... . Revisar filas afectadas.
-- 7. Llamar autoruta_append_audit con los eventos de entrega, alquiler, contrato y
--    acta. Ampliar el CHECK y el filtro de la bitácora en 08, respetando eventos
--    anteriores y el formato de identificadores numéricos y UUID. Excluir PII,
--    documentos, firmas, huellas privadas, fotos, rutas y constancias de pago.
-- 8. Guardar y devolver el comprobante (IDs y fecha). Error en cualquier paso
--    revierte alquiler, estados, evidencias, auditoría y clave idempotente.
--
-- AD404 para alcance de expediente; AD409 para conflicto operativo. Los nombres
-- y firmas de los adaptadores internos de 05–07, Pagos y Aptitud están pendientes.
-- No se crean funciones ficticias ni se conceden permisos de ejecución.
ROLLBACK;
