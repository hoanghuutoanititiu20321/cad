import fs from "node:fs";
import path from "node:path";
import { drizzle as drizzleNodePg, type NodePgDatabase } from "drizzle-orm/node-postgres";
import { drizzle as drizzlePglite } from "drizzle-orm/pglite";
import { Pool } from "pg";
import { eq } from "drizzle-orm";
import * as schema from "./schema";
import { generateId, hashPassword } from "@/lib/auth/crypto";
import { DEFAULT_CONTACT_SETTINGS, type ContactSettings } from "@/lib/auth/plans";

export type AppDb = NodePgDatabase<typeof schema>;

interface GlobalDbState {
  db?: AppDb;
  rawExec?: (sql: string) => Promise<void>;
  initPromise?: Promise<void>;
}

const globalForDb = globalThis as unknown as { __formcadDbState?: GlobalDbState };

function getDbState(): GlobalDbState {
  if (!globalForDb.__formcadDbState) {
    globalForDb.__formcadDbState = {};
  }
  return globalForDb.__formcadDbState;
}

async function createDbConnection(): Promise<{
  db: AppDb;
  rawExec: (sql: string) => Promise<void>;
}> {
  const databaseUrl = process.env.DATABASE_URL?.trim() ?? "";

  if (
    databaseUrl.startsWith("postgres://") ||
    databaseUrl.startsWith("postgresql://")
  ) {
    const pool = new Pool({
      connectionString: databaseUrl,
      max: 15,
      idleTimeoutMillis: 30_000,
      connectionTimeoutMillis: 5_000,
    });
    const db = drizzleNodePg(pool, { schema });
    return {
      db,
      rawExec: async (sqlText: string) => {
        await pool.query(sqlText);
      },
    };
  }

  // Local development fallback using embedded PostgreSQL (PGlite)
  if (process.env.NODE_ENV === "production" && !databaseUrl.startsWith("pglite://")) {
    throw new Error(
      "DATABASE_URL (postgresql://...) chưa được cấu hình cho môi trường production."
    );
  }

  const dataDir = path.join(process.cwd(), ".data", "dev-pg");
  fs.mkdirSync(dataDir, { recursive: true });
  const { PGlite } = await import("@electric-sql/pglite");
  const client = new PGlite(dataDir);
  await client.waitReady;
  const db = drizzlePglite(client, { schema }) as unknown as AppDb;

  return {
    db,
    rawExec: async (sqlText: string) => {
      await client.exec(sqlText);
    },
  };
}

const BOOTSTRAP_SQL = `
CREATE TABLE IF NOT EXISTS users (
  id TEXT PRIMARY KEY,
  email TEXT NOT NULL UNIQUE,
  phone TEXT,
  full_name TEXT NOT NULL,
  password_hash TEXT NOT NULL,
  role TEXT NOT NULL DEFAULT 'USER',
  plan TEXT NOT NULL DEFAULT 'FREE',
  plan_expires_at TIMESTAMPTZ,
  max_devices INTEGER NOT NULL DEFAULT 1,
  is_active BOOLEAN NOT NULL DEFAULT TRUE,
  admin_note TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_users_email ON users (email);
CREATE INDEX IF NOT EXISTS idx_users_phone ON users (phone);
CREATE INDEX IF NOT EXISTS idx_users_plan ON users (plan);

CREATE TABLE IF NOT EXISTS sessions (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  token_hash TEXT NOT NULL UNIQUE,
  device_label TEXT NOT NULL,
  ip_address TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  last_active_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  expires_at TIMESTAMPTZ NOT NULL,
  revoked_at TIMESTAMPTZ,
  revoked_reason TEXT
);

CREATE INDEX IF NOT EXISTS idx_sessions_user_id ON sessions (user_id);
CREATE INDEX IF NOT EXISTS idx_sessions_token_hash ON sessions (token_hash);

CREATE TABLE IF NOT EXISTS saved_patterns (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  template_id TEXT NOT NULL,
  base_size TEXT NOT NULL DEFAULT 'M',
  size_list JSONB NOT NULL,
  params JSONB NOT NULL,
  grading_overrides JSONB NOT NULL,
  custom_digitized JSONB,
  note TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_saved_patterns_user_id ON saved_patterns (user_id);

CREATE TABLE IF NOT EXISTS upgrade_requests (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  requested_plan TEXT NOT NULL,
  requested_duration_days INTEGER NOT NULL DEFAULT 30,
  contact_phone TEXT,
  message TEXT,
  status TEXT NOT NULL DEFAULT 'PENDING',
  admin_note TEXT,
  handled_by TEXT,
  handled_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_upgrade_requests_user_id ON upgrade_requests (user_id);
CREATE INDEX IF NOT EXISTS idx_upgrade_requests_status ON upgrade_requests (status);

CREATE TABLE IF NOT EXISTS usage_logs (
  id TEXT PRIMARY KEY,
  user_id TEXT REFERENCES users(id) ON DELETE SET NULL,
  action TEXT NOT NULL,
  meta JSONB,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_usage_logs_user_id ON usage_logs (user_id);
CREATE INDEX IF NOT EXISTS idx_usage_logs_created_at ON usage_logs (created_at);

CREATE TABLE IF NOT EXISTS site_settings (
  key TEXT PRIMARY KEY,
  value TEXT NOT NULL,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS master_templates (
  id TEXT PRIMARY KEY,
  code TEXT NOT NULL,
  name TEXT NOT NULL,
  english_name TEXT NOT NULL,
  category TEXT NOT NULL,
  description TEXT NOT NULL DEFAULT '',
  base_size TEXT NOT NULL DEFAULT 'M',
  sizes JSONB NOT NULL,
  spec_fields JSONB NOT NULL,
  dxf_pieces_by_size JSONB NOT NULL,
  spec_table_rows JSONB,
  preview_image_url TEXT,
  access_tier TEXT NOT NULL DEFAULT 'PRO',
  is_published BOOLEAN NOT NULL DEFAULT TRUE,
  created_by TEXT REFERENCES users(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

ALTER TABLE master_templates ADD COLUMN IF NOT EXISTS preview_image_url TEXT;
ALTER TABLE master_templates ADD COLUMN IF NOT EXISTS access_tier TEXT NOT NULL DEFAULT 'PRO';

CREATE INDEX IF NOT EXISTS idx_master_templates_published ON master_templates (is_published);
CREATE INDEX IF NOT EXISTS idx_master_templates_code ON master_templates (code);
`;

