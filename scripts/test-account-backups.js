
import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import { gzipSync, gunzipSync } from "node:zlib";
import { mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  createAccountBackup,
  listAccountBackups,
  restoreAccountBackup,
  validateAccountBackup,
} from "../server/bizzibuddi-account-backups.js";

const tables = [
  "bizzibuddi_people","bizzibuddi_jobs","bizzibuddi_calendar","bizzibuddi_invoices",
  "bizzibuddi_payments","bizzibuddi_automation_events","bizzibuddi_production",
  "bizzibuddi_measurements","bizzibuddi_production_task_templates",
  "bizzibuddi_production_time_entries","bizzibuddi_expenses",
  "bizzibuddi_custom_field_definitions","bizzibuddi_custom_field_values",
  "bizzibuddi_job_payments","bizzibuddi_quotes","bizzibuddi_invoice_line_items",
  "bizzibuddi_document_profile_history","bizzibuddi_legacy_archive","bizzibuddi_legacy_metadata","bizzibuddi_job_photos",
];

const root = mkdtempSync(join(tmpdir(), "bizzibuddi-account-backups-"));
const dataDirectory = join(root, "data");
const backupDirectory = join(dataDirectory, "backups");
const db = new DatabaseSync(":memory:");
const accountA = "account-a";
const accountB = "account-b";
const photoId = "11111111-1111-4111-8111-111111111111";
const photoName = photoId + ".png";
const photoBytes = Buffer.from("account-a-photo-original");
const logoBytes = Buffer.from("account-a-logo-original");

function insertRow(table, id, userId, payload) {
  if (table === "bizzibuddi_job_photos") {
    db.prepare("INSERT INTO bizzibuddi_job_photos (id,user_id,job_id,category,caption,storage_name,content_type,file_size,created_at,updated_at) VALUES (?,?,?,?,?,?,?,?,?,?)")
      .run(id, userId, "job-a", "Before", "Original photo", photoName, "image/png", photoBytes.length, "2026-12-01T00:00:00.000Z", "2026-12-01T00:00:00.000Z");
    return;
  }
  if (table === "bizzibuddi_legacy_archive") {
    db.prepare("INSERT INTO bizzibuddi_legacy_archive (id,user_id,source_table,source_id,raw_json,raw_sha256,excluded_from_live,exclusion_reason,archived_at) VALUES (?,?,?,?,?,?,?,?,?)")
      .run(id, userId, "clients", "legacy-client-1", payload, "sha256-" + id, 0, "", "2026-12-01T00:00:00.000Z");
    return;
  }
  if (table === "bizzibuddi_legacy_metadata") {
    db.prepare("INSERT INTO bizzibuddi_legacy_metadata (id,user_id,entity_type,entity_id,source_table,source_id,metadata_json,created_at,updated_at) VALUES (?,?,?,?,?,?,?,?,?)")
      .run(id, userId, "person", "legacy-client-1", "clients", "legacy-client-1", payload, "2026-12-01T00:00:00.000Z", "2026-12-01T00:00:00.000Z");
    return;
  }
  db.prepare('INSERT INTO "' + table + '" (id,user_id,payload) VALUES (?,?,?)').run(id, userId, payload);
}

function createLegacyArchiveTable() {
  db.exec("CREATE TABLE bizzibuddi_legacy_archive (id TEXT PRIMARY KEY,user_id TEXT NOT NULL,source_table TEXT NOT NULL,source_id TEXT NOT NULL,raw_json TEXT NOT NULL,raw_sha256 TEXT NOT NULL,excluded_from_live INTEGER NOT NULL,exclusion_reason TEXT NOT NULL,archived_at TEXT NOT NULL)");
}

