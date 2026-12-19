import { sql } from "drizzle-orm";
import {
  bigint,
  boolean,
  index,
  integer,
  jsonb,
  pgEnum,
  pgTable,
  primaryKey,
  text,
  timestamp,
  uniqueIndex,
} from "drizzle-orm/pg-core";

export const jobStatus = pgEnum("job_status", [
  "queued",
  "processing",
  "completed",
  "failed",
  "canceled",
]);

/** The id ensureDefaultTeam() seeds the "Default" team with (1.x used the same one). */
export const DEFAULT_TEAM_ID = "default-team-00000000";

export const users = pgTable(
  "users",
  {
    id: text("id").primaryKey(),
    username: text("username").notNull().unique(),
    passwordHash: text("password_hash"),
    role: text("role").notNull().default("user"),
    // A teams.id, never a name (#1474): every lookup matches on the id, and
    // renaming a team must not orphan its members.
    team: text("team").notNull().default(DEFAULT_TEAM_ID),
    mustChangePassword: boolean("must_change_password").notNull().default(true),
    authProvider: text("auth_provider").notNull().default("local"),
    // The sign-in identity: OIDC subject or SAML NameID, keyed by authProvider.
    externalId: text("external_id"),
    // The id the SCIM client provisioned this user under (#1510). Separate from
    // externalId because an OIDC or SAML link rewrites that one, and the IdP
    // still has to find the user by this one to update or deprovision them.
    scimExternalId: text("scim_external_id"),
    email: text("email"),
    legalHold: boolean("legal_hold").notNull().default(false),
    storageUsed: bigint("storage_used", { mode: "number" }).notNull().default(0),
    storageQuota: bigint("storage_quota", { mode: "number" }),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .$defaultFn(() => new Date()),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .notNull()
      .$defaultFn(() => new Date()),
    totpSecret: text("totp_secret"),
    totpEnabled: boolean("totp_enabled").notNull().default(false),
    recoveryCodesHash: text("recovery_codes_hash"),
  },
  (table) => [
    // One account per external identity. The resolver's lookup-then-insert
    // can't close the race on its own (issue #969): a login that passes the
    // identity lookup and stalls while its twin commits picks a suffixed
    // username and inserts a row nothing else refuses. Partial so local
    // accounts, which carry no external id, stay outside it.
    uniqueIndex("users_auth_provider_external_id_unique")
      .on(table.authProvider, table.externalId)
      .where(sql`${table.externalId} IS NOT NULL`),
    // One user per SCIM identity, whatever provider the user signs in with.
    uniqueIndex("users_scim_external_id_unique")
      .on(table.scimExternalId)
      .where(sql`${table.scimExternalId} IS NOT NULL`),
  ],
);

export const teams = pgTable(
  "teams",
  {
    id: text("id").primaryKey(),
    name: text("name").notNull().unique(),
    legalHold: boolean("legal_hold").notNull().default(false),
    storageQuota: bigint("storage_quota", { mode: "number" }),
    retentionHours: integer("retention_hours"),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .$defaultFn(() => new Date()),
  },
  (table) => [
    // Name uniqueness is case-insensitive everywhere the API compares names
    // (create and rename pre-checks, SCIM group lookups). The plain unique
    // constraint above is exact-case, so without this index two concurrent
    // mixed-case creates could land a case-twin pair (issue #970).
    uniqueIndex("teams_name_lower_unique").on(sql`lower(${table.name})`),
  ],
);

export const sessions = pgTable("sessions", {
  id: text("id").primaryKey(),
  userId: text("user_id")
    .notNull()
    .references(() => users.id, { onDelete: "cascade" }),
  expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
  idToken: text("id_token"),
  lastActivity: timestamp("last_activity", { withTimezone: true }),
  createdAt: timestamp("created_at", { withTimezone: true })
    .notNull()
    .$defaultFn(() => new Date()),
});

export const settings = pgTable("settings", {
  key: text("key").primaryKey(),
  value: text("value").notNull(),
  updatedAt: timestamp("updated_at", { withTimezone: true })
    .notNull()
    .$defaultFn(() => new Date()),
});

