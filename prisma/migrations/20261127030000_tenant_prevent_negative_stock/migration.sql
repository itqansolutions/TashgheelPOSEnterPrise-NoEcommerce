-- Additive: per-tenant switch to refuse sales that would drive stock negative.
ALTER TABLE "tenants" ADD COLUMN IF NOT EXISTS "preventNegativeStock" BOOLEAN NOT NULL DEFAULT false;
