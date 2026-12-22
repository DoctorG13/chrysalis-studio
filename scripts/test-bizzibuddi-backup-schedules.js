import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";

import {
  createBackupSchedule,
  getBackupSchedule,
  listBackupSchedules,
  pauseBackupSchedule,
  removeBackupSchedule,
  resumeBackupSchedule,
  updateBackupSchedule,
} from "../server/bizzibuddi-backup-schedules.js";

const db = new DatabaseSync(":memory:");

const accountA = "account-a";
const accountB = "account-b";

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
      schedule_type TEXT NOT NULL
        CHECK (schedule_type IN ('once', 'daily', 'weekly', 'monthly')),
      scheduled_at TEXT,
      weekday INTEGER
        CHECK (weekday IS NULL OR weekday BETWEEN 0 AND 6),
      day_of_month INTEGER
        CHECK (day_of_month IS NULL OR day_of_month BETWEEN 1 AND 31),
      time_of_day TEXT NOT NULL,
      timezone TEXT NOT NULL DEFAULT 'Australia/Brisbane',
      retention_days INTEGER NOT NULL DEFAULT 30
        CHECK (retention_days BETWEEN 1 AND 3650),
      minimum_restore_points INTEGER NOT NULL DEFAULT 5
        CHECK (minimum_restore_points BETWEEN 1 AND 100),
      enabled INTEGER NOT NULL DEFAULT 1
        CHECK (enabled IN (0, 1)),
      status TEXT NOT NULL DEFAULT 'active'
        CHECK (status IN ('active', 'completed', 'paused')),
      next_run_at TEXT,
      last_run_at TEXT,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL,
      deleted_at TEXT,
      UNIQUE (id, user_id),
      CHECK (
        (schedule_type = 'once'
          AND scheduled_at IS NOT NULL
          AND weekday IS NULL
          AND day_of_month IS NULL)
        OR
        (schedule_type = 'daily'
          AND scheduled_at IS NULL
          AND weekday IS NULL
          AND day_of_month IS NULL)
        OR
        (schedule_type = 'weekly'
          AND scheduled_at IS NULL
          AND weekday IS NOT NULL
          AND day_of_month IS NULL)
        OR
        (schedule_type = 'monthly'
          AND scheduled_at IS NULL
          AND weekday IS NULL
          AND day_of_month IS NOT NULL)
      ),
      FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
    );

    CREATE INDEX IF NOT EXISTS idx_bizzibuddi_backup_schedules_due
      ON bizzibuddi_backup_schedules(enabled, status, next_run_at);

    CREATE INDEX IF NOT EXISTS idx_bizzibuddi_backup_schedules_user
      ON bizzibuddi_backup_schedules(user_id, created_at);

    CREATE TABLE bizzibuddi_backup_executions (
      id TEXT PRIMARY KEY,
      schedule_id TEXT NOT NULL,
      user_id TEXT NOT NULL,
      occurrence_key TEXT NOT NULL,
      status TEXT NOT NULL
        CHECK (status IN ('pending', 'running', 'succeeded', 'failed')),
      attempt_count INTEGER NOT NULL DEFAULT 0,
      started_at TEXT,
      completed_at TEXT,
      backup_id TEXT,
      backup_checksum TEXT,
      local_backup_path TEXT,
      remote_object_name TEXT,
      error_message TEXT,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL,
      UNIQUE (schedule_id, occurrence_key),
      FOREIGN KEY (schedule_id, user_id)
        REFERENCES bizzibuddi_backup_schedules(id, user_id)
        ON DELETE RESTRICT,
      FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
    );

    CREATE INDEX IF NOT EXISTS idx_bizzibuddi_backup_executions_user
      ON bizzibuddi_backup_executions(user_id, created_at);

    CREATE INDEX IF NOT EXISTS idx_bizzibuddi_backup_executions_schedule
      ON bizzibuddi_backup_executions(schedule_id, created_at);

    CREATE TABLE bizzibuddi_backup_scheduler_lease (
      id INTEGER PRIMARY KEY CHECK (id = 1),
      owner_token TEXT,
      expires_at TEXT,
      updated_at TEXT NOT NULL
    );
  `);
}

function testCreateAndListSchedules() {
  const daily = createBackupSchedule(db, accountA, {
    scheduleType: "daily",
    timeOfDay: "09:00",
  });

  assert.equal(daily.scheduleType, "daily");
  assert.equal(daily.timeOfDay, "09:00");
  assert.equal(daily.timezone, "Australia/Brisbane");
  assert.equal(daily.retentionDays, 30);
  assert.equal(daily.minimumRestorePoints, 5);
  assert.equal(daily.enabled, true);
  assert.equal(daily.status, "active");
  assert.ok(daily.nextRunAt);

  const weekly = createBackupSchedule(db, accountA, {
    scheduleType: "weekly",
    weekday: 1,
    timeOfDay: "10:30",
    retentionDays: 60,
    minimumRestorePoints: 10,
  });

  assert.equal(weekly.weekday, 1);
  assert.equal(weekly.retentionDays, 60);
  assert.equal(weekly.minimumRestorePoints, 10);

  const monthly = createBackupSchedule(db, accountB, {
    scheduleType: "monthly",
    dayOfMonth: 31,
    timeOfDay: "08:00",
  });

  assert.equal(monthly.dayOfMonth, 31);

  assert.equal(listBackupSchedules(db, accountA).length, 2);
  assert.equal(listBackupSchedules(db, accountB).length, 1);
  assert.equal(listBackupSchedules(db, "unknown-account").length, 0);

  return { daily, weekly, monthly };
}

function testOnceOffSchedule() {
  const once = createBackupSchedule(db, accountA, {
    scheduleType: "once",
    scheduledAt: "2099-06-15T09:30",
  });

  assert.equal(once.scheduleType, "once");
  assert.equal(once.scheduledAt, "2099-06-15T09:30");
  assert.equal(once.timeOfDay, "09:30");
  assert.ok(once.nextRunAt);

  return once;
}

function testAccountIsolation(schedule) {
  assert.equal(
    getBackupSchedule(db, accountB, schedule.id),
    null
  );

  assert.equal(
    updateBackupSchedule(db, accountB, schedule.id, {
      scheduleType: "daily",
      timeOfDay: "11:00",
    }),
    null
  );

  assert.equal(
    pauseBackupSchedule(db, accountB, schedule.id),
    null
  );

  assert.equal(
    resumeBackupSchedule(db, accountB, schedule.id),
    null
  );

  assert.equal(
    getBackupSchedule(db, accountA, schedule.id).timeOfDay,
    "09:00"
  );
}

function testUpdateSchedule(schedule) {
  const updated = updateBackupSchedule(db, accountA, schedule.id, {
    scheduleType: "weekly",
    weekday: 5,
    timeOfDay: "14:15",
    timezone: "Australia/Brisbane",
    retentionDays: 90,
    minimumRestorePoints: 12,
  });

  assert.equal(updated.scheduleType, "weekly");
  assert.equal(updated.weekday, 5);
  assert.equal(updated.timeOfDay, "14:15");
  assert.equal(updated.retentionDays, 90);
  assert.equal(updated.minimumRestorePoints, 12);
  assert.equal(updated.enabled, true);
  assert.equal(updated.status, "active");
  assert.ok(updated.nextRunAt);
}

function testPauseAndResume(schedule) {
  const paused = pauseBackupSchedule(db, accountA, schedule.id);

  assert.equal(paused.enabled, false);
  assert.equal(paused.status, "paused");

  const resumed = resumeBackupSchedule(db, accountA, schedule.id);

  assert.equal(resumed.enabled, true);
  assert.equal(resumed.status, "active");
  assert.ok(resumed.nextRunAt);
}

function testOverdueOnceOffCannotResume(once) {
  db.prepare(`
    UPDATE bizzibuddi_backup_schedules
    SET
      scheduled_at = '2020-01-01T09:30',
      next_run_at = '2019-12-31T23:30:00.000Z',
      enabled = 0,
      status = 'paused'
      WHERE id = ? AND user_id = ?
  `).run(once.id, accountA);

  assert.throws(
    () => resumeBackupSchedule(db, accountA, once.id),
    /selected once-off backup date and time must be in the future/i
  );

  const unchanged = getBackupSchedule(db, accountA, once.id);

  assert.equal(unchanged.enabled, false);
  assert.equal(unchanged.status, "paused");
  assert.equal(
  unchanged.nextRunAt,
  "2019-12-31T23:30:00.000Z"
);
}

function testCompletedOnceOffCannotResume(once) {
  db.prepare(`
    UPDATE bizzibuddi_backup_schedules
    SET enabled = 0, status = 'completed'
    WHERE id = ? AND user_id = ?
  `).run(once.id, accountA);

  assert.throws(
    () => resumeBackupSchedule(db, accountA, once.id),
    /completed once-off schedule cannot be resumed/i
  );

  assert.equal(
    getBackupSchedule(db, accountA, once.id).status,
    "completed"
  );
}

function testRemoveSchedulePreservesHistory() {
  const schedule = createBackupSchedule(db, accountA, {
    scheduleType: "daily",
    timeOfDay: "12:00",
  });

  const now = new Date().toISOString();

  db.prepare(`
    INSERT INTO bizzibuddi_backup_executions (
      id,
      schedule_id,
      user_id,
      occurrence_key,
      status,
      attempt_count,
      created_at,
      updated_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?)
  `).run(
    "execution-preserved",
    schedule.id,
    accountA,
    "2026-12-21",
    "succeeded",
    1,
    now,
    now
  );

  // Another account must not be able to remove this schedule.
  assert.equal(
    removeBackupSchedule(db, accountB, schedule.id),
    false
  );

  // The owning account can remove it.
  assert.equal(
    removeBackupSchedule(db, accountA, schedule.id),
    true
  );

  // It must no longer appear in normal schedule queries.
  assert.equal(
    getBackupSchedule(db, accountA, schedule.id),
    null
  );

  assert.equal(
    listBackupSchedules(db, accountA).some(
      (item) => item.id === schedule.id
    ),
    false
  );

  // The database record must remain, marked as deleted.
  const storedSchedule = db.prepare(`
    SELECT deleted_at, enabled, next_run_at
    FROM bizzibuddi_backup_schedules
    WHERE id = ? AND user_id = ?
  `).get(schedule.id, accountA);

  assert.ok(storedSchedule);
  assert.ok(storedSchedule.deleted_at);
  assert.equal(storedSchedule.enabled, 0);
  assert.equal(storedSchedule.next_run_at, null);

  // Existing execution history must remain intact.
  const execution = db.prepare(`
    SELECT id, schedule_id, user_id, status
    FROM bizzibuddi_backup_executions
    WHERE id = ?
  `).get("execution-preserved");

  assert.ok(execution);
  assert.equal(execution.schedule_id, schedule.id);
  assert.equal(execution.user_id, accountA);
  assert.equal(execution.status, "succeeded");

  // A second removal must not report success.
  assert.equal(
    removeBackupSchedule(db, accountA, schedule.id),
    false
  );

  // Removed schedules cannot be edited, paused or resumed.
  assert.equal(
    updateBackupSchedule(db, accountA, schedule.id, {
      scheduleType: "daily",
      timeOfDay: "13:00",
    }),
    null
  );

  assert.equal(
    pauseBackupSchedule(db, accountA, schedule.id),
    null
  );

  assert.equal(
    resumeBackupSchedule(db, accountA, schedule.id),
    null
  );
}

function testInvalidSchedules() {
  assert.throws(
    () => createBackupSchedule(db, accountA, {
      scheduleType: "daily",
      timeOfDay: "25:00",
    }),
    /timeOfDay must use HH:mm format/i
  );

  assert.throws(
    () => createBackupSchedule(db, accountA, {
      scheduleType: "weekly",
      weekday: 7,
      timeOfDay: "09:00",
    }),
    /weekday must be a number/i
  );

  assert.throws(
    () => createBackupSchedule(db, accountA, {
      scheduleType: "monthly",
      dayOfMonth: 32,
      timeOfDay: "09:00",
    }),
    /dayOfMonth must be a number/i
  );

  assert.throws(
    () => createBackupSchedule(db, accountA, {
      scheduleType: "daily",
      timeOfDay: "09:00",
      timezone: "Not/A_Real_Timezone",
    }),
    /invalid timezone/i
  );

  assert.throws(
    () => createBackupSchedule(db, accountA, {
      scheduleType: "daily",
      timeOfDay: "09:00",
      retentionDays: 0,
    }),
    /retention days/i
  );

  assert.throws(
    () => createBackupSchedule(db, accountA, {
      scheduleType: "daily",
      timeOfDay: "09:00",
      minimumRestorePoints: 101,
    }),
    /minimum restore points/i
  );

  assert.throws(
    () => createBackupSchedule(db, accountA, {
      scheduleType: "once",
      scheduledAt: "2020-01-01T09:00",
    }),
    /must be in the future/i
  );
}

try {
  createTestSchema();

  const { daily } = testCreateAndListSchedules();
  const once = testOnceOffSchedule();

  testAccountIsolation(daily);
  testUpdateSchedule(daily);
  testPauseAndResume(daily);
  testOverdueOnceOffCannotResume(once);
  testCompletedOnceOffCannotResume(once);
  testRemoveSchedulePreservesHistory();
  testInvalidSchedules();

  console.log("BizziBuddi backup schedule database tests passed.");
} finally {
  db.close();
}
