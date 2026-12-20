
import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import { gzipSync, gunzipSync } from "node:zlib";
import {
  mkdtempSync,
  mkdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
  existsSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { createAccountBackup } from "../server/bizzibuddi-account-backups.js";
import { processBackupRetention } from "../server/bizzibuddi-backup-retention.js";

const DAY_MS = 24 * 60 * 60 * 1000;
const USER_ID = "retention-test-account";
const NOW = new Date("2026-12-20T12:00:00.000Z");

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
  "bizzibuddi_legacy_archive",
  "bizzibuddi_legacy_metadata",
  "bizzibuddi_job_photos",
];

function createFixture() {
  const root = mkdtempSync(join(tmpdir(), "bizzibuddi-retention-test-"));
  const dataDirectory = join(root, "data");
  const backupDirectory = join(dataDirectory, "backups");

  mkdirSync(dataDirectory, { recursive: true });

  const db = new DatabaseSync(":memory:");

  db.exec(`
    CREATE TABLE workspaces (
      id TEXT PRIMARY KEY,
      owner_user_id TEXT UNIQUE,
      name TEXT
    );

    CREATE TABLE bizzibuddi_backup_schedules (
      id TEXT NOT NULL,
      user_id TEXT NOT NULL,
      retention_days INTEGER NOT NULL,
      minimum_restore_points INTEGER NOT NULL,
      PRIMARY KEY (id, user_id)
    );

    CREATE TABLE bizzibuddi_backup_executions (
      id TEXT PRIMARY KEY,
      schedule_id TEXT NOT NULL,
      user_id TEXT NOT NULL,
      occurrence_key TEXT NOT NULL,
      status TEXT NOT NULL,
      completed_at TEXT,
      backup_id TEXT,
      remote_object_name TEXT,
      retention_status TEXT NOT NULL DEFAULT 'active',
      retention_attempted_at TEXT,
      retention_error TEXT,
      backup_deleted_at TEXT,
      retention_days INTEGER,
      UNIQUE (schedule_id, occurrence_key)
    );
  `);

  db.prepare(`
    INSERT INTO workspaces (id, owner_user_id, name)
    VALUES (?, ?, ?)
  `).run("workspace-retention", USER_ID, "Retention Test");

  for (const table of TABLES) {
    if (table === "bizzibuddi_job_photos") {
      db.exec(`
        CREATE TABLE bizzibuddi_job_photos (
          id TEXT PRIMARY KEY,
          user_id TEXT NOT NULL,
          job_id TEXT NOT NULL,
          category TEXT NOT NULL,
          caption TEXT NOT NULL,
          storage_name TEXT NOT NULL,
          content_type TEXT NOT NULL,
          file_size INTEGER NOT NULL,
          created_at TEXT NOT NULL,
          updated_at TEXT NOT NULL
        )
      `);
    } else if (table === "bizzibuddi_legacy_archive") {
      db.exec(`
        CREATE TABLE bizzibuddi_legacy_archive (
          id TEXT PRIMARY KEY,
          user_id TEXT NOT NULL,
          source_table TEXT NOT NULL,
          source_id TEXT NOT NULL,
          raw_json TEXT NOT NULL,
          raw_sha256 TEXT NOT NULL,
          excluded_from_live INTEGER NOT NULL,
          exclusion_reason TEXT NOT NULL,
          archived_at TEXT NOT NULL
        )
      `);
    } else if (table === "bizzibuddi_legacy_metadata") {
      db.exec(`
        CREATE TABLE bizzibuddi_legacy_metadata (
          id TEXT PRIMARY KEY,
          user_id TEXT NOT NULL,
          entity_type TEXT NOT NULL,
          entity_id TEXT NOT NULL,
          source_table TEXT NOT NULL,
          source_id TEXT NOT NULL,
          metadata_json TEXT NOT NULL,
          created_at TEXT NOT NULL,
          updated_at TEXT NOT NULL
        )
      `);
    } else {
      db.exec(`
        CREATE TABLE "${table}" (
          id TEXT PRIMARY KEY,
          user_id TEXT NOT NULL,
          payload TEXT NOT NULL DEFAULT ''
        )
      `);
    }
  }

  return { root, db, dataDirectory, backupDirectory };
}

function createBackup(fixture, backupType, name) {
  return createAccountBackup(
    fixture.db,
    USER_ID,
    fixture.dataDirectory,
    fixture.backupDirectory,
    name,
    backupType,
  );
}

function ageBackup(fixture, backupId, ageDays) {
  const path = join(fixture.backupDirectory, backupId);
  const data = JSON.parse(
    gunzipSync(readFileSync(path)).toString("utf8"),
  );

  data.createdAt = new Date(
    NOW.getTime() - ageDays * DAY_MS,
  ).toISOString();

  writeFileSync(
    path,
    gzipSync(Buffer.from(JSON.stringify(data))),
  );
}

