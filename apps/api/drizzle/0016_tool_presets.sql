CREATE TABLE IF NOT EXISTS "tool_presets" (
	"id" text PRIMARY KEY NOT NULL,
	"user_id" text NOT NULL CONSTRAINT "tool_presets_user_id_users_id_fk" REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action,
	"tool_id" text NOT NULL,
	"name" text NOT NULL,
	"settings" jsonb NOT NULL,
	"created_at" timestamp with time zone NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "tool_presets_user_tool_name_idx" ON "tool_presets" USING btree ("user_id","tool_id","name");
