-- Enlace futuro. Requiere núcleo 09, migración 08 y autoridad de cargos aprobada.
BEGIN;
DO $$ BEGIN
  RAISE EXCEPTION 'Enlace financiero bloqueado: falta la autoridad transaccional de cargos';
END $$;

ALTER TABLE public.pago ADD CONSTRAINT autoruta_payment_return_charge_fk
  FOREIGN KEY (autoruta_charge_id) REFERENCES public.autoruta_return_charge(id);
ALTER TABLE public.autoruta_finance_adjustment ADD CONSTRAINT autoruta_adjustment_return_charge_fk
  FOREIGN KEY (charge_id) REFERENCES public.autoruta_return_charge(id);

-- El enlace no activa los escritores. Los adaptadores de 07 y 08 deberán
-- compartir la revisión y adquirir el bloqueo del cargo en la misma transacción.
COMMIT;
