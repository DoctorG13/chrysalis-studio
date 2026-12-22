import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";

import {
  processDueBackupSchedules,
} from "../server/bizzibuddi-backup-scheduler.js";
import {
  getNextBackupOccurrence,
} from "../shared/bizzibuddiBackupSchedule.js";

const db = new DatabaseSync(":memory:");

const accountA = "account-a";
const accountB = "account-b";

const fixedNow = new Date("2026-12-19T02:00:00.000Z");

function createTestSchema() {
  db.exec(`
    PRAGMA foreign_keys = ON;

    CREATE TABLE users (
      id TEXT PRIMARY KEY
    );

    INSERT INTO users (id) VALUES
      ('${accountA}'),
      ('${accountB}');

    CREATE TABLE bizzibuddi_backup_schedules (
      id TEXT PRIMARY KEY,
      user_id TEXT NOT NULL,
      schedule_type TEXT NOT NULL,
      scheduled_at TEXT,
      weekday INTEGER,
      day_of_month INTEGER,
      time_of_day TEXT NOT NULL,
      timezone TEXT NOT NULL DEFAULT 'Australia/Brisbane',
      retention_days INTEGER NOT NULL DEFAULT 30,
      minimum_restore_points INTEGER NOT NULL DEFAULT 5,
      enabled INTEGER NOT NULL DEFAULT 1,
      status TEXT NOT NULL DEFAULT 'active',
      next_run_at TEXT,
      last_run_at TEXT,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL,
      deleted_at TEXT,
      UNIQUE (id, user_id),
      FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
    );

    CREATE TABLE bizzibuddi_backup_executions (
      id TEXT PRIMARY KEY,
      schedule_id TEXT NOT NULL,
      user_id TEXT NOT NULL,
      occurrence_key TEXT NOT NULL,
      status TEXT NOT NULL,
      attempt_count INTEGER NOT NULL DEFAULT 0,
      started_at TEXT,
      completed_at TEXT,
      backup_id TEXT,
      backup_checksum TEXT,
      local_backup_path TEXT,
      remote_object_name TEXT,
      retention_days INTEGER,
      error_message TEXT,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL,
      UNIQUE (schedule_id, occurrence_key),
      FOREIGN KEY (schedule_id, user_id)
        REFERENCES bizzibuddi_backup_schedules(id, user_id)
        ON DELETE RESTRICT,
      FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
    );

    CREATE TABLE bizzibuddi_backup_scheduler_lease (
      id INTEGER PRIMARY KEY CHECK (id = 1),
      owner_token TEXT,
      expires_at TEXT,
      updated_at TEXT NOT NULL
    );
  `);
}

function insertSchedule({
  id,
  userId = accountA,
  type = "daily",
  scheduledAt = null,
  time = "09:00",
  nextRunAt = "2026-12-19T01:00:00.000Z",
}) {
  db.prepare(`
    INSERT INTO bizzibuddi_backup_schedules (
      id,
      user_id,
      schedule_type,
      scheduled_at,
      time_of_day,
      timezone,
      next_run_at,
      created_at,
      updated_at
    )
    VALUES (?, ?, ?, ?, ?, 'Australia/Brisbane', ?, ?, ?)
  `).run(
    id,
    userId,
    type,
    scheduledAt,
    time,
    nextRunAt,
    fixedNow.toISOString(),
    fixedNow.toISOString()
  );
}

function createOptions(createBackup, now = fixedNow, uploadBackup = null) {
  return {
    dataDirectory: "test-data",
    backupDirectory: "test-backups",
    now,
    createBackup,
    uploadBackup,
  };
}

async function testSuccessfulDailyBackup() {
  insertSchedule({ id: "daily-success" });

  let backupCalls = 0;

  const result = await processDueBackupSchedules(
    db,
    createOptions((userId) => {
      backupCalls++;
      assert.equal(userId, accountA);

      return {
        id: "backup-daily-1",
        checksum: "test-checksum",
      };
    })
  );

  assert.equal(result.acquired, true);
  assert.equal(result.processed, 1);
  assert.equal(result.failed, 0);
  assert.equal(backupCalls, 1);

  const execution = db.prepare(`
    SELECT *
    FROM bizzibuddi_backup_executions
    WHERE schedule_id = 'daily-success'
  `).get();

  assert.equal(execution.status, "succeeded");
  assert.equal(execution.backup_id, "backup-daily-1");
  assert.equal(execution.backup_checksum, "test-checksum");
  assert.equal(execution.retention_days, 30);
  assert.equal(execution.attempt_count, 1);

  const schedule = db.prepare(`
    SELECT *
    FROM bizzibuddi_backup_schedules
    WHERE id = 'daily-success'
  `).get();

  assert.equal(schedule.status, "active");
  assert.ok(schedule.last_run_at);
  assert.ok(Date.parse(schedule.next_run_at) > fixedNow.getTime());
}

