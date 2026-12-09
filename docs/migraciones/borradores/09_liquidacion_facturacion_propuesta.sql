-- Prompt 03. Borrador local. La instalación consolidada se prepara en Prompt 04.
BEGIN;
DO $$ BEGIN RAISE EXCEPTION 'Borrador financiero 09: instalación no autorizada'; END $$;

CREATE DOMAIN public.autoruta_operation_amount AS numeric
  CHECK (VALUE > 0 AND VALUE < 1000000000000000000 AND VALUE = trunc(VALUE, 10));

CREATE TABLE public.autoruta_finance_authorization (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  purpose text NOT NULL CHECK (purpose IN ('refund_exception','deduction','reversal')),
  id_reserva integer NOT NULL REFERENCES public.reserva(id_reserva),
  id_sucursal integer NOT NULL REFERENCES public.sucursal(id_sucursal),
  authorizer integer NOT NULL REFERENCES public.usuario(id_usuario),
  source_id uuid NOT NULL,
  source_revision text NOT NULL,
  policy_revision text NOT NULL,
  reason_code text NOT NULL,
  amount public.autoruta_operation_amount NOT NULL,
  currency text NOT NULL CHECK (currency ~ '^[A-Z]{3}$'),
  approved_at timestamptz NOT NULL,
  expires_at timestamptz CHECK (expires_at > approved_at),
  UNIQUE (id, id_reserva)
);

-- Los aportes originales conservan su tabla y su método. Cada ajuste apunta a su origen.
CREATE TABLE public.autoruta_finance_adjustment (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  operation text NOT NULL CHECK (operation IN ('refund','guarantee_return','deduction','reversal')),
  id_reserva integer NOT NULL REFERENCES public.reserva(id_reserva),
  id_sucursal integer NOT NULL REFERENCES public.sucursal(id_sucursal),
  actor integer NOT NULL REFERENCES public.usuario(id_usuario),
  original_payment integer REFERENCES public.pago(id_pago),
  original_contribution uuid REFERENCES public.autoruta_guarantee_movement(id),
  original_adjustment uuid REFERENCES public.autoruta_finance_adjustment(id),
  charge_id uuid, -- FK y revisión de cargo en el enlace posterior a 08.
  source_revision text NOT NULL,
  authorization_id uuid UNIQUE,
  evidence_id uuid UNIQUE,
  policy_revision text NOT NULL,
  reason_code text NOT NULL,
  amount public.autoruta_operation_amount NOT NULL,
  currency text NOT NULL CHECK (currency ~ '^[A-Z]{3}$'),
  method text NOT NULL CHECK (method IN ('efectivo','tarjeta','transferencia','qr')),
  effective_at timestamptz NOT NULL,
  registered_at timestamptz NOT NULL DEFAULT statement_timestamp(),
  FOREIGN KEY (authorization_id, id_reserva)
    REFERENCES public.autoruta_finance_authorization(id, id_reserva),
  CHECK (num_nonnulls(original_payment, original_contribution, original_adjustment) = 1),
  CHECK (operation <> 'refund' OR (original_payment IS NOT NULL AND evidence_id IS NOT NULL)),
  CHECK (operation <> 'guarantee_return' OR (original_contribution IS NOT NULL AND evidence_id IS NOT NULL)),
  CHECK (operation <> 'deduction' OR (original_contribution IS NOT NULL AND charge_id IS NOT NULL)),
  CHECK (operation NOT IN ('deduction','reversal') OR authorization_id IS NOT NULL),
  CHECK (operation = 'deduction' OR charge_id IS NULL),
  CHECK (original_adjustment IS DISTINCT FROM id)
);
CREATE INDEX autoruta_adjustment_payment ON public.autoruta_finance_adjustment(original_payment);
CREATE INDEX autoruta_adjustment_contribution ON public.autoruta_finance_adjustment(original_contribution);
CREATE INDEX autoruta_adjustment_origin ON public.autoruta_finance_adjustment(original_adjustment);
CREATE INDEX autoruta_adjustment_charge ON public.autoruta_finance_adjustment(charge_id);
CREATE INDEX autoruta_adjustment_scope ON public.autoruta_finance_adjustment(id_sucursal,id_reserva,registered_at,id);