export const jobs = pgTable(
  "jobs",
  {
    id: text("id").primaryKey(),
    userId: text("user_id").references(() => users.id, { onDelete: "set null" }),
    toolId: text("tool_id"),
    pool: text("pool"),
    type: text("type").notNull(),
    status: jobStatus("status").notNull().default("queued"),
    attempts: integer("attempts").notNull().default(0),
    progress: jsonb("progress").$type<{
      percent: number;
      stage?: string;
      result?: Record<string, unknown>;
    }>(),
    inputRefs: jsonb("input_refs").$type<string[]>(),
    outputRefs: jsonb("output_refs").$type<string[]>(),
    settings: jsonb("settings").$type<Record<string, unknown>>(),
    error: jsonb("error").$type<{
      message: string;
      details?: unknown;
      code?: string;
      httpStatus?: number;
    }>(),
    bytesIn: bigint("bytes_in", { mode: "number" }),
    bytesOut: bigint("bytes_out", { mode: "number" }),
    durationMs: integer("duration_ms"),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .$defaultFn(() => new Date()),
    startedAt: timestamp("started_at", { withTimezone: true }),
    completedAt: timestamp("completed_at", { withTimezone: true }),
    deleteAfter: timestamp("delete_after", { withTimezone: true }),
    // Set once the storage TTL sweep has deleted this job's files. The row
    // survives until the retention sweep prunes it, and stays out of the
    // deleteAfter candidate set so its count is not recounted every sweep.
    purgedAt: timestamp("purged_at", { withTimezone: true }),
  },
  (table) => [
    index("jobs_created_at_idx").on(table.createdAt),
    index("jobs_status_idx").on(table.status),
  ],
);