function createLegacyMetadataTable() {
  db.exec("CREATE TABLE bizzibuddi_legacy_metadata (id TEXT PRIMARY KEY,user_id TEXT NOT NULL,entity_type TEXT NOT NULL,entity_id TEXT NOT NULL,source_table TEXT NOT NULL,source_id TEXT NOT NULL,metadata_json TEXT NOT NULL,created_at TEXT NOT NULL,updated_at TEXT NOT NULL)");
}

try {
  db.exec("CREATE TABLE workspaces (id TEXT PRIMARY KEY, owner_user_id TEXT UNIQUE, name TEXT, business_type TEXT, terminology_json TEXT, business_phone TEXT, business_email TEXT, business_address TEXT, business_website TEXT, default_hourly_rate_cents INTEGER, default_charge_out_hourly_rate_cents INTEGER, tax_registered INTEGER, tax_label TEXT, tax_rate_basis_points INTEGER, tax_registration_number TEXT, payment_bank_account_name TEXT, payment_bank_bsb TEXT, payment_bank_account_number TEXT, payment_payid TEXT, payment_instructions TEXT, payment_methods_json TEXT, accent_color TEXT, appearance_mode TEXT, status_colours_json TEXT, updated_at TEXT)");
  db.prepare("INSERT INTO workspaces (id,owner_user_id,name,status_colours_json,updated_at) VALUES (?,?,?,?,?)")
    .run("workspace-a", accountA, "Original business", '{"appointment":"#123456"}', "2026-12-01T00:00:00.000Z");
  db.prepare("INSERT INTO workspaces (id,owner_user_id,name,status_colours_json,updated_at) VALUES (?,?,?,?,?)")
    .run("workspace-b", accountB, "Other business", '{"appointment":"#abcdef"}', "2026-12-01T00:00:00.000Z");

  for (const table of tables) {
    if (table === "bizzibuddi_job_photos") {
      db.exec("CREATE TABLE bizzibuddi_job_photos (id TEXT PRIMARY KEY,user_id TEXT NOT NULL,job_id TEXT NOT NULL,category TEXT NOT NULL,caption TEXT NOT NULL,storage_name TEXT NOT NULL,content_type TEXT NOT NULL,file_size INTEGER NOT NULL,created_at TEXT NOT NULL,updated_at TEXT NOT NULL)");
    } else if (table === "bizzibuddi_legacy_archive") {
      createLegacyArchiveTable();
    } else if (table === "bizzibuddi_legacy_metadata") {
      createLegacyMetadataTable();
    } else {
      db.exec('CREATE TABLE "' + table + '" (id TEXT PRIMARY KEY,user_id TEXT NOT NULL,payload TEXT NOT NULL DEFAULT \'\')');
    }
  }

  insertRow("bizzibuddi_people", "person-a", accountA, "original");
  insertRow("bizzibuddi_jobs", "job-a-row", accountA, "original");
  insertRow("bizzibuddi_jobs", "job-b-row", accountB, "must-survive");
  insertRow("bizzibuddi_legacy_archive", "archive-a", accountA, "legacy archive original");
  insertRow("bizzibuddi_legacy_archive", "archive-b", accountB, "other account archive");
  insertRow("bizzibuddi_legacy_metadata", "metadata-a", accountA, "legacy metadata original");
  insertRow("bizzibuddi_legacy_metadata", "metadata-b", accountB, "other account metadata");
  insertRow("bizzibuddi_job_photos", photoId, accountA, "");

  const photoPath = join(dataDirectory, "job-photos", accountA, "job-a", photoName);
  const logoPath = join(dataDirectory, "business-logos", accountA + ".img");
  mkdirSync(join(dataDirectory, "job-photos", accountA, "job-a"), { recursive: true });
  mkdirSync(join(dataDirectory, "business-logos"), { recursive: true });
  writeFileSync(photoPath, photoBytes);
  writeFileSync(logoPath, logoBytes);

  // Standard backup, validation, account isolation and restore coverage.
  const backup = createAccountBackup(db, accountA, dataDirectory, backupDirectory, "Acceptance test", "manual");
  assert.equal(listAccountBackups(backupDirectory, accountA).length, 1);
  assert.equal(listAccountBackups(backupDirectory, accountB).length, 0);
  assert.equal(validateAccountBackup(db, accountA, backupDirectory, backup.id).id, backup.id);
  assert.throws(() => validateAccountBackup(db, accountB, backupDirectory, backup.id), /different account/);

  db.prepare("UPDATE workspaces SET name = ?, status_colours_json = ? WHERE owner_user_id = ?")
    .run("Changed business", '{"appointment":"#654321"}', accountA);
  db.prepare("UPDATE bizzibuddi_people SET payload = ? WHERE id = ?").run("changed", "person-a");
  db.prepare("UPDATE bizzibuddi_legacy_archive SET raw_json = ? WHERE id = ?").run("legacy archive changed", "archive-a");
  db.prepare("UPDATE bizzibuddi_legacy_metadata SET metadata_json = ? WHERE id = ?").run("legacy metadata changed", "metadata-a");
  insertRow("bizzibuddi_jobs", "new-job-row", accountA, "new data");
  writeFileSync(photoPath, Buffer.from("changed-photo"));
  writeFileSync(logoPath, Buffer.from("changed-logo"));

  const failingDatabase = {
    prepare: (...args) => db.prepare(...args),
    exec: (statement) => {
      if (statement === "COMMIT;") throw new Error("Simulated commit failure for rollback coverage.");
      return db.exec(statement);
    },
  };
  assert.throws(
    () => restoreAccountBackup(failingDatabase, accountA, backupDirectory, dataDirectory, backup.id),
    /Simulated commit failure/,
  );
  assert.equal(db.prepare("SELECT name FROM workspaces WHERE owner_user_id = ?").get(accountA).name, "Changed business");
  assert.equal(db.prepare("SELECT payload FROM bizzibuddi_people WHERE id = ?").get("person-a").payload, "changed");
  assert.deepEqual(readFileSync(photoPath), Buffer.from("changed-photo"));
  assert.deepEqual(readFileSync(logoPath), Buffer.from("changed-logo"));

  const restored = restoreAccountBackup(db, accountA, backupDirectory, dataDirectory, backup.id);
  assert.equal(restored.restored, true);
  assert.equal(restored.photosRestored, true);
  assert.equal(restored.logoRestored, true);
  assert.equal(db.prepare("SELECT name FROM workspaces WHERE owner_user_id = ?").get(accountA).name, "Original business");
  assert.equal(db.prepare("SELECT status_colours_json FROM workspaces WHERE owner_user_id = ?").get(accountA).status_colours_json, '{"appointment":"#123456"}');
  assert.equal(db.prepare("SELECT payload FROM bizzibuddi_people WHERE id = ?").get("person-a").payload, "original");
  assert.equal(db.prepare("SELECT raw_json FROM bizzibuddi_legacy_archive WHERE id = ?").get("archive-a").raw_json, "legacy archive original");
  assert.equal(db.prepare("SELECT metadata_json FROM bizzibuddi_legacy_metadata WHERE id = ?").get("metadata-a").metadata_json, "legacy metadata original");
  assert.equal(db.prepare("SELECT COUNT(*) AS count FROM bizzibuddi_legacy_archive WHERE user_id = ?").get(accountA).count, 1);
  assert.equal(db.prepare("SELECT COUNT(*) AS count FROM bizzibuddi_legacy_metadata WHERE user_id = ?").get(accountA).count, 1);
  assert.equal(db.prepare("SELECT raw_json FROM bizzibuddi_legacy_archive WHERE id = ?").get("archive-b").raw_json, "other account archive");
  assert.equal(db.prepare("SELECT metadata_json FROM bizzibuddi_legacy_metadata WHERE id = ?").get("metadata-b").metadata_json, "other account metadata");
  assert.equal(db.prepare("SELECT COUNT(*) AS count FROM bizzibuddi_jobs WHERE user_id = ?").get(accountA).count, 1);
  assert.equal(db.prepare("SELECT payload FROM bizzibuddi_jobs WHERE id = ?").get("job-b-row").payload, "must-survive");
  assert.deepEqual(readFileSync(photoPath), photoBytes);
  assert.deepEqual(readFileSync(logoPath), logoBytes);

  // A backup containing legacy rows must not restore if its required legacy table is absent.
  db.exec("DROP TABLE bizzibuddi_legacy_archive");
  assert.throws(
    () => validateAccountBackup(db, accountA, backupDirectory, backup.id),
    /missing legacy table bizzibuddi_legacy_archive/,
  );
  createLegacyArchiveTable();

  // Older backup compatibility: missing optional keys must preserve destination legacy records.
  insertRow("bizzibuddi_legacy_archive", "archive-preserve", accountA, "preserve this archive");
  insertRow("bizzibuddi_legacy_metadata", "metadata-preserve", accountA, "preserve this metadata");

  const backupPath = join(backupDirectory, backup.id);
  const oldPackage = JSON.parse(gunzipSync(readFileSync(backupPath)).toString("utf8"));
  delete oldPackage.tables.bizzibuddi_legacy_archive;
  delete oldPackage.tables.bizzibuddi_legacy_metadata;
  writeFileSync(backupPath, gzipSync(Buffer.from(JSON.stringify(oldPackage))));

  assert.equal(validateAccountBackup(db, accountA, backupDirectory, backup.id).id, backup.id);
  restoreAccountBackup(db, accountA, backupDirectory, dataDirectory, backup.id);
  assert.equal(db.prepare("SELECT raw_json FROM bizzibuddi_legacy_archive WHERE id = ?").get("archive-preserve").raw_json, "preserve this archive");
  assert.equal(db.prepare("SELECT metadata_json FROM bizzibuddi_legacy_metadata WHERE id = ?").get("metadata-preserve").metadata_json, "preserve this metadata");

  // Neither optional legacy table exists: backup, validation and restore must still work.
  db.exec("DROP TABLE bizzibuddi_legacy_archive");
  db.exec("DROP TABLE bizzibuddi_legacy_metadata");

  const noLegacyBackup = createAccountBackup(db, accountA, dataDirectory, backupDirectory, "No legacy tables");
  assert.equal(validateAccountBackup(db, accountA, backupDirectory, noLegacyBackup.id).id, noLegacyBackup.id);
  const noLegacyRestore = restoreAccountBackup(db, accountA, backupDirectory, dataDirectory, noLegacyBackup.id);
  assert.equal(noLegacyRestore.restored, true);

  // Only one optional legacy table exists: it must be backed up and restored normally.
  createLegacyArchiveTable();
  insertRow("bizzibuddi_legacy_archive", "archive-only", accountA, "archive table only");

  const oneLegacyBackup = createAccountBackup(db, accountA, dataDirectory, backupDirectory, "One legacy table");
  assert.equal(validateAccountBackup(db, accountA, backupDirectory, oneLegacyBackup.id).id, oneLegacyBackup.id);
  const oneLegacyRestore = restoreAccountBackup(db, accountA, backupDirectory, dataDirectory, oneLegacyBackup.id);
  assert.equal(oneLegacyRestore.restored, true);
  assert.equal(db.prepare("SELECT raw_json FROM bizzibuddi_legacy_archive WHERE id = ?").get("archive-only").raw_json, "archive table only");
  assert.equal(db.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'bizzibuddi_legacy_metadata'").get(), undefined);

  // Account B data must remain isolated throughout all scenarios.
  assert.equal(db.prepare("SELECT payload FROM bizzibuddi_jobs WHERE id = ?").get("job-b-row").payload, "must-survive");

  console.log("BizziBuddi account backup runtime tests passed.");
} finally {
  db.close();
  rmSync(root, { recursive: true, force: true });
}
