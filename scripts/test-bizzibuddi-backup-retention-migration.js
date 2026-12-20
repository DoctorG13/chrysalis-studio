
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { DatabaseSync } from "node:sqlite";

const projectRoot = fileURLToPath(new URL("../", import.meta.url));
const migrationFile = `${projectRoot}server/index.js`;
const source = readFileSync(migrationFile, "utf8");

const migrationMatch = source.match(
  /\{\s*version:\s*42,\s*name:\s*"[^"]+",\s*sql:\s*`([\s\S]*?)`\s*,?\s*\}/
);

assert.ok(migrationMatch, "Migration 42 SQL must exist in server/index.js.");

const migrationSql = migrationMatch[1];
const db = new DatabaseSync(":memory:");

try {
  db.exec(`
    CREATE TABLE bizzibuddi_backup_executions (
      id TEXT PRIMARY KEY,
      user_id TEXT NOT NULL,
      completed_at TEXT,
      backup_id TEXT
    );

    INSERT INTO bizzibuddi_backup_executions (
      id,
      user_id,
      completed_at,
      backup_id
    )
    VALUES (
      'execution-existing',
      'account-a',
      '2026-12-01T00:00:00.000Z',
      'existing-backup.bbbackup.gz'
    );
  `);

  db.exec(migrationSql);

  const existing = db.prepare(`
    SELECT *
    FROM bizzibuddi_backup_executions
    WHERE id = ?
  `).get("execution-existing");

  assert.equal(existing.user_id, "account-a");
  assert.equal(existing.backup_id, "existing-backup.bbbackup.gz");
  assert.equal(existing.retention_status, "active");
  assert.equal(existing.retention_attempted_at, null);
  assert.equal(existing.retention_error, null);
  assert.equal(existing.backup_deleted_at, null);

  const updateStatus = db.prepare(`
    UPDATE bizzibuddi_backup_executions
    SET retention_status = ?
    WHERE id = ?
  `);

  for (const status of [
    "active",
    "cloud_deleted",
    "deleted",
    "failed",
  ]) {
    updateStatus.run(status, "execution-existing");

    const result = db.prepare(`
      SELECT retention_status
      FROM bizzibuddi_backup_executions
      WHERE id = ?
    `).get("execution-existing");

    assert.equal(result.retention_status, status);
  }

  assert.throws(() => {
    updateStatus.run("invalid_status", "execution-existing");
  });

  const index = db.prepare(`
    SELECT name
    FROM sqlite_master
    WHERE type = 'index'
      AND name = 'idx_bizzibuddi_backup_executions_retention'
  `).get();

  assert.ok(index, "Retention index must be created.");

  console.log("PASS: Migration 42 SQL found in server/index.js.");
  console.log("PASS: Existing execution records are preserved.");
  console.log("PASS: Existing records receive the active default.");
  console.log("PASS: Retention tracking fields default to NULL.");
  console.log("PASS: All four permitted retention statuses accepted.");
  console.log("PASS: Invalid retention status rejected.");
  console.log("PASS: Retention index created.");
  console.log("\nBizziBuddi backup retention migration tests passed.");
} finally {
  db.close();
}
