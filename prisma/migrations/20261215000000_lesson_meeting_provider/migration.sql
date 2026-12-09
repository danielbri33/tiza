-- Enlace de clases online (SPEC §6): de dónde salió y el evento de Google
-- Calendar asociado (para moverlo o borrarlo si la clase cambia).
ALTER TABLE "lessons"
  ADD COLUMN "meeting_provider" TEXT,
  ADD COLUMN "meeting_event_id" TEXT;

-- Los enlaces existentes (demo) son enlaces fijos del profe.
UPDATE "lessons" SET "meeting_provider" = 'fixed_link' WHERE "meeting_url" IS NOT NULL;

ALTER TABLE "lessons"
  ADD CONSTRAINT "lessons_meeting_provider_check"
    CHECK ("meeting_provider" IN ('google_meet', 'fixed_link')),
  -- Enlace y proveedor van juntos; el evento solo existe con Google Meet.
  ADD CONSTRAINT "lessons_meeting_consistent"
    CHECK (("meeting_url" IS NULL) = ("meeting_provider" IS NULL)
       AND ("meeting_event_id" IS NULL OR "meeting_provider" = 'google_meet')),
  ADD CONSTRAINT "lessons_meeting_url_https"
    CHECK ("meeting_url" IS NULL OR "meeting_url" ~ '^https://');

ALTER TABLE "teachers"
  ADD CONSTRAINT "teachers_fixed_meeting_url_https"
    CHECK ("fixed_meeting_url" IS NULL OR "fixed_meeting_url" ~ '^https://');