CREATE TABLE public.autoruta_settlement (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  id_alquiler integer NOT NULL REFERENCES public.alquiler(id_alquiler),
  id_sucursal integer NOT NULL REFERENCES public.sucursal(id_sucursal),
  actor integer NOT NULL REFERENCES public.usuario(id_usuario),
  revision text NOT NULL,
  registered_at timestamptz NOT NULL DEFAULT statement_timestamp(),
  projection jsonb NOT NULL CHECK (jsonb_typeof(projection) = 'object'),
  UNIQUE (id_alquiler, revision)
);

-- Los borradores internos tienen identidad independiente de factura.numero_factura.
CREATE TABLE public.autoruta_invoice_document (
  id integer GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  fiscal_invoice integer UNIQUE REFERENCES public.factura(id_factura),
  request_id uuid NOT NULL UNIQUE,
  id_cliente integer NOT NULL REFERENCES public.cliente(id_cliente),
  id_sucursal integer NOT NULL REFERENCES public.sucursal(id_sucursal),
  actor integer NOT NULL REFERENCES public.usuario(id_usuario),
  kind text NOT NULL CHECK (kind IN ('individual','empresarial')),
  period_start date,
  period_end date,
  currency text NOT NULL CHECK (currency ~ '^[A-Z]{3}$'),
  registered_at timestamptz NOT NULL DEFAULT statement_timestamp(),
  CHECK ((kind = 'empresarial') = (period_start IS NOT NULL AND period_end IS NOT NULL)),
  CHECK ((period_start IS NULL) = (period_end IS NULL)),
  CHECK (period_end >= period_start)
);
CREATE INDEX autoruta_invoice_scope ON public.autoruta_invoice_document(id_sucursal,registered_at,id);
CREATE TABLE public.autoruta_invoice_line (
  source_id uuid PRIMARY KEY,
  document_id integer NOT NULL REFERENCES public.autoruta_invoice_document(id),
  id_reserva integer NOT NULL REFERENCES public.reserva(id_reserva),
  id_vehiculo integer NOT NULL REFERENCES public.vehiculo(id_vehiculo),
  starts_on date NOT NULL,
  ends_on date NOT NULL CHECK (ends_on >= starts_on),
  concept text NOT NULL,
  subtotal public.autoruta_operation_amount NOT NULL,
  discount numeric NOT NULL CHECK (discount >= 0 AND discount <= subtotal AND discount = trunc(discount,10))
);
CREATE INDEX autoruta_invoice_lines_document ON public.autoruta_invoice_line(document_id);

-- El crédito autorizado pertenece a Clientes. La obligación registra el vencimiento
-- pactado y su origen único, incluso si la factura se consolida después.
CREATE TABLE public.autoruta_receivable (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  source_id uuid NOT NULL UNIQUE,
  credit_authorization uuid NOT NULL,
  credit_revision text NOT NULL,
  id_reserva integer NOT NULL REFERENCES public.reserva(id_reserva),
  id_sucursal integer NOT NULL REFERENCES public.sucursal(id_sucursal),
  currency text NOT NULL CHECK (currency ~ '^[A-Z]{3}$'),
  amount public.autoruta_operation_amount NOT NULL,
  originated_on date NOT NULL,
  due_on date NOT NULL CHECK (due_on >= originated_on)
);
CREATE INDEX autoruta_receivable_scope ON public.autoruta_receivable(id_sucursal,due_on,id);

CREATE TABLE public.autoruta_receivable_payment (
  obligation_id uuid REFERENCES public.autoruta_receivable(id),
  payment_id integer REFERENCES public.pago(id_pago),
  amount public.autoruta_operation_amount NOT NULL,
  PRIMARY KEY (obligation_id, payment_id)
);