async function seedDefaults(db: AppDb): Promise<void> {
  // 1. Seed contact settings if missing
  const defaults: Array<{ key: string; value: string }> = [
    { key: "contact_name", value: DEFAULT_CONTACT_SETTINGS.contactName },
    { key: "contact_hotline", value: DEFAULT_CONTACT_SETTINGS.contactHotline },
    { key: "contact_zalo_url", value: DEFAULT_CONTACT_SETTINGS.contactZaloUrl },
    {
      key: "upgrade_instruction",
      value: DEFAULT_CONTACT_SETTINGS.upgradeInstruction,
    },
  ];

  for (const item of defaults) {
    await db
      .insert(schema.siteSettings)
      .values({ key: item.key, value: item.value })
      .onConflictDoNothing();
  }

  // 2. Seed initial Admin account if configured (or default in dev)
  const adminEmail =
    process.env.ADMIN_EMAIL?.trim().toLowerCase() ||
    (process.env.NODE_ENV !== "production" ? "admin@formcad.vn" : "");
  const adminPassword =
    process.env.ADMIN_PASSWORD?.trim() ||
    (process.env.NODE_ENV !== "production" ? "FormCAD@2026" : "");

  if (adminEmail && adminPassword) {
    const existing = await db
      .select({ id: schema.users.id })
      .from(schema.users)
      .where(eq(schema.users.email, adminEmail))
      .limit(1);

    if (existing.length === 0) {
      await db.insert(schema.users).values({
        id: generateId("usr"),
        email: adminEmail,
        phone: "0900000000",
        fullName: "Quản trị viên FormCAD",
        passwordHash: hashPassword(adminPassword),
        role: "ADMIN",
        plan: "STUDIO",
        planExpiresAt: null,
        maxDevices: 5,
        isActive: true,
        adminNote: "Tài khoản quản trị khởi tạo mặc định",
      });
    }
  }
}

export async function getDb(): Promise<AppDb> {
  const state = getDbState();
  if (!state.initPromise) {
    state.initPromise = (async () => {
      const conn = await createDbConnection();
      state.db = conn.db;
      state.rawExec = conn.rawExec;
      await conn.rawExec(BOOTSTRAP_SQL);
      await seedDefaults(conn.db);
    })().catch((err) => {
      state.initPromise = undefined;
      throw err;
    });
  }

  await state.initPromise;
  if (!state.db) {
    throw new Error("Không thể khởi tạo kết nối cơ sở dữ liệu.");
  }
  return state.db;
}

export async function getContactSettings(): Promise<ContactSettings> {
  const db = await getDb();
  const rows = await db.select().from(schema.siteSettings);
  const map = new Map(rows.map((r) => [r.key, r.value]));
  return {
    contactName:
      map.get("contact_name") ?? DEFAULT_CONTACT_SETTINGS.contactName,
    contactHotline:
      map.get("contact_hotline") ?? DEFAULT_CONTACT_SETTINGS.contactHotline,
    contactZaloUrl:
      map.get("contact_zalo_url") ?? DEFAULT_CONTACT_SETTINGS.contactZaloUrl,
    upgradeInstruction:
      map.get("upgrade_instruction") ??
      DEFAULT_CONTACT_SETTINGS.upgradeInstruction,
  };
}

export async function logUsage(
  userId: string | null,
  action: string,
  meta?: Record<string, unknown>
): Promise<void> {
  try {
    const db = await getDb();
    await db.insert(schema.usageLogs).values({
      id: generateId("log"),
      userId,
      action,
      meta: meta ?? null,
    });
  } catch {
    // Non-blocking audit log
  }
}

export { schema };
