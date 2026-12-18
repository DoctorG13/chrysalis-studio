
import { gzipSync, gunzipSync } from "node:zlib";
import { createHash, randomUUID } from "node:crypto";
import { existsSync, lstatSync, mkdirSync, readFileSync, readdirSync, renameSync, rmSync, statSync, writeFileSync } from "node:fs";
import { basename, join } from "node:path";

const OPTIONAL_TABLES = new Set(["bizzibuddi_legacy_archive", "bizzibuddi_legacy_metadata"]);
const TABLES = ["bizzibuddi_people","bizzibuddi_jobs","bizzibuddi_calendar","bizzibuddi_invoices","bizzibuddi_payments","bizzibuddi_automation_events","bizzibuddi_production","bizzibuddi_measurements","bizzibuddi_production_task_templates","bizzibuddi_production_time_entries","bizzibuddi_expenses","bizzibuddi_custom_field_definitions","bizzibuddi_custom_field_values","bizzibuddi_job_payments","bizzibuddi_quotes","bizzibuddi_invoice_line_items","bizzibuddi_document_profile_history","bizzibuddi_legacy_archive","bizzibuddi_legacy_metadata","bizzibuddi_job_photos"];
const WORKSPACE_FIELDS = ["name","business_type","terminology_json","business_phone","business_email","business_address","business_website","default_hourly_rate_cents","default_charge_out_hourly_rate_cents","tax_registered","tax_label","tax_rate_basis_points","tax_registration_number","payment_bank_account_name","payment_bank_bsb","payment_bank_account_number","payment_payid","payment_instructions","payment_methods_json","accent_color","appearance_mode","status_colours_json"];
const FORMAT = "bizzibuddi-account-backup";
const MAX_BACKUP_BYTES = 512 * 1024 * 1024;
const MAX_PHOTO_BYTES = 10 * 1024 * 1024;

