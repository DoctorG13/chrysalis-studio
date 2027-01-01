import { randomUUID } from "node:crypto";
import { Worker } from "node:worker_threads";
import { join } from "node:path";

import { createAccountBackup } from "./bizzibuddi-account-backups.js";
import { getNextBackupOccurrence } from "../shared/bizzibuddiBackupSchedule.js";
import { processBackupRetention } from "./bizzibuddi-backup-retention.js";

const LEASE_ID = 1;
const LEASE_DURATION_MS = 90 * 1000;
const HEARTBEAT_INTERVAL_MS = 20 * 1000;
const STALE_EXECUTION_MS = 5 * 60 * 1000;
const MAX_ATTEMPTS = 5;
const IDLE_SUMMARY_INTERVAL_MS = 60 * 60 * 1000;
let lastIdleSummaryAt = 0;
let lastRetentionSummaryAt = 0;

function logThrottledSummary(kind, message, details, now = Date.now()) {
  const previous = kind === "retention"
    ? lastRetentionSummaryAt
    : lastIdleSummaryAt;

  if (now - previous < IDLE_SUMMARY_INTERVAL_MS) return;

  if (kind === "retention") {
    lastRetentionSummaryAt = now;
  } else {
    lastIdleSummaryAt = now;
  }

  console.log(message, details);
}

function isoNow(value = new Date()) {
  return value.toISOString();
}

function addMilliseconds(value, milliseconds) {
  return new Date(value.getTime() + milliseconds).toISOString();
}

function withTransaction(db, callback) {
  db.exec("BEGIN IMMEDIATE");

  try {
    const result = callback();
    db.exec("COMMIT");
    return result;
  } catch (error) {
    db.exec("ROLLBACK");
    throw error;
  }
}

function acquireLease(db, ownerToken, now) {
  const nowIso = isoNow(now);
  const expiresAt = addMilliseconds(now, LEASE_DURATION_MS);

  return withTransaction(db, () => {
    db.prepare(`
      INSERT OR IGNORE INTO bizzibuddi_backup_scheduler_lease (
        id,
        owner_token,
        expires_at,
        updated_at
      )
      VALUES (?, NULL, NULL, ?)
    `).run(LEASE_ID, nowIso);

    const result = db.prepare(`
      UPDATE bizzibuddi_backup_scheduler_lease
      SET
        owner_token = ?,
        expires_at = ?,
        updated_at = ?
      WHERE id = ?
        AND (
          owner_token IS NULL
          OR expires_at IS NULL
          OR expires_at <= ?
          OR owner_token = ?
        )
    `).run(
      ownerToken,
      expiresAt,
      nowIso,
      LEASE_ID,
      nowIso,
      ownerToken
    );

    return result.changes === 1;
  });
}

function releaseLease(db, ownerToken, now) {
  db.prepare(`
    UPDATE bizzibuddi_backup_scheduler_lease
    SET
      owner_token = NULL,
      expires_at = NULL,
      updated_at = ?
    WHERE id = ? AND owner_token = ?
  `).run(isoNow(now), LEASE_ID, ownerToken);
}

function startLeaseHeartbeat(dbPath, ownerToken) {
  if (!dbPath) return null;

  const worker = new Worker(
    new URL("./bizzibuddi-backup-lease-worker.js", import.meta.url),
    {
      workerData: {
        dbPath,
        ownerToken,
        leaseDurationMs: LEASE_DURATION_MS,
        heartbeatIntervalMs: HEARTBEAT_INTERVAL_MS,
      },
    }
  );

    worker.leaseHealthy = true;
    worker.on("error", (error) => {
    worker.leaseHealthy = false;
    console.error("[backup-scheduler] Lease heartbeat worker error:", error);
  });

  worker.on("message", (message) => {
    if (message?.type === "lease-lost") {
      worker.leaseHealthy = false;
      console.error("[backup-scheduler] Scheduler lease was lost.");
    }

    if (message?.type === "lease-error") {
      worker.leaseHealthy = false;
      console.error(
        "[backup-scheduler] Lease heartbeat error:",
        message.message
      );
    }
  });

  return worker;
}

