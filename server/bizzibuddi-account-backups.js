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

export function listAccountBackups(backupDir, userId) {
  if (!existsSync(backupDir)) return [];
  const id = safeUserId(userId);
  return readdirSync(backupDir, { withFileTypes: true })
    .filter((entry) => entry.isFile() && /^bizzibuddi-[a-zA-Z0-9T_.-]+-[a-f0-9-]+\\.bbbackup\\.gz$/.test(entry.name))
    .flatMap((entry) => {
      try {
        const file = join(backupDir, entry.name);
        const stat = statSync(file);
        const data = JSON.parse(gunzipSync(readFileSync(file), { maxOutputLength: 512 * 1024 * 1024 }).toString("utf8"));
        if (data?.format !== "bizzibuddi-account-backup" || data.accountId !== id) return [];
        return [{ id: entry.name, name: String(data.name || ""), createdAt: data.createdAt || stat.mtime.toISOString(), backupType: data.backupType || "manual", size: stat.size }];
      } catch {
        return [];
      }
    }).sort((a, b) => b.createdAt.localeCompare(a.createdAt));
}

