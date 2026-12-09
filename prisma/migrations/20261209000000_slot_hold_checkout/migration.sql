-- Clase suelta pagada en línea: la retención guarda qué se reserva al aprobarse el pago.
ALTER TABLE "slot_holds" ADD COLUMN "modality" "modality",
ADD COLUMN "subject_id" UUID;

ALTER TABLE "slot_holds" ADD CONSTRAINT "slot_holds_subject_id_fkey" FOREIGN KEY ("subject_id") REFERENCES "subjects"("id") ON DELETE SET NULL ON UPDATE CASCADE;