function addSchedule(fixture, options = {}) {
  const {
    id = "schedule-a",
    retentionDays = 1,
    minimumRestorePoints = 5,
  } = options;

  fixture.db.prepare(`
    INSERT INTO bizzibuddi_backup_schedules (
      id,
      user_id,
      retention_days,
      minimum_restore_points
    )
    VALUES (?, ?, ?, ?)
  `).run(id, USER_ID, retentionDays, minimumRestorePoints);

  return id;
}

function addExecution(fixture, scheduleId, backup, options = {}) {
  const {
    retentionDays = 1,
    retentionStatus = "active",
    attemptedAt = null,
    remoteObjectName = `accounts/${USER_ID}/${backup.id}.enc`,
  } = options;

  const occurrenceKey = `occurrence-${backup.id}`;

  fixture.db.prepare(`
    INSERT INTO bizzibuddi_backup_executions (
      id,
      schedule_id,
      user_id,
      occurrence_key,
      status,
      completed_at,
      backup_id,
      remote_object_name,
      retention_status,
      retention_attempted_at,
      retention_days
    )
    VALUES (?, ?, ?, ?, 'succeeded', ?, ?, ?, ?, ?, ?)
  `).run(
    `execution-${backup.id}`,
    scheduleId,
    USER_ID,
    occurrenceKey,
    NOW.toISOString(),
    backup.id,
    remoteObjectName,
    retentionStatus,
    attemptedAt,
    retentionDays,
  );
}

function getExecution(fixture, backupId) {
  return fixture.db.prepare(`
    SELECT *
    FROM bizzibuddi_backup_executions
    WHERE backup_id = ?
  `).get(backupId);
}

function createFailingUpdateDatabase(db, targetStatus) {
  let failureTriggered = false;

  return {
    prepare(sql) {
      const statement = db.prepare(sql);

      if (!/UPDATE\s+bizzibuddi_backup_executions/i.test(sql)) {
        return statement;
      }

      return {
        run(...args) {
          if (args[0] === targetStatus && !failureTriggered) {
            failureTriggered = true;
            throw new Error(
              `Simulated database update failure: ${targetStatus}`,
            );
          }

          return statement.run(...args);
        },

        all(...args) {
          return statement.all(...args);
        },

        get(...args) {
          return statement.get(...args);
        },
      };
    },
  };
}

function cleanup(fixture) {
  fixture.db.close();
  rmSync(fixture.root, { recursive: true, force: true });
}

async function testSuccessfulRetention() {
  const fixture = createFixture();

  try {
    const scheduleId = addSchedule(fixture, {
      minimumRestorePoints: 5,
    });

    const oldScheduledA = createBackup(
      fixture, "scheduled", "Old scheduled A",
    );
    const oldScheduledB = createBackup(
      fixture, "scheduled", "Old scheduled B",
    );
    const manual = createBackup(fixture, "manual", "Manual backup");
    const safety = createBackup(fixture, "safety", "Safety backup");
    const recent = createBackup(
      fixture, "scheduled", "Recent scheduled backup",
    );
    const extraManual = createBackup(
      fixture, "manual", "Extra manual backup",
    );
    const extraSafety = createBackup(
      fixture, "safety", "Extra safety backup",
    );

    ageBackup(fixture, oldScheduledA.id, 3);
    ageBackup(fixture, oldScheduledB.id, 3);
    ageBackup(fixture, recent.id, 0);

    addExecution(fixture, scheduleId, oldScheduledA);
    addExecution(fixture, scheduleId, oldScheduledB);
    addExecution(fixture, scheduleId, recent);

    let cloudCalls = 0;

    const result = await processBackupRetention(fixture.db, {
      backupDirectory: fixture.backupDirectory,
      now: NOW,
      deleteCloudBackup: async (userId, backupId) => {
        cloudCalls += 1;

        assert.equal(userId, USER_ID);

        return {
          deleted: true,
          alreadyMissing: false,
          objectName: `accounts/${USER_ID}/${backupId}.enc`,
        };
      },
    });

    assert.equal(result.accountsProcessed, 1);
    assert.equal(result.deleted, 2);
    assert.equal(result.cloudDeleted, 2);
    assert.equal(result.failed, 0);
    assert.equal(cloudCalls, 2);

    assert.equal(
      existsSync(join(fixture.backupDirectory, oldScheduledA.id)),
      false,
    );
    assert.equal(
      existsSync(join(fixture.backupDirectory, oldScheduledB.id)),
      false,
    );

    for (const backup of [manual, safety, recent, extraManual, extraSafety]) {
      assert.equal(
        existsSync(join(fixture.backupDirectory, backup.id)),
        true,
        `${backup.backupType} backup should remain`,
      );
    }

    assert.equal(
      getExecution(fixture, oldScheduledA.id).retention_status,
      "deleted",
    );

    assert.equal(
      getExecution(fixture, oldScheduledB.id).retention_status,
      "deleted",
    );

    assert.equal(
      getExecution(fixture, recent.id).retention_status,
      "active",
    );

    console.log("PASS: successful retention, backup types and restore-point minimum.");
  } finally {
    cleanup(fixture);
  }
}