async function testSuccessfulOnceOffBackup() {
  insertSchedule({
    id: "once-success",
    type: "once",
    scheduledAt: "2026-12-19T11:00",
    time: "11:00",
  });

  const result = await processDueBackupSchedules(
    db,
    createOptions(() => ({ id: "backup-once-1" }))
  );

  assert.equal(result.processed, 1);

  const schedule = db.prepare(`
    SELECT *
    FROM bizzibuddi_backup_schedules
    WHERE id = 'once-success'
  `).get();

  assert.equal(schedule.enabled, 0);
  assert.equal(schedule.status, "completed");
  assert.equal(schedule.next_run_at, null);
}

async function testAccountIsolation() {
  insertSchedule({
    id: "account-b-schedule",
    userId: accountB,
  });

  const result = await processDueBackupSchedules(
    db,
    createOptions((userId) => {
      assert.equal(userId, accountB);
      return { id: "account-b-backup" };
    })
  );

  assert.equal(result.processed, 1);

  const execution = db.prepare(`
    SELECT user_id
    FROM bizzibuddi_backup_executions
    WHERE schedule_id = 'account-b-schedule'
  `).get();

  assert.equal(execution.user_id, accountB);
}

async function testFailedBackupIsRecorded() {
  insertSchedule({ id: "daily-failure" });

  const result = await processDueBackupSchedules(
    db,
    createOptions(() => {
      throw new Error("Simulated backup failure.");
    })
  );

  assert.equal(result.failed, 1);
  assert.equal(result.processed, 0);

  const execution = db.prepare(`
    SELECT *
    FROM bizzibuddi_backup_executions
    WHERE schedule_id = 'daily-failure'
  `).get();

  assert.equal(execution.status, "failed");
  assert.equal(execution.attempt_count, 1);
  assert.match(execution.error_message, /simulated backup failure/i);

  const schedule = db.prepare(`
    SELECT *
    FROM bizzibuddi_backup_schedules
    WHERE id = 'daily-failure'
  `).get();

  assert.equal(schedule.status, "active");
  assert.equal(schedule.enabled, 1);

  db.prepare(`
    UPDATE bizzibuddi_backup_schedules
    SET enabled = 0, status = 'paused'
    WHERE id = 'daily-failure'
  `).run();
}

async function testInterruptedExecutionRecovery() {
  insertSchedule({ id: "interrupted-backup" });

  const schedule = db.prepare(`
    SELECT *
    FROM bizzibuddi_backup_schedules
    WHERE id = 'interrupted-backup'
  `).get();

  const occurrence = getNextBackupOccurrence(
    {
      scheduleType: schedule.schedule_type,
      scheduledAt: schedule.scheduled_at,
      weekday: schedule.weekday,
      dayOfMonth: schedule.day_of_month,
      timeOfDay: schedule.time_of_day,
      timezone: schedule.timezone,
    },
    new Date(Date.parse(schedule.next_run_at) - 1)
  );

  db.prepare(`
    INSERT INTO bizzibuddi_backup_executions (
      id, schedule_id, user_id, occurrence_key,
      status, attempt_count, started_at,
      created_at, updated_at
    )
    VALUES (?, ?, ?, ?, 'running', 1, ?, ?, ?)
  `).run(
    "interrupted-execution",
    schedule.id,
    accountA,
    occurrence.occurrenceKey,
    "2026-12-18T00:00:00.000Z",
    fixedNow.toISOString(),
    fixedNow.toISOString()
  );

  let backupCalls = 0;

  const result = await processDueBackupSchedules(
    db,
    createOptions(() => {
      backupCalls++;
      return { id: "recovered-backup" };
    })
  );

  assert.equal(result.processed, 1);
  assert.equal(backupCalls, 1);

  const execution = db.prepare(`
    SELECT *
    FROM bizzibuddi_backup_executions
    WHERE id = 'interrupted-execution'
  `).get();

  assert.equal(execution.status, "succeeded");
  assert.equal(execution.attempt_count, 2);
  assert.equal(execution.backup_id, "recovered-backup");
}