function assertLeaseOwnership(db, ownerToken, now) {
  const lease = db.prepare(`
    SELECT owner_token, expires_at
    FROM bizzibuddi_backup_scheduler_lease
    WHERE id = ?
  `).get(LEASE_ID);

  if (
    lease?.owner_token !== ownerToken ||
    !lease.expires_at ||
    Date.parse(lease.expires_at) <= now.getTime()
  ) {
    throw new Error("Backup scheduler lease was lost.");
  }
}

function checkDatabaseIntegrity(db) {
  const integrity = db.prepare("PRAGMA integrity_check").all();

  if (
    integrity.length !== 1 ||
    integrity[0].integrity_check !== "ok"
  ) {
    throw new Error("Database integrity check failed.");
  }

  const foreignKeyErrors = db.prepare("PRAGMA foreign_key_check").all();

  if (foreignKeyErrors.length > 0) {
    throw new Error("Database foreign-key check failed.");
  }
}

function getDueSchedules(db, now) {
  return db.prepare(`
    SELECT *
    FROM bizzibuddi_backup_schedules
    WHERE enabled = 1
      AND status = 'active'
      AND deleted_at IS NULL
      AND next_run_at IS NOT NULL
      AND next_run_at <= ?
    ORDER BY next_run_at ASC
  `).all(isoNow(now));
}

function toScheduleInput(schedule) {
  return {
    scheduleType: schedule.schedule_type,
    scheduledAt: schedule.scheduled_at,
    weekday: schedule.weekday,
    dayOfMonth: schedule.day_of_month,
    timeOfDay: schedule.time_of_day,
    timezone: schedule.timezone,
  };
}

function getOccurrence(schedule) {
  const scheduledTime = Date.parse(schedule.next_run_at);

  if (!Number.isFinite(scheduledTime)) {
    throw new Error("The schedule has an invalid next-run time.");
  }

  const occurrence = getNextBackupOccurrence(
    toScheduleInput(schedule),
    new Date(scheduledTime - 1)
  );

  if (!occurrence) {
    throw new Error("The scheduled occurrence could not be calculated.");
  }

  return occurrence;
}

function claimExecution(db, schedule, occurrence, now) {
  return withTransaction(db, () => {
    const nowIso = isoNow(now);
    const activeSchedule = db.prepare(`
      SELECT id
      FROM bizzibuddi_backup_schedules
      WHERE id = ?
        AND user_id = ?
        AND enabled = 1
        AND status = 'active'
        AND deleted_at IS NULL
    `).get(schedule.id, schedule.user_id);

    if (!activeSchedule) {
      return {
        claimed: false,
        reason: "schedule-no-longer-active",
      };
    }

    db.prepare(`
      INSERT OR IGNORE INTO bizzibuddi_backup_executions (
        id,
        schedule_id,
        user_id,
        occurrence_key,
        status,
        attempt_count,
        created_at,
        updated_at
      )
      VALUES (?, ?, ?, ?, 'pending', 0, ?, ?)
    `).run(
      randomUUID(),
      schedule.id,
      schedule.user_id,
      occurrence.occurrenceKey,
      nowIso,
      nowIso
    );

    const execution = db.prepare(`
      SELECT *
      FROM bizzibuddi_backup_executions
      WHERE schedule_id = ? AND occurrence_key = ?
    `).get(schedule.id, occurrence.occurrenceKey);

    if (!execution) {
      throw new Error("The backup execution could not be recorded.");
    }

    if (execution.status === "succeeded") {
      return { claimed: false, reason: "already-succeeded", execution };
    }

    if (execution.status === "running") {
      const startedAt = Date.parse(execution.started_at || "");

      if (
        Number.isFinite(startedAt) &&
        now.getTime() - startedAt < STALE_EXECUTION_MS
      ) {
        return { claimed: false, reason: "already-running", execution };
      }
    }

    if (execution.attempt_count >= MAX_ATTEMPTS) {
      db.prepare(`
        UPDATE bizzibuddi_backup_executions
        SET
          status = 'failed',
          error_message = COALESCE(
            error_message,
            'Maximum backup attempts reached.'
          ),
          updated_at = ?
        WHERE id = ?
      `).run(nowIso, execution.id);

      db.prepare(`
        UPDATE bizzibuddi_backup_schedules
        SET
          enabled = 0,
          status = 'paused',
          updated_at = ?
        WHERE id = ? AND user_id = ?
      `).run(nowIso, schedule.id, schedule.user_id);

      return { claimed: false, reason: "maximum-attempts", execution };
    }

    db.prepare(`
      UPDATE bizzibuddi_backup_executions
      SET
        status = 'running',
        attempt_count = attempt_count + 1,
        started_at = ?,
        completed_at = NULL,
        error_message = NULL,
        updated_at = ?
      WHERE id = ?
    `).run(nowIso, nowIso, execution.id);

    return {
      claimed: true,
      executionId: execution.id,
      attempt: execution.attempt_count + 1,
    };
  });
}

