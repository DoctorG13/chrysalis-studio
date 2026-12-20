
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { DatabaseSync } from "node:sqlite";

const projectRoot = fileURLToPath(new URL("../", import.meta.url));
const migrationFile = `${projectRoot}server/index.js`;
const source = readFileSync(migrationFile, "utf8");

const migrationMatch = source.match(
  /\{\s*version:\s*43,\s*name:\s*"[^"]+",\s*sql:\s*`([\s\S]*?)`\s*,?\s*\}/
);

assert.ok(migrationMatch, "Migration 43 SQL must exist in server/index.js.");

const migrationSql = migrationMatch[1];
const db = new DatabaseSync(":memory:");

try {
  db.exec(`
    CREATE TABLE bizzibuddi_backup_schedules (
      id TEXT NOT NULL,
      user_id TEXT NOT NULL,
      retention_days INTEGER NOT NULL,
      PRIMARY KEY (id, user_id)
    );

    CREATE TABLE bizzibuddi_backup_executions (
      id TEXT PRIMARY KEY,
      schedule_id TEXT NOT NULL,
      user_id TEXT NOT NULL,
      backup_id TEXT
    );

    INSERT INTO bizzibuddi_backup_schedules (
      id, user_id, retention_days
    )
    VALUES
      ('schedule-a', 'account-a', 30),
      ('schedule-b', 'account-a', 90),
      ('schedule-a', 'account-b', 180);

    INSERT INTO bizzibuddi_backup_executions (
      id, schedule_id, user_id, backup_id
    )
    VALUES
      ('execution-a1', 'schedule-a', 'account-a', 'backup-a1'),
      ('execution-a2', 'schedule-b', 'account-a', 'backup-a2'),
      ('execution-b1', 'schedule-a', 'account-b', 'backup-b1'),
      ('execution-orphan', 'missing-schedule', 'account-a', 'backup-orphan');
  `);

  db.exec(migrationSql);

  const executions = db.prepare(`
    SELECT id, retention_days
    FROM bizzibuddi_backup_executions
    ORDER BY id
  `).all();

  const retentionByExecution = Object.fromEntries(
    executions.map((execution) => [
      execution.id,
      execution.retention_days,
    ])
  );

  assert.equal(retentionByExecution["execution-a1"], 30);
  assert.equal(retentionByExecution["execution-a2"], 90);
  assert.equal(retentionByExecution["execution-b1"], 180);
  assert.equal(retentionByExecution["execution-orphan"], null);

  const column = db.prepare(`
    PRAGMA table_info(bizzibuddi_backup_executions)
  `).all().find((item) => item.name === "retention_days");

  assert.ok(column, "Retention days column must be created.");

  console.log("PASS: Migration 43 SQL found in server/index.js.");
  console.log("PASS: Retention days column created.");
  console.log("PASS: Existing executions inherit their schedule retention.");
  console.log("PASS: Different schedules retain different values.");
  console.log("PASS: Account-scoped schedule matching works.");
  console.log("PASS: Unmatched executions remain NULL.");

  console.log("\nBizziBuddi backup retention snapshot migration tests passed.");
} finally {
  db.close();
}
