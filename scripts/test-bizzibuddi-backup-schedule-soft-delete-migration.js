
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { DatabaseSync } from "node:sqlite";

const projectRoot = fileURLToPath(new URL("../", import.meta.url));
const migrationFile = `${projectRoot}server/index.js`;
const source = readFileSync(migrationFile, "utf8");

const migrationMatch = source.match(
  /\{\s*version:\s*44,\s*name:\s*"bizzibuddi-backup-schedule-soft-delete",\s*sql:\s*`([\s\S]*?)`\s*,?\s*\}/
);

assert.ok(migrationMatch, "Migration 44 SQL must exist in server/index.js.");

const migrationSql = migrationMatch[1];
const db = new DatabaseSync(":memory:");

try {
  db.exec(`
    CREATE TABLE bizzibuddi_backup_schedules (
      id TEXT NOT NULL,
      user_id TEXT NOT NULL,
      enabled INTEGER NOT NULL DEFAULT 1,
      status TEXT NOT NULL DEFAULT 'active',
      next_run_at TEXT,
      PRIMARY KEY (id, user_id)
    );

    CREATE TABLE bizzibuddi_backup_executions (
      id TEXT PRIMARY KEY,
      schedule_id TEXT NOT NULL,
      user_id TEXT NOT NULL,
      backup_id TEXT
    );

    INSERT INTO bizzibuddi_backup_schedules (
      id, user_id, enabled, status, next_run_at
    )
    VALUES
      ('schedule-a', 'account-a', 1, 'active', '2026-12-22T02:00:00.000Z'),
      ('schedule-b', 'account-b', 0, 'paused', NULL);

    INSERT INTO bizzibuddi_backup_executions (
      id, schedule_id, user_id, backup_id
    )
    VALUES
      ('execution-a1', 'schedule-a', 'account-a', 'backup-a1');
  `);

  db.exec(migrationSql);

  const columns = db.prepare(`
    PRAGMA table_info(bizzibuddi_backup_schedules)
  `).all();

  const deletedAtColumn = columns.find(
    (column) => column.name === "deleted_at"
  );

  assert.ok(deletedAtColumn, "deleted_at column must be created.");

  const schedules = db.prepare(`
    SELECT id, user_id, enabled, status, next_run_at, deleted_at
    FROM bizzibuddi_backup_schedules
    ORDER BY id
  `).all();

  assert.equal(schedules.length, 2);
  assert.equal(schedules[0].deleted_at, null);
  assert.equal(schedules[1].deleted_at, null);
  assert.equal(schedules[0].enabled, 1);
  assert.equal(schedules[0].next_run_at, "2026-12-22T02:00:00.000Z");

  const indexes = db.prepare(`
    PRAGMA index_list(bizzibuddi_backup_schedules)
  `).all();

  const activeIndex = indexes.find(
    (index) => index.name === "idx_bizzibuddi_backup_schedules_active"
  );

  assert.ok(activeIndex, "Active schedule index must be created.");
  assert.equal(activeIndex.partial, 1, "Active schedule index must be partial.");

  const execution = db.prepare(`
    SELECT id, backup_id
    FROM bizzibuddi_backup_executions
    WHERE id = ?
  `).get("execution-a1");

  assert.ok(execution, "Existing execution history must be preserved.");
  assert.equal(execution.backup_id, "backup-a1");

  console.log("PASS: Migration 44 SQL found in server/index.js.");
  console.log("PASS: deleted_at column created.");
  console.log("PASS: Existing schedules remain intact and active.");
  console.log("PASS: Existing schedules default to deleted_at NULL.");
  console.log("PASS: Partial active-schedule index created.");
  console.log("PASS: Existing backup execution history is preserved.");

  console.log("\nBizziBuddi backup schedule soft-delete migration tests passed.");
} finally {
  db.close();
}
