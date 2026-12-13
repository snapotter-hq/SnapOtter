ALTER TABLE "user_files" ADD COLUMN IF NOT EXISTS "deleted_at" timestamp with time zone;--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "user_files_deleted_at_idx" ON "user_files" USING btree ("deleted_at");