async function testCloudDeletionFailure() {
  const fixture = createFixture();

  try {
    const scheduleId = addSchedule(fixture, {
      minimumRestorePoints: 5,
    });

    const expired = createBackup(
      fixture, "scheduled", "Expired scheduled backup",
    );

    ageBackup(fixture, expired.id, 3);
    addExecution(fixture, scheduleId, expired);

    for (let index = 0; index < 5; index += 1) {
      createBackup(fixture, "manual", `Protected backup ${index}`);
    }

    const failedResult = await processBackupRetention(fixture.db, {
      backupDirectory: fixture.backupDirectory,
      now: NOW,
      deleteCloudBackup: async () => {
        throw new Error("Simulated cloud deletion failure.");
      },
    });

    assert.equal(failedResult.failed, 1);
    assert.equal(
      existsSync(join(fixture.backupDirectory, expired.id)),
      true,
    );

    const failedExecution = getExecution(fixture, expired.id);

    assert.equal(failedExecution.retention_status, "failed");
    assert.match(failedExecution.retention_error, /Simulated cloud deletion failure/);

    const retryResult = await processBackupRetention(fixture.db, {
      backupDirectory: fixture.backupDirectory,
      now: new Date(NOW.getTime() + DAY_MS),
      deleteCloudBackup: async (userId, backupId) => ({
        deleted: true,
        alreadyMissing: false,
        objectName: `accounts/${userId}/${backupId}.enc`,
      }),
    });

    assert.equal(retryResult.deleted, 1);
    assert.equal(
      existsSync(join(fixture.backupDirectory, expired.id)),
      false,
    );
    assert.equal(
      getExecution(fixture, expired.id).retention_status,
      "deleted",
    );

    console.log("PASS: cloud deletion failure preserves local backup and retries.");
  } finally {
    cleanup(fixture);
  }
}

async function testLocalDeletionFailure() {
  const fixture = createFixture();

  try {
    const scheduleId = addSchedule(fixture, {
      minimumRestorePoints: 5,
    });

    const expired = createBackup(
      fixture, "scheduled", "Local deletion retry backup",
    );

    ageBackup(fixture, expired.id, 3);
    addExecution(fixture, scheduleId, expired);

    for (let index = 0; index < 5; index += 1) {
      createBackup(fixture, "manual", `Protected backup ${index}`);
    }

    let cloudCalls = 0;
    let localCalls = 0;

    const firstResult = await processBackupRetention(fixture.db, {
      backupDirectory: fixture.backupDirectory,
      now: NOW,

      deleteCloudBackup: async (userId, backupId) => {
        cloudCalls += 1;

        return {
          deleted: true,
          alreadyMissing: false,
          objectName: `accounts/${userId}/${backupId}.enc`,
        };
      },

      deleteLocalBackup: () => {
        localCalls += 1;
        throw new Error("Simulated local deletion failure.");
      },
    });

    assert.equal(firstResult.failed, 1);
    assert.equal(cloudCalls, 1);
    assert.equal(localCalls, 1);

    assert.equal(
      getExecution(fixture, expired.id).retention_status,
      "cloud_deleted",
    );

    assert.equal(
      existsSync(join(fixture.backupDirectory, expired.id)),
      true,
    );

    const retryResult = await processBackupRetention(fixture.db, {
      backupDirectory: fixture.backupDirectory,
      now: new Date(NOW.getTime() + DAY_MS),

      deleteCloudBackup: async () => {
        cloudCalls += 1;
        throw new Error("Cloud deletion must not run again.");
      },

      deleteLocalBackup: (directory, backupId) => {
        localCalls += 1;
        rmSync(join(directory, backupId));
      },
    });

    assert.equal(retryResult.deleted, 1);
    assert.equal(cloudCalls, 1);
    assert.equal(localCalls, 2);

    assert.equal(
      existsSync(join(fixture.backupDirectory, expired.id)),
      false,
    );

    assert.equal(
      getExecution(fixture, expired.id).retention_status,
      "deleted",
    );

    console.log("PASS: local deletion retry does not repeat cloud deletion.");
  } finally {
    cleanup(fixture);
  }
}

