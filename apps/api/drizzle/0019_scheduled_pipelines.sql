CREATE TABLE IF NOT EXISTS "scheduled_pipelines" (
	"id" text PRIMARY KEY NOT NULL,
	"user_id" text NOT NULL CONSTRAINT "scheduled_pipelines_user_id_users_id_fk" REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action,
	"pipeline_id" text NOT NULL CONSTRAINT "scheduled_pipelines_pipeline_id_pipelines_id_fk" REFERENCES "public"."pipelines"("id") ON DELETE cascade ON UPDATE no action,
	"name" text NOT NULL,
	"cron_expression" text NOT NULL,
	"timezone" text DEFAULT 'UTC' NOT NULL,
	"input_dir" text NOT NULL,
	"output_dir" text NOT NULL,
	"processed_action" text DEFAULT 'skip' NOT NULL,
	"processed_files" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"enabled" boolean DEFAULT true NOT NULL,
	"last_run_at" timestamp with time zone,
	"last_run_status" text DEFAULT 'idle' NOT NULL,
	"last_run_processed_count" integer DEFAULT 0 NOT NULL,
	"last_run_error" text,
	"next_run_at" timestamp with time zone,
	"created_at" timestamp with time zone NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "scheduled_pipelines_user_id_idx" ON "scheduled_pipelines" USING btree ("user_id");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "scheduled_pipelines_pipeline_id_idx" ON "scheduled_pipelines" USING btree ("pipeline_id");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "scheduled_pipelines_enabled_idx" ON "scheduled_pipelines" USING btree ("enabled");
