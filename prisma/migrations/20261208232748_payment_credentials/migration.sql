-- CreateTable
CREATE TABLE "payment_credentials" (
    "organization_id" UUID NOT NULL,
    "provider" TEXT NOT NULL,
    "access_token_enc" TEXT NOT NULL,
    "webhook_secret_enc" TEXT NOT NULL,
    "live_mode" BOOLEAN NOT NULL DEFAULT false,
    "updated_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "payment_credentials_pkey" PRIMARY KEY ("organization_id","provider")
);

-- AddForeignKey
ALTER TABLE "payment_credentials" ADD CONSTRAINT "payment_credentials_organization_id_fkey" FOREIGN KEY ("organization_id") REFERENCES "organizations"("id") ON DELETE CASCADE ON UPDATE CASCADE;