function completeExecution(
  db,
  schedule,
  executionId,
  occurrence,
  backup,
  remoteObjectName,
  now,
  ownerToken
) {
  return withTransaction(db, () => {
    const nowIso = isoNow(now);
    assertLeaseOwnership(db, ownerToken, now);

    db.prepare(`
      UPDATE bizzibuddi_backup_executions
      SET
        status = 'succeeded',
        completed_at = ?,
        backup_id = ?,
        backup_checksum = ?,
        local_backup_path = ?,
        remote_object_name = ?,
        retention_days = ?,
        error_message = NULL,
        updated_at = ?
      WHERE id = ? AND schedule_id = ? AND user_id = ?
    `).run(
      nowIso,
      backup.id,
      backup.checksum || null,
      backup.path || null,
      remoteObjectName || null,
      schedule.retention_days,
      nowIso,
      executionId,
      schedule.id,
      schedule.user_id
    );

    if (schedule.schedule_type === "once") {
      db.prepare(`
        UPDATE bizzibuddi_backup_schedules
        SET
          enabled = 0,
          status = 'completed',
          next_run_at = NULL,
          last_run_at = ?,
          updated_at = ?
        WHERE id = ? AND user_id = ?
      `).run(nowIso, nowIso, schedule.id, schedule.user_id);
    } else {
      const nextOccurrence = getNextBackupOccurrence(
        toScheduleInput(schedule),
        now
      );

      db.prepare(`
        UPDATE bizzibuddi_backup_schedules
        SET
          next_run_at = ?,
          last_run_at = ?,
          updated_at = ?
        WHERE id = ? AND user_id = ?
      `).run(
        nextOccurrence?.runAt || null,
        nowIso,
        nowIso,
        schedule.id,
        schedule.user_id
      );
    }

    return occurrence.occurrenceKey;
  });
}

function failExecution(
  db,
  schedule,
  executionId,
  error,
  now,
  ownerToken,
  backup = null,
  backupDirectory = null
) {
  return withTransaction(db, () => {
    const nowIso = isoNow(now);
    assertLeaseOwnership(db, ownerToken, now);
    const message = String(error?.message || error || "Backup failed.")
      .slice(0, 1000);

    const execution = db.prepare(`
      SELECT attempt_count
      FROM bizzibuddi_backup_executions
      WHERE id = ?
    `).get(executionId);
    const localBackupPath = backup?.path || (
      backup?.id && backupDirectory
        ? join(backupDirectory, backup.id)
        : null
    );

    db.prepare(`
      UPDATE bizzibuddi_backup_executions
      SET
        status = 'failed',
        completed_at = ?,
        backup_id = ?,
        backup_checksum = ?,
        local_backup_path = ?,
        error_message = ?,
        updated_at = ?
      WHERE id = ?
    `).run(
      nowIso,
      backup?.id || null,
      backup?.checksum || null,
      localBackupPath,
      message,
      nowIso,
      executionId
    );

    if (execution?.attempt_count >= MAX_ATTEMPTS) {
      db.prepare(`
        UPDATE bizzibuddi_backup_schedules
        SET
          enabled = 0,
          status = 'paused',
          updated_at = ?
        WHERE id = ? AND user_id = ?
      `).run(nowIso, schedule.id, schedule.user_id);
    }

    return message;
  });
}