async function testMaximumFailuresPauseSchedule() {
  insertSchedule({ id: "maximum-failures" });

  for (let attempt = 1; attempt <= 5; attempt++) {
    const result = await processDueBackupSchedules(
      db,
      createOptions(() => {
        throw new Error("Simulated repeated failure.");
      })
    );

    assert.equal(result.failed, 1);
  }

  const execution = db.prepare(`
    SELECT *
    FROM bizzibuddi_backup_executions
    WHERE schedule_id = 'maximum-failures'
  `).get();

  assert.equal(execution.status, "failed");
  assert.equal(execution.attempt_count, 5);

  const schedule = db.prepare(`
    SELECT *
    FROM bizzibuddi_backup_schedules
    WHERE id = 'maximum-failures'
  `).get();

  assert.equal(schedule.enabled, 0);
  assert.equal(schedule.status, "paused");
}

async function testDatabaseIntegrityFailurePreventsBackup() {
  insertSchedule({ id: "integrity-failure" });

  db.exec(`
    CREATE TABLE integrity_test_child (
      user_id TEXT NOT NULL,
      FOREIGN KEY (user_id) REFERENCES users(id)
    );

    PRAGMA foreign_keys = OFF;

    INSERT INTO integrity_test_child (user_id)
    VALUES ('missing-account');

    PRAGMA foreign_keys = ON;
  `);

  let backupCalls = 0;

  const result = await processDueBackupSchedules(
    db,
    createOptions(() => {
      backupCalls++;
      return { id: "must-not-be-created" };
    })
  );

  assert.equal(result.failed, 1);
  assert.equal(backupCalls, 0);

  const execution = db.prepare(`
    SELECT *
    FROM bizzibuddi_backup_executions
    WHERE schedule_id = 'integrity-failure'
  `).get();

  assert.equal(execution.status, "failed");
  assert.match(execution.error_message, /foreign-key check failed/i);

  db.exec("DROP TABLE integrity_test_child");
}

async function testExistingLeasePreventsProcessing() {
  insertSchedule({ id: "lease-protected" });
  db.prepare(`
    INSERT INTO bizzibuddi_backup_scheduler_lease (
      id,
      owner_token,
      expires_at,
      updated_at
    )
    VALUES (1, 'another-instance', ?, ?)
    ON CONFLICT(id) DO UPDATE SET
      owner_token = excluded.owner_token,
      expires_at = excluded.expires_at,
      updated_at = excluded.updated_at
  `).run(
    new Date(fixedNow.getTime() + 30 * 60 * 1000).toISOString(),
    fixedNow.toISOString()
  );

  let backupCalls = 0;

  const result = await processDueBackupSchedules(
    db,
    createOptions(() => {
      backupCalls++;
      return { id: "should-not-exist" };
    })
  );

  assert.equal(result.acquired, false);
  assert.equal(result.processed, 0);
  assert.equal(backupCalls, 0);
  const lease = db.prepare(`
    SELECT owner_token
    FROM bizzibuddi_backup_scheduler_lease
    WHERE id = 1
  `).get();

  assert.equal(lease.owner_token, "another-instance");
}

async function testLeaseReleasedAfterProcessing() {
  const lease = db.prepare(`
    SELECT owner_token, expires_at
    FROM bizzibuddi_backup_scheduler_lease
    WHERE id = 1
  `).get();

  assert.equal(lease.owner_token, null);
  assert.equal(lease.expires_at, null);
}

async function testVerifiedCloudUpload() {
    db.prepare(`
    UPDATE bizzibuddi_backup_schedules
    SET enabled = 0
    WHERE enabled = 1
      AND next_run_at <= ?
  `).run(fixedNow.toISOString());
  insertSchedule({ id: "cloud-upload-success" });

  let backupCalls = 0;
  let uploadCalls = 0;

  const result = await processDueBackupSchedules(
    db,
    createOptions(
      async (userId) => {
        backupCalls++;
        assert.equal(userId, accountA);

        return {
          id: "cloud-backup-success",
          checksum: "local-checksum",
          path: "test-backups/cloud-backup-success.bbbackup.gz",
        };
      },
      fixedNow,
      async (userId, backup) => {
        uploadCalls++;
        assert.equal(userId, accountA);
        assert.equal(backup.id, "cloud-backup-success");

        return {
          verified: true,
          objectName: "accounts/account-a/cloud-backup-success.bbbackup.enc",
        };
      }
    )
  );

  assert.equal(result.processed, 1);
  assert.equal(result.failed, 0);
  assert.equal(backupCalls, 1);
  assert.equal(uploadCalls, 1);

  const execution = db.prepare(`
    SELECT *
    FROM bizzibuddi_backup_executions
    WHERE schedule_id = 'cloud-upload-success'
  `).get();

  assert.equal(execution.status, "succeeded");
  assert.equal(execution.backup_id, "cloud-backup-success");
  assert.equal(execution.backup_checksum, "local-checksum");
  assert.equal(
    execution.local_backup_path,
    "test-backups/cloud-backup-success.bbbackup.gz"
  );
  assert.equal(
    execution.remote_object_name,
    "accounts/account-a/cloud-backup-success.bbbackup.enc"
  );
}

