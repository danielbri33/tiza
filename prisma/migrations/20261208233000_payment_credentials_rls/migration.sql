-- Credenciales de pago: cada espacio solo ve las suyas (RLS como el resto).
-- Los secretos ya vienen cifrados desde la app (AES-256-GCM); la base nunca
-- ve el token en claro.
ALTER TABLE "payment_credentials" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "payment_credentials" FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON "payment_credentials"
  USING (organization_id = app_current_org())
  WITH CHECK (organization_id = app_current_org());