/**
 * Processes due scheduled backups.
 *
 * Options:
 * - dataDirectory: application data directory
 * - backupDirectory: local account backup directory
 * - now: injectable Date for tests
 * - createBackup: injectable backup function for tests
 *
 * This function is synchronous because the existing account backup
 * implementation is synchronous.
 */
export async function processDueBackupSchedules(db, options = {}) {
  const now = options.now ? new Date(options.now) : new Date();
  const executionTime = () => options.now ? now : new Date();
  const dataDirectory = options.dataDirectory;
  const backupDirectory = options.backupDirectory;

  const createBackup = options.createBackup || (
    (userId) => createAccountBackup(
      db,
      userId,
      dataDirectory,
      backupDirectory,
      "Scheduled backup",
      "scheduled"
    )
  );

  const uploadBackup = options.uploadBackup || null;
  const deleteCloudBackup = options.deleteCloudBackup || null;

  if (!dataDirectory || !backupDirectory) {
    throw new Error("Backup data and backup directories are required.");
  }

  const ownerToken = randomUUID();
  const acquired = acquireLease(db, ownerToken, now);

  if (!acquired) {
    return {
      acquired: false,
      processed: 0,
      skipped: 0,
      failed: 0,
    };
  }

  const leaseWorker = startLeaseHeartbeat(options.dbPath, ownerToken);

  const result = {
    acquired: true,
    processed: 0,
    skipped: 0,
    failed: 0,
  };

  try {
    const dueSchedules = getDueSchedules(db, now);

    if (dueSchedules.length > 0) {
      console.log(
        `[backup-scheduler] Found ${dueSchedules.length} due schedule(s) at ${isoNow(now)}.`
      );
    } else {
      logThrottledSummary(
        "idle",
        "[backup-scheduler] No due backup schedules.",
        { checkedAtUtc: isoNow(now) },
        Date.now()
      );
    }

    for (const schedule of dueSchedules) {
      let backup = null;
      let occurrence;
      let claim;

      try {
        occurrence = getOccurrence(schedule);
        claim = claimExecution(db, schedule, occurrence, executionTime());

        if (!claim.claimed) {
          console.log(
            "[backup-scheduler] Skipped scheduled backup:",
            {
              scheduleId: schedule.id,
              accountId: schedule.user_id,
              reason: claim.reason,
            }
          );
          result.skipped++;
          continue;
        }

        const startedAtUtc = isoNow(executionTime());
        const scheduledAtUtc = schedule.next_run_at;
        const scheduledAtMs = Date.parse(scheduledAtUtc);
        const startedAtMs = Date.parse(startedAtUtc);
        const startDelayMs = Number.isFinite(scheduledAtMs)
          ? Math.max(0, startedAtMs - scheduledAtMs)
          : null;

        console.log(
          "[backup-scheduler] Starting scheduled backup:",
          {
            scheduleId: schedule.id,
            accountId: schedule.user_id,
            timezone: schedule.timezone,
            scheduledAtUtc,
            startedAtUtc,
            startDelayMs,
            attempt: claim.attempt,
          }
        );

        checkDatabaseIntegrity(db);

        if (leaseWorker && !leaseWorker.leaseHealthy) {
          throw new Error("Backup scheduler lease heartbeat failed.");
        }

        backup = await createBackup(schedule.user_id);

        if (!backup?.id) {
          throw new Error("The backup operation returned no backup ID.");
        }

        let remoteObjectName = null;

        if (uploadBackup) {
          const uploadResult = await uploadBackup(schedule.user_id, backup);

          if (
            !uploadResult?.verified ||
            !uploadResult?.objectName
          ) {
            throw new Error(
              "The cloud backup upload could not be verified."
            );
          }

          remoteObjectName = uploadResult.objectName;
          console.log(
            "[backup-scheduler] Cloud backup upload verified:",
            {
              scheduleId: schedule.id,
              backupId: backup.id,
              remoteObjectName,
              verifiedAtUtc: isoNow(executionTime()),
            }
          );
        }

        if (leaseWorker && !leaseWorker.leaseHealthy) {
          throw new Error(
            "Backup scheduler lease heartbeat failed. Backup completion was not recorded."
          );
        }

        const completedAtUtc = isoNow(executionTime());
        completeExecution(
          db,
          schedule,
          claim.executionId,
          occurrence,
          backup,
          remoteObjectName,
          new Date(completedAtUtc),
          ownerToken
        );

        console.log(
          "[backup-scheduler] Scheduled backup completed:",
          {
            scheduleId: schedule.id,
            accountId: schedule.user_id,
            backupId: backup.id,
            startedAtUtc,
            completedAtUtc,
            durationMs: Math.max(
              0,
              Date.parse(completedAtUtc) - Date.parse(startedAtUtc)
            ),
            cloudVerified: Boolean(remoteObjectName),
          }
        );

        result.processed++;
      } catch (error) {
        if (claim?.claimed) {
          console.error(
            "[backup-scheduler] Scheduled backup failed:",
            {
              scheduleId: schedule.id,
              accountId: schedule.user_id,
              attempt: claim.attempt,
              maxAttempts: MAX_ATTEMPTS,
              error: String(error?.message || error),
            }
          );
          try {
            failExecution(
              db,
              schedule,
              claim.executionId,
              error,
              executionTime(),
              ownerToken,
              backup,
              backupDirectory
            );
          } catch (recordError) {
            console.error(
              "[backup-scheduler] Could not record backup failure:",
              recordError
            );
          }
        } else {
          console.error(
            "[backup-scheduler] Could not process scheduled backup:",
            {
              scheduleId: schedule.id,
              accountId: schedule.user_id,
              reason: claim?.reason || "execution-not-claimed",
              error: String(error?.message || error),
            }
          );
        }

        result.failed++;
      }
    }
    if (deleteCloudBackup) {
      try {
        if (leaseWorker && !leaseWorker.leaseHealthy) {
          throw new Error("Backup scheduler lease heartbeat failed.");
        }

        const retentionResult = await processBackupRetention(db, {
          backupDirectory,
          deleteCloudBackup,
          now: executionTime(),
          assertLease: () => {
            if (leaseWorker && !leaseWorker.leaseHealthy) {
              throw new Error("Backup scheduler lease heartbeat failed.");
            }
          },
        });

        if (
          retentionResult.deleted > 0 ||
          retentionResult.cloudDeleted > 0 ||
          retentionResult.failed > 0
        ) {
          console.log(
            "[backup-scheduler] Backup retention completed:",
            retentionResult
          );
        } else {
          logThrottledSummary(
            "retention",
            "[backup-scheduler] Backup retention checked; no cleanup was required.",
            retentionResult,
            Date.now()
          );
        }
      } catch (error) {
        console.error("[backup-scheduler] Backup retention failed:", error);
      }
    }

    return result;
  } finally {
    if (leaseWorker) {
      leaseWorker.postMessage({ type: "stop" });
      await leaseWorker.terminate();
    }

    releaseLease(db, ownerToken, new Date());
  }
}

