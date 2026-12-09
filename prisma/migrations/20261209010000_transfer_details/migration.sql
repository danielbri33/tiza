-- Transferencias informadas por la familia: fecha de la transferencia y motivo de rechazo.
ALTER TABLE "payments" ADD COLUMN "review_note" TEXT,
ADD COLUMN "transferred_on" DATE;