export const apiKeys = pgTable(
  "api_keys",
  {
    id: text("id").primaryKey(),
    userId: text("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    keyHash: text("key_hash").notNull(),
    keyPrefix: text("key_prefix"),
    name: text("name").notNull().default("Default API Key"),
    permissions: jsonb("permissions").$type<string[]>(),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .$defaultFn(() => new Date()),
    lastUsedAt: timestamp("last_used_at", { withTimezone: true }),
    expiresAt: timestamp("expires_at", { withTimezone: true }),
  },
  // Prefix lookup runs on every API-key auth; without this index it is a full
  // table scan. The prefix is a SHA-256 slice (not unique by construction), so
  // a non-unique index is correct.
  (table) => [index("api_keys_key_prefix_idx").on(table.keyPrefix)],
);

export const pipelines = pgTable("pipelines", {
  id: text("id").primaryKey(),
  userId: text("user_id").references(() => users.id, { onDelete: "cascade" }),
  name: text("name").notNull(),
  description: text("description"),
  steps: jsonb("steps").$type<{ toolId: string; settings: Record<string, unknown> }[]>().notNull(),
  createdAt: timestamp("created_at", { withTimezone: true })
    .notNull()
    .$defaultFn(() => new Date()),
});

export const auditLog = pgTable(
  "audit_log",
  {
    id: text("id").primaryKey(),
    actorId: text("actor_id").references(() => users.id, { onDelete: "set null" }),
    actorUsername: text("actor_username").notNull(),
    action: text("action").notNull(),
    targetType: text("target_type"),
    targetId: text("target_id"),
    details: jsonb("details").$type<Record<string, unknown>>(),
    ipAddress: text("ip_address"),
    integrity: text("integrity"),
    requestId: text("request_id"),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .$defaultFn(() => new Date()),
  },
  (table) => [
    index("audit_log_created_at_idx").on(table.createdAt),
    index("audit_log_action_idx").on(table.action),
    index("audit_log_actor_id_idx").on(table.actorId),
  ],
);

export const roles = pgTable("roles", {
  id: text("id").primaryKey(),
  name: text("name").notNull().unique(),
  description: text("description").notNull().default(""),
  permissions: jsonb("permissions").$type<string[]>().notNull(),
  toolPermissions: jsonb("tool_permissions").$type<{ mode: string; allowed: string[] } | null>(),
  isBuiltin: boolean("is_builtin").notNull().default(false),
  createdBy: text("created_by").references(() => users.id, { onDelete: "set null" }),
  createdAt: timestamp("created_at", { withTimezone: true })
    .notNull()
    .$defaultFn(() => new Date()),
  updatedAt: timestamp("updated_at", { withTimezone: true })
    .notNull()
    .$defaultFn(() => new Date()),
});

export const userFiles = pgTable(
  "user_files",
  {
    id: text("id").primaryKey(),
    userId: text("user_id").references(() => users.id, { onDelete: "cascade" }),
    originalName: text("original_name").notNull(),
    storedName: text("stored_name").notNull(),
    mimeType: text("mime_type").notNull(),
    size: integer("size").notNull(),
    width: integer("width"),
    height: integer("height"),
    version: integer("version").notNull().default(1),
    parentId: text("parent_id"),
    toolChain: jsonb("tool_chain").$type<string[]>(),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .$defaultFn(() => new Date()),
    /**
     * Set when the user deletes the file; the row and blob stay until the
     * trash sweep purges them after the grace period so Undo can bring the
     * whole version chain back (#5436). Every library read filters on null.
     */
    deletedAt: timestamp("deleted_at", { withTimezone: true }),
  },
  (table) => [index("user_files_deleted_at_idx").on(table.deletedAt)],
);

/**
 * One result exposed by an unauthenticated share link. The raw link token and
 * the optional password are never stored: the columns hold scrypt and SHA-256
 * digests, so a database read is not a working link or a working password.
 *
 * `jobId` cascades with the job row, and `expiresAt` is clamped to the job's
 * retention deadline at creation, so a share can never outlive the bytes it
 * serves or keep them alive. `accessTokenHash` holds the one-time grant issued
 * after a correct password, and `failedAttempts`/`lockedUntil` are the per-link
 * brute-force lockout.
 */
export const resultShares = pgTable(
  "result_shares",
  {
    id: text("id").primaryKey(),
    tokenHash: text("token_hash").notNull(),
    userId: text("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    jobId: text("job_id")
      .notNull()
      .references(() => jobs.id, { onDelete: "cascade" }),
    filename: text("filename").notNull(),
    passwordHash: text("password_hash"),
    expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
    revokedAt: timestamp("revoked_at", { withTimezone: true }),
    failedAttempts: integer("failed_attempts").notNull().default(0),
    lockedUntil: timestamp("locked_until", { withTimezone: true }),
    accessTokenHash: text("access_token_hash"),
    accessExpiresAt: timestamp("access_expires_at", { withTimezone: true }),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .$defaultFn(() => new Date()),
  },
  (table) => [
    uniqueIndex("result_shares_token_hash_idx").on(table.tokenHash),
    index("result_shares_user_id_idx").on(table.userId),
    index("result_shares_job_id_idx").on(table.jobId),
    index("result_shares_expires_at_idx").on(table.expiresAt),
  ],
);

export const userPreferences = pgTable(
  "user_preferences",
  {
    userId: text("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    key: text("key").notNull(),
    value: jsonb("value").$type<Record<string, unknown>>().notNull(),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .notNull()
      .defaultNow()
      .$onUpdate(() => new Date()),
  },
  (table) => [primaryKey({ columns: [table.userId, table.key] })],
);

export const toolPresets = pgTable(
  "tool_presets",
  {
    id: text("id").primaryKey(),
    userId: text("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    toolId: text("tool_id").notNull(),
    name: text("name").notNull(),
    settings: jsonb("settings").$type<Record<string, unknown>>().notNull(),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .$defaultFn(() => new Date()),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .notNull()
      .defaultNow()
      .$onUpdate(() => new Date()),
  },
  // One name per tool per user keeps the dropdown readable and the default
  // "Preset N" naming unambiguous.
  (table) => [
    uniqueIndex("tool_presets_user_tool_name_idx").on(table.userId, table.toolId, table.name),
  ],
);

export const scheduledPipelines = pgTable(
  "scheduled_pipelines",
  {
    id: text("id").primaryKey(),
    userId: text("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    pipelineId: text("pipeline_id")
      .notNull()
      .references(() => pipelines.id, { onDelete: "cascade" }),
    name: text("name").notNull(),
    cronExpression: text("cron_expression").notNull(),
    timezone: text("timezone").notNull().default("UTC"),
    inputDir: text("input_dir").notNull(),
    outputDir: text("output_dir").notNull(),
    processedAction: text("processed_action").$type<"skip" | "move">().notNull().default("skip"),
    processedFiles: jsonb("processed_files").$type<Record<string, string>>().notNull().default({}),
    enabled: boolean("enabled").notNull().default(true),
    lastRunAt: timestamp("last_run_at", { withTimezone: true }),
    lastRunStatus: text("last_run_status")
      .$type<"idle" | "running" | "completed" | "failed">()
      .notNull()
      .default("idle"),
    lastRunProcessedCount: integer("last_run_processed_count").notNull().default(0),
    lastRunError: text("last_run_error"),
    nextRunAt: timestamp("next_run_at", { withTimezone: true }),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .$defaultFn(() => new Date()),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .notNull()
      .defaultNow()
      .$onUpdate(() => new Date()),
  },
  (table) => [
    index("scheduled_pipelines_user_id_idx").on(table.userId),
    index("scheduled_pipelines_pipeline_id_idx").on(table.pipelineId),
    index("scheduled_pipelines_enabled_idx").on(table.enabled),
  ],
);