let schedulerTimer = null;
let schedulerRunInProgress = false;
let schedulerRunPromise = null;
let schedulerStopping = false;

export function startBackupScheduler(db, options = {}) {
  if (schedulerTimer) return;

  schedulerStopping = false;

  const runScheduler = () => {
    if (schedulerStopping || schedulerRunPromise) {
      return schedulerRunPromise;
    }

    schedulerRunInProgress = true;

    schedulerRunPromise = (async () => {
      try {
        const result = await processDueBackupSchedules(db, options);

        if (result.acquired && result.processed > 0) {
          console.log(
            `[backup-scheduler] Completed ${result.processed} scheduled backup(s).`
          );
        }
      } catch (error) {
        console.error(
          "[backup-scheduler] Scheduled backup check failed:",
          error
        );
      } finally {
        schedulerRunInProgress = false;
        schedulerRunPromise = null;
      }
    })();

    return schedulerRunPromise;
  };

  // Check immediately, then once per minute.
  void runScheduler();

  schedulerTimer = setInterval(() => {
    void runScheduler();
  }, 60 * 1000);
}

export async function stopBackupScheduler() {
  schedulerStopping = true;

  if (schedulerTimer) {
    clearInterval(schedulerTimer);
    schedulerTimer = null;
  }

  if (schedulerRunPromise) {
    await schedulerRunPromise;
  }
}
