import { gzipSync, gunzipSync } from "node:zlib";
import { createHash, randomUUID } from "node:crypto";
import {
  existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync,
  rmSync, statSync,
} from "node:fs";
import { basename, join, relative, resolve, sep } from "node:path";

const TABLES = [
  "bizzibuddi_people",
  "bizzibuddi_jobs",
  "bizzibuddi_calendar",
  "bizzibuddi_invoices",
  "bizzibuddi_payments",
  "bizzibuddi_automation_events",
  "bizzibuddi_production",
  "bizzibuddi_measurements",
  "bizzibuddi_production_task_templates",
  "bizzibuddi_production_time_entries",
  "bizzibuddi_expenses",
  "bizzibuddi_custom_field_definitions",
  "bizzibuddi_custom_field_values",
  "bizzibuddi_job_payments",
  "bizzibuddi_quotes",
  "bizzibuddi_invoice_line_items",
  "bizzibuddi_document_profile_history",
  "bizzibuddi_job_photos",
];

const WORKSPACE_FIELDS = [
  "name", "business_type", "terminology_json", "business_phone",
  "business_email", "business_address", "business_website",
  "default_hourly_rate_cents", "default_charge_out_hourly_rate_cents",
  "tax_registered", "tax_label", "tax_rate_basis_points",
  "tax_registration_number", "payment_bank_account_name",
  "payment_bank_bsb", "payment_bank_account_number", "payment_payid",
  "payment_instructions", "payment_methods_json", "accent_color",
  "appearance_mode",
];

function safeUserId(value) {
  const id = String(value || "");
  if (!/^[a-zA-Z0-9_-]+$/.test(id)) throw new Error("Invalid account identifier.");
  return id;
}

function collectFiles(root, prefix) {
  if (!existsSync(root)) return [];
  const output = [];
  const visit = (directory) => {
    for (const entry of readdirSync(directory, { withFileTypes: true })) {
      const fullPath = join(directory, entry.name);
      if (entry.isSymbolicLink()) throw new Error("Backup cannot include symbolic links.");
      if (entry.isDirectory()) visit(fullPath);
      else if (entry.isFile()) {
        const path = relative(prefix, fullPath).split(sep).join("/");
        output.push({ path, data: readFileSync(fullPath).toString("base64") });
      }
    }
  };
  visit(root);
  return output;
}

function writeFiles(root, files) {
  rmSync(root, { recursive: true, force: true });
  mkdirSync(root, { recursive: true });
  for (const file of files) {
    const name = String(file.path || "");
    if (!name || name.includes("\\") || name.startsWith("/") || name.split("/").some((part) => !part || part === "." || part === "..")) {
      throw new Error("Backup contains an invalid file path.");
    }
    const destination = resolve(root, name);
    if (!destination.startsWith(resolve(root) + sep)) throw new Error("Backup file path is outside the account folder.");
    mkdirSync(resolve(destination, ".."), { recursive: true });
    const bytes = Buffer.from(String(file.data || ""), "base64");
    if (bytes.toString("base64") !== String(file.data || "")) throw new Error("Backup contains an invalid file.");
    writeFileSync(destination, bytes, { flag: "wx", mode: 0o600 });
  }
}

function readRows(db, table, userId) {
  return db.prepare(`SELECT * FROM "${table}" WHERE user_id = ?`).all(userId);
}

export function createAccountBackup(db, userId, dataDir, backupDir, name = "", backupType = "manual") {
  const id = safeUserId(userId);
  mkdirSync(backupDir, { recursive: true });
  const workspace = db.prepare("SELECT * FROM workspaces WHERE owner_user_id = ?").get(id);
  if (!workspace) throw new Error("Business workspace could not be found.");
  const workspaceConfig = Object.fromEntries(WORKSPACE_FIELDS.map((field) => [field, workspace[field]]));
  const tables = Object.fromEntries(TABLES.map((table) => [table, readRows(db, table, id)]));
  const logoDir = join(dataDir, "business-logos");
  const photoDir = join(dataDir, "job-photos", id);
  const packageData = {
    format: "bizzibuddi-account-backup",
    version: 1,
    createdAt: new Date().toISOString(),
    name: String(name || "").trim().slice(0, 80),
    backupType: ["manual", "scheduled", "safety"].includes(backupType) ? backupType : "manual",
    accountId: id,
    workspaceId: workspace.id,
    workspaceConfig,
    tables,
    files: {
      logo: existsSync(join(logoDir, id + ".img"))
        ? readFileSync(join(logoDir, id + ".img")).toString("base64") : null,
      jobPhotos: collectFiles(photoDir, photoDir),
    },
  };
  const compressed = gzipSync(Buffer.from(JSON.stringify(packageData)), { level: 6 });
  const timestamp = new Date().toISOString().replace(/[:.]/g, "-");
  const file = `bizzibuddi-${timestamp}-${randomUUID()}.bbbackup.gz`;
  writeFileSync(join(backupDir, file), compressed, { flag: "wx", mode: 0o600 });
  return { id: file, name: packageData.name, createdAt: packageData.createdAt, backupType: packageData.backupType, size: compressed.length, checksum: createHash("sha256").update(compressed).digest("hex") };
}

