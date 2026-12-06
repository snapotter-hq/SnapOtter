ALTER TABLE "jobs" ADD COLUMN IF NOT EXISTS "purged_at" timestamp with time zone;