async function testFailedCloudUploadKeepsLocalBackup() {
    db.prepare(`
    UPDATE bizzibuddi_backup_schedules
    SET enabled = 0
    WHERE enabled = 1
      AND next_run_at <= ?
  `).run(fixedNow.toISOString());
  insertSchedule({ id: "cloud-upload-failure" });

  let backupCreated = false;
  let uploadAttempted = false;

  const result = await processDueBackupSchedules(
    db,
    createOptions(
      async () => {
        backupCreated = true;

        return {
          id: "cloud-backup-failure",
          checksum: "local-checksum",
          path: "test-backups/cloud-backup-failure.bbbackup.gz",
        };
      },
      fixedNow,
      async () => {
        uploadAttempted = true;

        throw new Error("Simulated Google Cloud upload failure.");
      }
    )
  );

  assert.equal(backupCreated, true);
  assert.equal(uploadAttempted, true);
  assert.equal(result.processed, 0);
  assert.equal(result.failed, 1);

  const execution = db.prepare(`
    SELECT *
    FROM bizzibuddi_backup_executions
    WHERE schedule_id = 'cloud-upload-failure'
  `).get();

  assert.equal(execution.status, "failed");
  assert.equal(execution.backup_id, "cloud-backup-failure");
  assert.equal(execution.backup_checksum, "local-checksum");
  assert.equal(
    execution.local_backup_path,
    "test-backups/cloud-backup-failure.bbbackup.gz"
  );
  assert.equal(execution.remote_object_name, null);
  assert.match(
    execution.error_message,
    /simulated google cloud upload failure/i
  );

  // The scheduler does not delete the local backup on upload failure.
  // The local backup was created before the upload was attempted.
  assert.equal(backupCreated, true);
}

async function testRemovedScheduleIsNotProcessed() {
  insertSchedule({
    id: "removed-schedule",
  });

  // Simulate a schedule that has been soft-deleted.
  db.prepare(`
    UPDATE bizzibuddi_backup_schedules
    SET
      deleted_at = ?,
      enabled = 0,
      next_run_at = NULL
    WHERE id = ?
      AND user_id = ?
  `  ).run(
    fixedNow.toISOString(),
    "removed-schedule",
    accountA
  );

  // Disable other schedules so this test only evaluates the removed schedule.
  db.prepare(`
    UPDATE bizzibuddi_backup_schedules
    SET
      enabled = 0,
      next_run_at = NULL
    WHERE id != ?
  `).run("removed-schedule");

  let backupCalls = 0;

  const result = await processDueBackupSchedules(
    db,
    createOptions(() => {
      backupCalls++;
      return {
        id: "should-not-be-created",
      };
    })
  );

  // The scheduler must not process the removed schedule.
  assert.equal(result.acquired, true);
  assert.equal(result.processed, 0);
  assert.equal(result.failed, 0);
  assert.equal(backupCalls, 0);

  // No execution history should have been created for it.
  const execution = db.prepare(`
    SELECT *
    FROM bizzibuddi_backup_executions
    WHERE schedule_id = ?
  `).get("removed-schedule");

  assert.equal(execution, undefined);

  // The schedule remains in the database as a soft-deleted record.
  const schedule = db.prepare(`
    SELECT deleted_at, enabled, next_run_at
    FROM bizzibuddi_backup_schedules
    WHERE id = ?
  `).get("removed-schedule");

  assert.ok(schedule);
  assert.ok(schedule.deleted_at);
  assert.equal(schedule.enabled, 0);
  assert.equal(schedule.next_run_at, null);
}

try {
  createTestSchema();

  await testSuccessfulDailyBackup();
  await testSuccessfulOnceOffBackup();
  await testAccountIsolation();
  await testFailedBackupIsRecorded();
  await testInterruptedExecutionRecovery();
  await testMaximumFailuresPauseSchedule();
  await testDatabaseIntegrityFailurePreventsBackup();
  await testVerifiedCloudUpload();
  await testFailedCloudUploadKeepsLocalBackup();
  await testRemovedScheduleIsNotProcessed();
  await testLeaseReleasedAfterProcessing();
  await testExistingLeasePreventsProcessing();

  console.log("BizziBuddi backup scheduler tests passed.");
} finally {
  db.close();
}