export function listAccountBackups(backupDir) {
  if (!existsSync(backupDir)) return [];
  return readdirSync(backupDir, { withFileTypes: true })
    .filter((entry) => entry.isFile() && /^bizzibuddi-[a-zA-Z0-9T_.-]+-[a-f0-9-]+\.bbbackup\.gz$/.test(entry.name))
    .map((entry) => {
      const file = join(backupDir, entry.name);
      const stat = statSync(file);
      return { id: entry.name, name: "", createdAt: stat.mtime.toISOString(), backupType: "manual", size: stat.size };
    }).sort((a, b) => b.createdAt.localeCompare(a.createdAt));
}

function loadPackage(backupDir, backupId) {
  const id = basename(String(backupId || ""));
  if (id !== backupId || !/^bizzibuddi-[a-zA-Z0-9T_.-]+-[a-f0-9-]+\.bbbackup\.gz$/.test(id)) throw new Error("Invalid backup file.");
  const path = join(backupDir, id);
  if (!existsSync(path)) throw new Error("Backup could not be found.");
  const parsed = JSON.parse(gunzipSync(readFileSync(path), { maxOutputLength: 512 * 1024 * 1024 }).toString("utf8"));
  if (parsed?.format !== "bizzibuddi-account-backup" || parsed.version !== 1 || !parsed.tables || !parsed.files) throw new Error("Unsupported or damaged backup file.");
  return parsed;
}

export function restoreAccountBackup(db, userId, backupDir, dataDir, backupId) {
  const id = safeUserId(userId);
  const data = loadPackage(backupDir, backupId);
  if (data.accountId !== id) throw new Error("This backup belongs to a different account.");
  const workspace = db.prepare("SELECT id FROM workspaces WHERE owner_user_id = ?").get(id);
  if (!workspace || workspace.id !== data.workspaceId) throw new Error("This backup does not match the current business workspace.");
  for (const table of TABLES) {
    if (!Array.isArray(data.tables[table])) throw new Error(`Backup is missing required data: ${table}.`);
    for (const row of data.tables[table]) {
      if (row.user_id !== id) throw new Error("Backup contains records belonging to another account.");
    }
  }
  const logo = data.files.logo;
  if (logo !== null && typeof logo !== "string") throw new Error("Backup logo data is invalid.");
  const logoBytes = logo === null ? null : Buffer.from(logo, "base64");
  if (logoBytes && logoBytes.toString("base64") !== logo) throw new Error("Backup logo data is invalid.");

  db.exec("PRAGMA foreign_keys = OFF; BEGIN IMMEDIATE;");
  try {
    for (const table of [...TABLES].reverse()) db.prepare(`DELETE FROM "${table}" WHERE user_id = ?`).run(id);
    for (const table of TABLES) {
      const rows = data.tables[table];
      if (!rows.length) continue;
      const columns = db.prepare(`PRAGMA table_info("${table}")`).all().map((column) => column.name);
      const statement = db.prepare(`INSERT INTO "${table}" (${columns.map((column) => `"${column}"`).join(",")}) VALUES (${columns.map(() => "?").join(",")})`);
      for (const row of rows) {
        if (Object.keys(row).some((key) => !columns.includes(key))) throw new Error(`Backup schema mismatch in ${table}.`);
        statement.run(...columns.map((column) => row[column] ?? null));
      }
    }
    const assignments = WORKSPACE_FIELDS.map((field) => `"${field}" = ?`).join(", ");
    db.prepare(`UPDATE workspaces SET ${assignments}, updated_at = ? WHERE id = ? AND owner_user_id = ?`)
      .run(...WORKSPACE_FIELDS.map((field) => data.workspaceConfig[field] ?? null), new Date().toISOString(), workspace.id, id);
    db.exec("COMMIT;");
  } catch (error) {
    db.exec("ROLLBACK;");
    throw error;
  } finally {
    db.exec("PRAGMA foreign_keys = ON;");
  }

  const photoRoot = join(dataDir, "job-photos", id);
  writeFiles(photoRoot, data.files.jobPhotos);
  const logoRoot = join(dataDir, "business-logos");
  mkdirSync(logoRoot, { recursive: true });
  const logoPath = join(logoRoot, id + ".img");
  if (logoBytes) writeFileSync(logoPath, logoBytes, { mode: 0o600 });
  else rmSync(logoPath, { force: true });

  const integrity = db.prepare("PRAGMA foreign_key_check").all();
  if (integrity.length) throw new Error("Restore completed but database relationship verification failed.");
  return { restored: true, tables: TABLES.length, photos: data.files.jobPhotos.length, logoRestored: Boolean(logoBytes) };
}

export function deleteAccountBackup(backupDir, backupId) {
  const id = basename(String(backupId || ""));
  if (id !== backupId || !/^bizzibuddi-[a-zA-Z0-9T_.-]+-[a-f0-9-]+\.bbbackup\.gz$/.test(id)) throw new Error("Invalid backup file.");
  const path = join(backupDir, id);
  if (!existsSync(path)) throw new Error("Backup could not be found.");
  rmSync(path);
}