async function testCloudDeletionDatabaseFailure() {
  const fixture = createFixture();

  try {
    const scheduleId = addSchedule(fixture, {
      minimumRestorePoints: 5,
    });

    const expired = createBackup(
      fixture, "scheduled", "Cloud deletion database failure",
    );

    ageBackup(fixture, expired.id, 3);
    addExecution(fixture, scheduleId, expired);

    for (let index = 0; index < 5; index += 1) {
      createBackup(fixture, "manual", `Protected backup ${index}`);
    }

    let cloudCalls = 0;

    const failingDb = createFailingUpdateDatabase(
      fixture.db,
      "cloud_deleted",
    );

    const firstResult = await processBackupRetention(failingDb, {
      backupDirectory: fixture.backupDirectory,
      now: NOW,

      deleteCloudBackup: async (userId, backupId) => {
        cloudCalls += 1;

        return {
          deleted: true,
          alreadyMissing: false,
          objectName: `accounts/${userId}/${backupId}.enc`,
        };
      },
    });

    assert.equal(firstResult.failed, 1);
    assert.equal(firstResult.cloudDeleted, 1);
    assert.equal(cloudCalls, 1);

    assert.equal(
      getExecution(fixture, expired.id).retention_status,
      "cloud_deleted",
    );

    assert.equal(
      existsSync(join(fixture.backupDirectory, expired.id)),
      true,
    );

    const retryResult = await processBackupRetention(fixture.db, {
      backupDirectory: fixture.backupDirectory,
      now: new Date(NOW.getTime() + DAY_MS),

      deleteCloudBackup: async () => {
        cloudCalls += 1;
        throw new Error("Cloud deletion must not run again.");
      },
    });

    assert.equal(retryResult.deleted, 1);
    assert.equal(cloudCalls, 1);

    assert.equal(
      existsSync(join(fixture.backupDirectory, expired.id)),
      false,
    );

    assert.equal(
      getExecution(fixture, expired.id).retention_status,
      "deleted",
    );

    console.log(
      "PASS: cloud deletion database failure does not repeat cloud deletion.",
    );
  } finally {
    cleanup(fixture);
  }
}

async function testLocalDeletionDatabaseFailure() {
  const fixture = createFixture();

  try {
    const scheduleId = addSchedule(fixture, {
      minimumRestorePoints: 5,
    });

    const expired = createBackup(
      fixture, "scheduled", "Local deletion database failure",
    );

    ageBackup(fixture, expired.id, 3);
    addExecution(fixture, scheduleId, expired);

    for (let index = 0; index < 5; index += 1) {
      createBackup(fixture, "manual", `Protected backup ${index}`);
    }

    let cloudCalls = 0;
    let localCalls = 0;

    const failingDb = createFailingUpdateDatabase(
      fixture.db,
      "deleted",
    );

    const firstResult = await processBackupRetention(failingDb, {
      backupDirectory: fixture.backupDirectory,
      now: NOW,

      deleteCloudBackup: async (userId, backupId) => {
        cloudCalls += 1;

        return {
          deleted: true,
          alreadyMissing: false,
          objectName: `accounts/${userId}/${backupId}.enc`,
        };
      },

      deleteLocalBackup: (directory, backupId) => {
        localCalls += 1;
        rmSync(join(directory, backupId));
      },
    });

    assert.equal(firstResult.failed, 1);
    assert.equal(cloudCalls, 1);
    assert.equal(localCalls, 1);

    assert.equal(
      existsSync(join(fixture.backupDirectory, expired.id)),
      false,
    );

    assert.equal(
      getExecution(fixture, expired.id).retention_status,
      "cloud_deleted",
    );

    const retryResult = await processBackupRetention(fixture.db, {
      backupDirectory: fixture.backupDirectory,
      now: new Date(NOW.getTime() + DAY_MS),

      deleteCloudBackup: async () => {
        cloudCalls += 1;
        throw new Error("Cloud deletion must not run again.");
      },

      deleteLocalBackup: () => {
        localCalls += 1;
        throw new Error("Local deletion must not run again.");
      },
    });

    assert.equal(retryResult.deleted, 1);
    assert.equal(cloudCalls, 1);
    assert.equal(localCalls, 1);

    assert.equal(
      getExecution(fixture, expired.id).retention_status,
      "deleted",
    );

    console.log(
      "PASS: missing local backup is reconciled after database update failure.",
    );
  } finally {
    cleanup(fixture);
  }
}

async function run() {
  await testSuccessfulRetention();
  await testCloudDeletionFailure();
    await testLocalDeletionFailure();
  await testCloudDeletionDatabaseFailure();
  await testLocalDeletionDatabaseFailure();

  console.log("All BizziBuddi backup retention tests passed.");
}

run().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
