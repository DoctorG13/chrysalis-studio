
import { randomUUID } from "node:crypto";
import {
  DEFAULT_TIMEZONE,
  getNextBackupOccurrence,
} from "../shared/bizzibuddiBackupSchedule.js";

const DEFAULT_RETENTION_DAYS = 30;
const DEFAULT_MINIMUM_RESTORE_POINTS = 5;

function toSchedule(row) {
  if (!row) return null;

  return {
    id: row.id,
    scheduleType: row.schedule_type,
    scheduledAt: row.scheduled_at,
    weekday: row.weekday,
    dayOfMonth: row.day_of_month,
    timeOfDay: row.time_of_day,
    timezone: row.timezone,
    retentionDays: row.retention_days,
    minimumRestorePoints: row.minimum_restore_points,
    enabled: Boolean(row.enabled),
    status: row.status,
    nextRunAt: row.next_run_at,
    lastRunAt: row.last_run_at,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

function validateRetention(value, fallback, label, maximum) {
  const result = value ?? fallback;

  if (
    !Number.isInteger(result) ||
    result < 1 ||
    result > maximum
  ) {
    throw new Error(
      `${label} must be a whole number between 1 and ${maximum}.`
    );
  }

  return result;
}

function normalizeSchedule(payload, now = new Date()) {
  if (!payload || typeof payload !== "object" || Array.isArray(payload)) {
    throw new Error("A backup schedule is required.");
  }

  const scheduleType = payload.scheduleType;
  const timezone = payload.timezone || DEFAULT_TIMEZONE;

  const retentionDays = validateRetention(
    payload.retentionDays,
    DEFAULT_RETENTION_DAYS,
    "Retention days",
    3650
  );

  const minimumRestorePoints = validateRetention(
    payload.minimumRestorePoints,
    DEFAULT_MINIMUM_RESTORE_POINTS,
    "Minimum restore points",
    100
  );

  let scheduledAt = null;
  let weekday = null;
  let dayOfMonth = null;
  let timeOfDay = payload.timeOfDay;

  if (scheduleType === "once") {
    if (
      typeof payload.scheduledAt !== "string" ||
      !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/.test(payload.scheduledAt)
    ) {
      throw new Error(
        "Choose a valid date and time for the once-off backup."
      );
    }

    scheduledAt = payload.scheduledAt;
    timeOfDay = scheduledAt.slice(11, 16);
  } else if (scheduleType === "weekly") {
    weekday = payload.weekday;
  } else if (scheduleType === "monthly") {
    dayOfMonth = payload.dayOfMonth;
  } else if (scheduleType !== "daily") {
    throw new Error("Unsupported backup schedule type.");
  }

  const occurrence = getNextBackupOccurrence(
    {
      scheduleType,
      scheduledAt,
      weekday,
      dayOfMonth,
      timeOfDay,
      timezone,
    },
    now
  );

  if (!occurrence) {
    throw new Error(
      "The selected once-off backup date and time must be in the future."
    );
  }

  return {
    scheduleType,
    scheduledAt,
    weekday,
    dayOfMonth,
    timeOfDay,
    timezone,
    retentionDays,
    minimumRestorePoints,
    nextRunAt: occurrence.runAt,
  };
}

function getScheduleRow(db, userId, scheduleId) {
  return db.prepare(`
    SELECT *
    FROM bizzibuddi_backup_schedules
    WHERE id = ?
      AND user_id = ?
      AND deleted_at IS NULL
  `).get(scheduleId, userId);
}

export function listBackupSchedules(db, userId) {
  if (!userId) throw new Error("Authentication required.");

  return db.prepare(`
    SELECT *
    FROM bizzibuddi_backup_schedules
    WHERE user_id = ?
      AND deleted_at IS NULL
    ORDER BY created_at DESC, id DESC
  `).all(userId).map(toSchedule);
}

export function getBackupSchedule(db, userId, scheduleId) {
  if (!userId) throw new Error("Authentication required.");

  return toSchedule(getScheduleRow(db, userId, scheduleId));
}

export function createBackupSchedule(db, userId, payload) {
  if (!userId) throw new Error("Authentication required.");

  const now = new Date().toISOString();
  const schedule = normalizeSchedule(payload);
  const id = randomUUID();

  db.prepare(`
    INSERT INTO bizzibuddi_backup_schedules (
      id,
      user_id,
      schedule_type,
      scheduled_at,
      weekday,
      day_of_month,
      time_of_day,
      timezone,
      retention_days,
      minimum_restore_points,
      enabled,
      status,
      next_run_at,
      last_run_at,
      created_at,
      updated_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1, 'active', ?, NULL, ?, ?)
  `).run(
    id,
    userId,
    schedule.scheduleType,
    schedule.scheduledAt,
    schedule.weekday,
    schedule.dayOfMonth,
    schedule.timeOfDay,
    schedule.timezone,
    schedule.retentionDays,
    schedule.minimumRestorePoints,
    schedule.nextRunAt,
    now,
    now
  );

  return getBackupSchedule(db, userId, id);
}

export function updateBackupSchedule(db, userId, scheduleId, payload) {
  if (!userId) throw new Error("Authentication required.");

  const existing = getScheduleRow(db, userId, scheduleId);

  if (!existing) return null;

  const now = new Date().toISOString();
  const schedule = normalizeSchedule(payload);

  db.prepare(`
    UPDATE bizzibuddi_backup_schedules
    SET
      schedule_type = ?,
      scheduled_at = ?,
      weekday = ?,
      day_of_month = ?,
      time_of_day = ?,
      timezone = ?,
      retention_days = ?,
      minimum_restore_points = ?,
      enabled = 1,
      status = 'active',
      next_run_at = ?,
      updated_at = ?
    WHERE id = ?
      AND user_id = ?
      AND deleted_at IS NULL
  `).run(
    schedule.scheduleType,
    schedule.scheduledAt,
    schedule.weekday,
    schedule.dayOfMonth,
    schedule.timeOfDay,
    schedule.timezone,
    schedule.retentionDays,
    schedule.minimumRestorePoints,
    schedule.nextRunAt,
    now,
    scheduleId,
    userId
  );

  return getBackupSchedule(db, userId, scheduleId);
}

export function pauseBackupSchedule(db, userId, scheduleId) {
  if (!userId) throw new Error("Authentication required.");

  const now = new Date().toISOString();

  const result = db.prepare(`
    UPDATE bizzibuddi_backup_schedules
    SET
      enabled = 0,
      status = 'paused',
      updated_at = ?
    WHERE id = ?
      AND user_id = ?
      AND status != 'completed'
      AND deleted_at IS NULL
  `).run(now, scheduleId, userId);

  if (result.changes === 0) {
    return getBackupSchedule(db, userId, scheduleId);
  }

  return getBackupSchedule(db, userId, scheduleId);
}

export function resumeBackupSchedule(db, userId, scheduleId) {
  if (!userId) throw new Error("Authentication required.");

  const existing = getScheduleRow(db, userId, scheduleId);

  if (!existing) return null;

  if (existing.status === "completed") {
    throw new Error(
      "A completed once-off schedule cannot be resumed. Create a new schedule instead."
    );
  }

  const schedule = normalizeSchedule({
    scheduleType: existing.schedule_type,
    scheduledAt: existing.scheduled_at,
    weekday: existing.weekday,
    dayOfMonth: existing.day_of_month,
    timeOfDay: existing.time_of_day,
    timezone: existing.timezone,
    retentionDays: existing.retention_days,
    minimumRestorePoints: existing.minimum_restore_points,
  });

  const now = new Date().toISOString();

  db.prepare(`
    UPDATE bizzibuddi_backup_schedules
    SET
      enabled = 1,
      status = 'active',
      next_run_at = ?,
      updated_at = ?
    WHERE id = ?
      AND user_id = ?
      AND deleted_at IS NULL
  `).run(schedule.nextRunAt, now, scheduleId, userId);

  return getBackupSchedule(db, userId, scheduleId);
}

export function removeBackupSchedule(db, userId, scheduleId) {
  if (!userId) throw new Error("Authentication required.");

  const now = new Date().toISOString();

  const result = db.prepare(`
    UPDATE bizzibuddi_backup_schedules
    SET
      deleted_at = ?,
      enabled = 0,
      next_run_at = NULL,
      updated_at = ?
    WHERE id = ?
      AND user_id = ?
      AND deleted_at IS NULL
  `).run(now, now, scheduleId, userId);

  return result.changes > 0;
}