CREATE TABLE public.autoruta_cash_closing (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  employee integer NOT NULL REFERENCES public.usuario(id_usuario),
  responsible integer NOT NULL REFERENCES public.usuario(id_usuario),
  id_sucursal integer NOT NULL REFERENCES public.sucursal(id_sucursal),
  business_day date NOT NULL,
  starts_at timestamptz NOT NULL,
  ends_at timestamptz NOT NULL CHECK (ends_at > starts_at),
  currency text NOT NULL CHECK (currency ~ '^[A-Z]{3}$'),
  reconciliation_id uuid NOT NULL UNIQUE,
  opening_cash numeric CHECK (opening_cash >= 0 AND opening_cash < 1000000000000000000 AND opening_cash = trunc(opening_cash,10)),
  counted_cash numeric CHECK (counted_cash >= 0 AND counted_cash < 1000000000000000000 AND counted_cash = trunc(counted_cash,10)),
  observations_code text,
  registered_at timestamptz NOT NULL DEFAULT statement_timestamp(),
  UNIQUE (employee,id_sucursal,business_day,currency),
  CHECK ((opening_cash IS NULL) = (counted_cash IS NULL))
);
CREATE TABLE public.autoruta_cash_closing_method (
  closing_id uuid REFERENCES public.autoruta_cash_closing(id),
  method text CHECK (method IN ('efectivo','tarjeta','transferencia','qr')),
  expected_flow numeric NOT NULL CHECK (
    abs(expected_flow) < 1000000000000000000 AND expected_flow = trunc(expected_flow,10)
  ),
  reconciliation_reference uuid,
  PRIMARY KEY (closing_id, method),
  CHECK ((method = 'efectivo') = (reconciliation_reference IS NULL))
);
CREATE TABLE public.autoruta_cash_closing_line (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  closing_id uuid NOT NULL REFERENCES public.autoruta_cash_closing(id),
  payment_id integer UNIQUE REFERENCES public.pago(id_pago),
  contribution_id uuid UNIQUE REFERENCES public.autoruta_guarantee_movement(id),
  adjustment_id uuid UNIQUE REFERENCES public.autoruta_finance_adjustment(id),
  CHECK (num_nonnulls(payment_id,contribution_id,adjustment_id) = 1)
);
CREATE INDEX autoruta_cash_closing_lines ON public.autoruta_cash_closing_line(closing_id);

-- Ampliar el comprobante existente en la consolidación. Se usa un registro
-- provisional separado para ilustrar los ámbitos que no tienen una única reserva.
CREATE TABLE public.autoruta_financial_operation_receipt (
  actor integer NOT NULL REFERENCES public.usuario(id_usuario),
  id_sucursal integer NOT NULL REFERENCES public.sucursal(id_sucursal),
  operation text NOT NULL CHECK (operation IN (
    'refund','guarantee_return','deduction','reversal','settlement','invoice','cash_closing'
  )),
  key uuid NOT NULL,
  scope text NOT NULL CHECK (length(scope) BETWEEN 1 AND 200),
  intent text NOT NULL CHECK (intent ~ '^[0-9a-f]{64}$'),
  receipt jsonb NOT NULL CHECK (jsonb_typeof(receipt) = 'object'),
  PRIMARY KEY (actor,id_sucursal,operation,key)
);

DO $$
DECLARE relation text;
BEGIN
  FOREACH relation IN ARRAY ARRAY[
    'autoruta_finance_authorization','autoruta_finance_adjustment','autoruta_settlement',
    'autoruta_invoice_document','autoruta_invoice_line','autoruta_receivable','autoruta_receivable_payment',
    'autoruta_cash_closing','autoruta_cash_closing_method','autoruta_cash_closing_line',
    'autoruta_financial_operation_receipt'
  ] LOOP
    EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY', relation);
    EXECUTE format('REVOKE ALL ON TABLE public.%I FROM PUBLIC, anon, authenticated, service_role', relation);
  END LOOP;
END $$;
REVOKE ALL ON SEQUENCE public.autoruta_invoice_document_id_seq, public.autoruta_cash_closing_line_id_seq
  FROM PUBLIC, anon, authenticated, service_role;

-- Contrato de lectura de FastAPI. Hasta implementar las fuentes y los permisos
-- específicos debe fallar, incluso para datos aparentemente vacíos.
CREATE FUNCTION public.autoruta_read_financial_operation(
  p_actor integer, p_branch integer, p_operation text,
  p_record integer, p_offset integer, p_limit integer, p_filters jsonb
) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = '' AS $$
BEGIN
  RAISE EXCEPTION 'Proyección financiera no disponible' USING ERRCODE = 'AF503';
END $$;
REVOKE ALL ON FUNCTION public.autoruta_read_financial_operation(integer,integer,text,integer,integer,integer,jsonb)
  FROM PUBLIC, anon, authenticated, service_role;

-- No se conceden permisos de ejecución. El escritor deberá verificar autoridad,
-- revisión, acreditación y rol antes de mutar, y llamar autoruta_append_audit
-- junto al comprobante dentro de la misma transacción.
ROLLBACK;
