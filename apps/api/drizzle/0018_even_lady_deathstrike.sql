CREATE TABLE IF NOT EXISTS "result_shares" (
	"id" text PRIMARY KEY NOT NULL,
	"token_hash" text NOT NULL,
	"user_id" text NOT NULL,
	"job_id" text NOT NULL,
	"filename" text NOT NULL,
	"password_hash" text,
	"expires_at" timestamp with time zone NOT NULL,
	"revoked_at" timestamp with time zone,
	"failed_attempts" integer DEFAULT 0 NOT NULL,
	"locked_until" timestamp with time zone,
	"access_token_hash" text,
	"access_expires_at" timestamp with time zone,
	"created_at" timestamp with time zone NOT NULL
);
--> statement-breakpoint
DO $$ BEGIN
 ALTER TABLE "result_shares" ADD CONSTRAINT "result_shares_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;
EXCEPTION
 WHEN duplicate_object THEN null;
END $$;
--> statement-breakpoint
DO $$ BEGIN
 ALTER TABLE "result_shares" ADD CONSTRAINT "result_shares_job_id_jobs_id_fk" FOREIGN KEY ("job_id") REFERENCES "public"."jobs"("id") ON DELETE cascade ON UPDATE no action;
EXCEPTION
 WHEN duplicate_object THEN null;
END $$;
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "result_shares_token_hash_idx" ON "result_shares" USING btree ("token_hash");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "result_shares_user_id_idx" ON "result_shares" USING btree ("user_id");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "result_shares_job_id_idx" ON "result_shares" USING btree ("job_id");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "result_shares_expires_at_idx" ON "result_shares" USING btree ("expires_at");
