import {
  boolean,
  index,
  integer,
  jsonb,
  pgTable,
  text,
  timestamp,
} from "drizzle-orm/pg-core";

export type UserRole = "USER" | "ADMIN";
export type PlanTier = "FREE" | "PRO" | "STUDIO";
export type UpgradeRequestStatus = "PENDING" | "APPROVED" | "REJECTED";
export type MasterAccessTier = "FREE" | "PRO";

export const users = pgTable(
  "users",
  {
    id: text("id").primaryKey(),
    email: text("email").notNull().unique(),
    phone: text("phone"),
    fullName: text("full_name").notNull(),
    passwordHash: text("password_hash").notNull(),
    role: text("role").$type<UserRole>().notNull().default("USER"),
    plan: text("plan").$type<PlanTier>().notNull().default("FREE"),
    planExpiresAt: timestamp("plan_expires_at", { withTimezone: true }),
    maxDevices: integer("max_devices").notNull().default(1),
    isActive: boolean("is_active").notNull().default(true),
    adminNote: text("admin_note"),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (table) => [
    index("idx_users_email").on(table.email),
    index("idx_users_phone").on(table.phone),
    index("idx_users_plan").on(table.plan),
  ]
);

export const sessions = pgTable(
  "sessions",
  {
    id: text("id").primaryKey(),
    userId: text("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    tokenHash: text("token_hash").notNull().unique(),
    deviceLabel: text("device_label").notNull(),
    ipAddress: text("ip_address"),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
    lastActiveAt: timestamp("last_active_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
    expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
    revokedAt: timestamp("revoked_at", { withTimezone: true }),
    revokedReason: text("revoked_reason"),
  },
  (table) => [
    index("idx_sessions_user_id").on(table.userId),
    index("idx_sessions_token_hash").on(table.tokenHash),
  ]
);

export const savedPatterns = pgTable(
  "saved_patterns",
  {
    id: text("id").primaryKey(),
    userId: text("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    name: text("name").notNull(),
    templateId: text("template_id").notNull(),
    baseSize: text("base_size").notNull().default("M"),
    sizeList: jsonb("size_list").$type<string[]>().notNull(),
    params: jsonb("params").$type<Record<string, unknown>>().notNull(),
    gradingOverrides: jsonb("grading_overrides")
      .$type<Record<string, unknown>>()
      .notNull(),
    customDigitized: jsonb("custom_digitized").$type<Record<string, unknown> | null>(),
    note: text("note"),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (table) => [index("idx_saved_patterns_user_id").on(table.userId)]
);

export const upgradeRequests = pgTable(
  "upgrade_requests",
  {
    id: text("id").primaryKey(),
    userId: text("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    requestedPlan: text("requested_plan").$type<"PRO" | "STUDIO">().notNull(),
    requestedDurationDays: integer("requested_duration_days")
      .notNull()
      .default(30),
    contactPhone: text("contact_phone"),
    message: text("message"),
    status: text("status")
      .$type<UpgradeRequestStatus>()
      .notNull()
      .default("PENDING"),
    adminNote: text("admin_note"),
    handledBy: text("handled_by"),
    handledAt: timestamp("handled_at", { withTimezone: true }),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (table) => [
    index("idx_upgrade_requests_user_id").on(table.userId),
    index("idx_upgrade_requests_status").on(table.status),
  ]
);

export const usageLogs = pgTable(
  "usage_logs",
  {
    id: text("id").primaryKey(),
    userId: text("user_id").references(() => users.id, {
      onDelete: "set null",
    }),
    action: text("action").notNull(),
    meta: jsonb("meta").$type<Record<string, unknown> | null>(),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (table) => [
    index("idx_usage_logs_user_id").on(table.userId),
    index("idx_usage_logs_created_at").on(table.createdAt),
  ]
);

export const siteSettings = pgTable("site_settings", {
  key: text("key").primaryKey(),
  value: text("value").notNull(),
  updatedAt: timestamp("updated_at", { withTimezone: true })
    .notNull()
    .defaultNow(),
});

export const masterTemplates = pgTable(
  "master_templates",
  {
    id: text("id").primaryKey(),
    code: text("code").notNull(),
    name: text("name").notNull(),
    englishName: text("english_name").notNull(),
    category: text("category").notNull(),
    description: text("description").notNull().default(""),
    baseSize: text("base_size").notNull().default("M"),
    sizes: jsonb("sizes").$type<string[]>().notNull(),
    specFields: jsonb("spec_fields").$type<Record<string, unknown>[]>().notNull(),
    dxfPiecesBySize: jsonb("dxf_pieces_by_size")
      .$type<Record<string, unknown[]>>()
      .notNull(),
    specTableRows: jsonb("spec_table_rows").$type<Record<string, unknown>[] | null>(),
    previewImageUrl: text("preview_image_url"),
    accessTier: text("access_tier").$type<MasterAccessTier>().notNull().default("PRO"),
    isPublished: boolean("is_published").notNull().default(true),
    createdBy: text("created_by").references(() => users.id, {
      onDelete: "set null",
    }),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (table) => [
    index("idx_master_templates_published").on(table.isPublished),
    index("idx_master_templates_code").on(table.code),
  ]
);

export type UserRow = typeof users.$inferSelect;
export type SessionRow = typeof sessions.$inferSelect;
export type SavedPatternRow = typeof savedPatterns.$inferSelect;
export type UpgradeRequestRow = typeof upgradeRequests.$inferSelect;
export type UsageLogRow = typeof usageLogs.$inferSelect;
export type MasterTemplateRow = typeof masterTemplates.$inferSelect;