function tableExists(db, table) {
  return Boolean(db.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = ?").get(table));
}

function safeUserId(value) {
  const id = String(value || "");
  if (!/^[a-zA-Z0-9_-]+$/.test(id)) throw new Error("Invalid account identifier.");
  return id;
}
function validId(value) {
  const id = basename(String(value || ""));
  if (id !== value || !/^bizzibuddi-[a-zA-Z0-9T_.-]+-[a-f0-9-]+\.bbbackup\.gz$/.test(id)) throw new Error("Invalid backup file.");
  return id;
}
function assertDirectory(path) {
  if (!existsSync(path)) return;
  const stat = lstatSync(path);
  if (!stat.isDirectory() || stat.isSymbolicLink()) throw new Error("Backup contains an unsafe directory.");
}
function collectFiles(root, photoRows) {
  const files = [];
  for (const row of photoRows) {
    const jobId = String(row.job_id || "");
    const storageName = String(row.storage_name || "");
    if (!/^[a-zA-Z0-9_-]+$/.test(jobId) || !/^[a-f0-9-]+\.(png|jpg|webp)$/i.test(storageName)) {
      throw new Error("Job photo record contains an invalid storage path.");
    }
    const filePath = join(root, jobId, storageName);
    if (!existsSync(filePath) || !lstatSync(filePath).isFile()) throw new Error("A job photo file is missing; backup was not created.");
    const bytes = readFileSync(filePath);
    if (bytes.length > MAX_PHOTO_BYTES || bytes.length !== Number(row.file_size)) throw new Error("A job photo file does not match its database record.");
    files.push({ path: jobId + "/" + storageName, data: bytes.toString("base64") });
  }
  return files;
}
function decodeFiles(files, photoRows) {
  if (!Array.isArray(files)) throw new Error("Backup photo data is invalid.");
  const decoded = new Map();
  let total = 0;
  for (const file of files) {
    const name = String(file?.path || "");
    const parts = name.split("/");
    if (parts.length !== 2 || !/^[a-zA-Z0-9_-]+$/.test(parts[0]) || !/^[a-f0-9-]+\.(png|jpg|webp)$/i.test(parts[1]) || name.includes("\\") || name.startsWith("/")) throw new Error("Backup contains an invalid job photo path.");
    const encoded = String(file?.data || "");
    const bytes = Buffer.from(encoded, "base64");
    if (!encoded || bytes.toString("base64") !== encoded || bytes.length > MAX_PHOTO_BYTES) throw new Error("Backup contains an invalid job photo.");
    total += bytes.length;
    if (total > MAX_BACKUP_BYTES || decoded.has(name)) throw new Error("Backup photo data is invalid or duplicated.");
    decoded.set(name, bytes);
  }
  for (const row of photoRows) {
    const bytes = decoded.get(String(row.job_id) + "/" + String(row.storage_name));
    if (!bytes || bytes.length !== Number(row.file_size)) throw new Error("Backup is missing a job photo or its file size does not match.");
  }
  if (decoded.size !== photoRows.length) throw new Error("Backup contains job photo files that do not match its records.");
  return decoded;
}
function loadPackage(directory, backupId) {
  const id = validId(backupId);
  const path = join(directory, id);
  if (!existsSync(path) || !lstatSync(path).isFile()) throw new Error("Backup could not be found.");
  const data = JSON.parse(gunzipSync(readFileSync(path), { maxOutputLength: MAX_BACKUP_BYTES }).toString("utf8"));
  if (data?.format !== FORMAT || data.version !== 1 || !data.tables || !data.workspaceConfig || !data.files) throw new Error("Unsupported or damaged backup file.");
  return data;
}
function validatePackage(db, userId, data) {
  const uid = safeUserId(userId);
  if (data.accountId !== uid) throw new Error("This backup belongs to a different account.");
  const workspace = db.prepare("SELECT id FROM workspaces WHERE owner_user_id = ?").get(uid);
  if (!workspace || workspace.id !== data.workspaceId) throw new Error("This backup does not match the current business workspace.");
  const restoreTables = [];
  for (const table of TABLES) {
    const included = Object.prototype.hasOwnProperty.call(data.tables, table);
    if (!included && OPTIONAL_TABLES.has(table)) continue;
    const rows = data.tables[table];
    if (!Array.isArray(rows)) throw new Error("Backup is missing required data: " + table + ".");
    if (!tableExists(db, table)) {
      if (OPTIONAL_TABLES.has(table) && rows.length === 0) continue;
      if (OPTIONAL_TABLES.has(table)) throw new Error("The destination database is missing legacy table " + table + " required by this backup.");
      throw new Error("The database is missing the required table: " + table + ".");
    }
    const columns = new Set(db.prepare('PRAGMA table_info("' + table + '")').all().map((column) => column.name));
    if (!columns.size) throw new Error("The database is missing the required table: " + table + ".");
    for (const row of rows) {
      if (!row || row.user_id !== uid) throw new Error("Backup contains records belonging to another account.");
      if (Object.keys(row).some((column) => !columns.has(column))) throw new Error("Backup schema mismatch in " + table + ".");
    }
    restoreTables.push(table);
  }
  const photoFiles = decodeFiles(data.files.jobPhotos, data.tables.bizzibuddi_job_photos);
  const logo = data.files.logo;
  const logoBytes = logo === null ? null : Buffer.from(String(logo), "base64");
  if (logo !== null && (!logo || logoBytes.toString("base64") !== logo || logoBytes.length > 3 * 1024 * 1024)) throw new Error("Backup logo data is invalid.");
  return { uid, workspace, photoFiles, logoBytes, restoreTables };
}
function writeStagedPhotos(directory, files) {
  mkdirSync(directory, { recursive: false, mode: 0o700 });
  for (const [relativePath, bytes] of files) {
    const parts = relativePath.split("/");
    const jobDirectory = join(directory, parts[0]);
    mkdirSync(jobDirectory, { recursive: true, mode: 0o700 });
    writeFileSync(join(jobDirectory, parts[1]), bytes, { flag: "wx", mode: 0o600 });
  }
}
function removeIfPresent(path) {
  if (existsSync(path)) rmSync(path, { recursive: true, force: true });
}
function swapPath(target, staged, previous, stagedExists) {
  const targetExists = existsSync(target);
  if (targetExists) {
    if (lstatSync(target).isSymbolicLink()) throw new Error("Cannot restore over an unsafe file-system link.");
    renameSync(target, previous);
  }
  try {
    if (stagedExists) renameSync(staged, target);
  } catch (error) {
    if (targetExists && existsSync(previous)) renameSync(previous, target);
    throw error;
  }
  return { target, previous, targetExists, stagedExists };
}
function rollbackSwap(state) {
  if (!state) return;
  if (state.stagedExists) removeIfPresent(state.target);
  if (state.targetExists && existsSync(state.previous)) renameSync(state.previous, state.target);
}

export function createAccountBackup(db, userId, dataDirectory, backupDirectory, name = "", backupType = "manual") {
  const uid = safeUserId(userId);
  mkdirSync(backupDirectory, { recursive: true, mode: 0o700 });
  const workspace = db.prepare("SELECT * FROM workspaces WHERE owner_user_id = ?").get(uid);
  if (!workspace) throw new Error("Business workspace could not be found.");
  const tables = Object.fromEntries(TABLES.map((table) => {
    if (!tableExists(db, table)) {
      if (OPTIONAL_TABLES.has(table)) return [table, []];
      throw new Error("The database is missing the required table: " + table + ".");
    }
    return [table, db.prepare('SELECT * FROM "' + table + '" WHERE user_id = ?').all(uid)];
  }));
  const photoRows = tables.bizzibuddi_job_photos;
  const logoPath = join(dataDirectory, "business-logos", uid + ".img");
  const photosPath = join(dataDirectory, "job-photos", uid);
  const data = {
    format: FORMAT,
    version: 1,
    createdAt: new Date().toISOString(),
    name: String(name || "").trim().slice(0, 80),
    backupType: ["manual", "scheduled", "safety"].includes(backupType) ? backupType : "manual",
    accountId: uid,
    workspaceId: workspace.id,
    workspaceConfig: Object.fromEntries(WORKSPACE_FIELDS.filter((field) => Object.prototype.hasOwnProperty.call(workspace, field)).map((field) => [field, workspace[field]])),
    tables,
    files: { logo: existsSync(logoPath) ? readFileSync(logoPath).toString("base64") : null, jobPhotos: collectFiles(photosPath, photoRows) },
  };
  const compressed = gzipSync(Buffer.from(JSON.stringify(data)), { level: 6 });
  if (compressed.length > MAX_BACKUP_BYTES) throw new Error("The account backup exceeds the supported size.");
  const fileName = "bizzibuddi-" + new Date().toISOString().replace(/[:.]/g, "-") + "-" + randomUUID() + ".bbbackup.gz";
  writeFileSync(join(backupDirectory, fileName), compressed, { flag: "wx", mode: 0o600 });
  return { id: fileName, name: data.name, createdAt: data.createdAt, backupType: data.backupType, size: compressed.length, checksum: createHash("sha256").update(compressed).digest("hex") };
}
export function listAccountBackups(directory, userId) {
  if (!existsSync(directory)) return [];
  const uid = safeUserId(userId);
  return readdirSync(directory, { withFileTypes: true })
    .filter((entry) => entry.isFile() && /^bizzibuddi-[a-zA-Z0-9T_.-]+-[a-f0-9-]+\.bbbackup\.gz$/.test(entry.name))
    .flatMap((entry) => {
      try {
        const path = join(directory, entry.name);
        const stats = statSync(path);
        const data = JSON.parse(gunzipSync(readFileSync(path), { maxOutputLength: MAX_BACKUP_BYTES }).toString("utf8"));
        return data?.format === FORMAT && data.accountId === uid ? [{ id: entry.name, name: String(data.name || ""), createdAt: data.createdAt || stats.mtime.toISOString(), backupType: data.backupType || "manual", size: stats.size }] : [];
      } catch { return []; }
    })
    .sort((left, right) => right.createdAt.localeCompare(left.createdAt));
}
export function renameAccountBackup(directory, backupId, userId, name) {
  const id = validId(backupId);
  const data = loadPackage(directory, id);
  if (data.accountId !== safeUserId(userId)) throw new Error("Backup could not be found.");
  const cleanedName = String(name || "").trim();
  if (cleanedName.length > 80) throw new Error("Backup name must be 80 characters or fewer.");
  data.name = cleanedName;
  const path = join(directory, id);
  const temporary = path + "." + randomUUID() + ".tmp";
  try {
    writeFileSync(temporary, gzipSync(Buffer.from(JSON.stringify(data))), { flag: "wx", mode: 0o600 });
    renameSync(temporary, path);
  } finally { removeIfPresent(temporary); }
  return { id, name: cleanedName };
}
export function deleteAccountBackup(directory, backupId, userId) {
  const id = validId(backupId);
  const data = loadPackage(directory, id);
  if (data.accountId !== safeUserId(userId)) throw new Error("Backup could not be found.");
  rmSync(join(directory, id));
}
export function validateAccountBackup(db, userId, backupDirectory, backupId) {
  const data = loadPackage(backupDirectory, backupId);
  validatePackage(db, userId, data);
  return { id: validId(backupId), name: String(data.name || ""), createdAt: data.createdAt, backupType: data.backupType || "manual" };
}
export function restoreAccountBackup(db, userId, backupDirectory, dataDirectory, backupId) {
  const data = loadPackage(backupDirectory, backupId);
  const { uid, workspace, photoFiles, logoBytes, restoreTables } = validatePackage(db, userId, data);
  const photoParent = join(dataDirectory, "job-photos");
  const logoParent = join(dataDirectory, "business-logos");
  mkdirSync(photoParent, { recursive: true, mode: 0o700 });
  mkdirSync(logoParent, { recursive: true, mode: 0o700 });
  assertDirectory(photoParent);
  assertDirectory(logoParent);

  const operation = randomUUID();
  const photoTarget = join(photoParent, uid);
  const photoStage = join(photoParent, ".restore-" + uid + "-" + operation);
  const photoPrevious = join(photoParent, ".previous-" + uid + "-" + operation);
  const logoTarget = join(logoParent, uid + ".img");
  const logoStage = join(logoParent, "." + uid + "-" + operation + ".restore");
  const logoPrevious = join(logoParent, "." + uid + "-" + operation + ".previous");

  let photoSwap = null;
  let logoSwap = null;
  let transactionStarted = false;
  let committed = false;
  try {
    writeStagedPhotos(photoStage, photoFiles);
    if (logoBytes) writeFileSync(logoStage, logoBytes, { flag: "wx", mode: 0o600 });
    db.exec("PRAGMA foreign_keys = OFF; BEGIN IMMEDIATE;");
    transactionStarted = true;
    for (const table of [...restoreTables].reverse()) db.prepare('DELETE FROM "' + table + '" WHERE user_id = ?').run(uid);
    for (const table of restoreTables) {
      const rows = data.tables[table];
      if (!rows.length) continue;
      const columns = Object.keys(rows[0]);
      const statement = db.prepare('INSERT INTO "' + table + '" (' + columns.map((column) => '"' + column + '"').join(", ") + ') VALUES (' + columns.map(() => "?").join(", ") + ')');
      for (const row of rows) {
        if (Object.keys(row).length !== columns.length || Object.keys(row).some((column) => !columns.includes(column))) throw new Error("Backup rows have inconsistent columns in " + table + ".");
        statement.run(...columns.map((column) => row[column]));
      }
    }
    const workspaceColumns = new Set(db.prepare("PRAGMA table_info(workspaces)").all().map((column) => column.name));
    const fields = WORKSPACE_FIELDS.filter((field) => workspaceColumns.has(field) && Object.prototype.hasOwnProperty.call(data.workspaceConfig, field));
    if (fields.length) {
      const assignments = fields.map((field) => '"' + field + '" = ?').join(", ");
      db.prepare("UPDATE workspaces SET " + assignments + ", updated_at = ? WHERE id = ? AND owner_user_id = ?")
        .run(...fields.map((field) => data.workspaceConfig[field]), new Date().toISOString(), workspace.id, uid);
    }
    if (db.prepare("PRAGMA foreign_key_check").all().length) throw new Error("Backup restore failed database relationship verification.");

    photoSwap = swapPath(photoTarget, photoStage, photoPrevious, true);
    logoSwap = swapPath(logoTarget, logoStage, logoPrevious, Boolean(logoBytes));
    db.exec("COMMIT;");
    transactionStarted = false;
    committed = true;
  } catch (error) {
    if (transactionStarted) { try { db.exec("ROLLBACK;"); } catch {} }
    try {
      rollbackSwap(logoSwap);
      rollbackSwap(photoSwap);
    } catch (rollbackError) {
      throw new Error("Restore failed and file recovery needs attention: " + rollbackError.message, { cause: error });
    }
    throw error;
  } finally {
    try { db.exec("PRAGMA foreign_keys = ON;"); } catch {}
    removeIfPresent(photoStage);
    removeIfPresent(logoStage);
    if (committed) {
      removeIfPresent(photoPrevious);
      removeIfPresent(logoPrevious);
    }
  }
  return { restored: true, tables: restoreTables.length, photos: photoFiles.size, photosRestored: true, logoRestored: Boolean(logoBytes) };
}
