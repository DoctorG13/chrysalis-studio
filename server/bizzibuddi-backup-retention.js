import {
  deleteAccountBackup,
  listAccountBackups,
} from "./bizzibuddi-account-backups.js";

const RETRY_INTERVAL_MS = 24 * 60 * 60 * 1000;

function safeErrorMessage(error) {
  return String(error?.message || error || "Unknown retention error.")
    .slice(0, 500);
}

function expectedCloudObjectName(userId, backupId) {
  return `accounts/${userId}/${backupId}.enc`;
}

function isRetryDue(attemptedAt, now) {
  if (!attemptedAt) return true;

  const attemptedTime = Date.parse(attemptedAt);

  if (!Number.isFinite(attemptedTime)) return true;

  return now.getTime() - attemptedTime >= RETRY_INTERVAL_MS;
}

function updateExecution(db, execution, values) {
  db.prepare(`
    UPDATE bizzibuddi_backup_executions
    SET
      retention_status = ?,
      retention_attempted_at = ?,
      retention_error = ?,
      backup_deleted_at = ?
    WHERE schedule_id = ?
      AND user_id = ?
      AND occurrence_key = ?
      AND backup_id = ?
  `).run(
    values.status,
    values.attemptedAt,
    values.error,
    values.deletedAt,
    execution.schedule_id,
    execution.user_id,
    execution.occurrence_key,
    execution.backup_id,
  );
}

/**
 * Applies account-wide retention to scheduled backups.
 *
 * Required options:
 * - backupDirectory: local account backup directory
 * - deleteCloudBackup: injected cloud deletion function
 *
 * Optional:
 * - now: Date used for expiry and retry calculations
 *
 * The cloud deletion function receives (userId, backupId).
 */
export async function processBackupRetention(db, options = {}) {
    const {
      backupDirectory,
      deleteCloudBackup,
      deleteLocalBackup = deleteAccountBackup,
      now = new Date(),
      assertLease = () => {},
    } = options;

  if (!db) {
    throw new Error("A database connection is required for backup retention.");
  }

  if (!backupDirectory) {
    throw new Error("A backup directory is required for backup retention.");
  }

  if (typeof deleteCloudBackup !== "function") {
    throw new Error("A cloud backup deletion function is required.");
  }

  if (!(now instanceof Date) || !Number.isFinite(now.getTime())) {
    throw new Error("A valid retention date is required.");
  }

  const schedules = db.prepare(`
    SELECT
      user_id,
      retention_days,
      minimum_restore_points
    FROM bizzibuddi_backup_schedules
  `).all();

  const accountPolicies = new Map();

  for (const schedule of schedules) {
    const userId = schedule.user_id;

    if (!accountPolicies.has(userId)) {
      accountPolicies.set(userId, {
        minimumRestorePoints: 0,
      });
    }

    const policy = accountPolicies.get(userId);

    policy.minimumRestorePoints = Math.max(
      policy.minimumRestorePoints,
      Number(schedule.minimum_restore_points) || 0,
    );
  }

  const result = {
    accountsProcessed: 0,
    examined: 0,
    deleted: 0,
    cloudDeleted: 0,
    skipped: 0,
    failed: 0,
  };

  const getExecutions = db.prepare(`
    SELECT
      e.schedule_id,
      e.user_id,
      e.occurrence_key,
      e.backup_id,
      e.remote_object_name,
      e.status,
      e.retention_status,
      e.retention_attempted_at,
      e.retention_days
    FROM bizzibuddi_backup_executions e
    WHERE e.user_id = ?
      AND e.status = 'succeeded'
      AND e.backup_id IS NOT NULL
      AND e.remote_object_name IS NOT NULL
      AND e.retention_status IN ('active', 'failed', 'cloud_deleted')
    ORDER BY e.completed_at ASC
  `);

  for (const [userId, policy] of accountPolicies) {
    result.accountsProcessed += 1;

    const minimumRestorePoints = policy.minimumRestorePoints;

    if (minimumRestorePoints < 1) {
      result.skipped += 1;
      continue;
    }

    const localBackups = listAccountBackups(backupDirectory, userId);

    const localBackupMap = new Map(
      localBackups.map((backup) => [backup.id, backup]),
    );

        let restorePointCount = localBackups.length;

    const executions = getExecutions.all(userId);

    const hasPendingReconciliation = executions.some(
      (execution) =>
        execution.retention_status === "cloud_deleted" &&
        !localBackupMap.has(execution.backup_id),
    );

    if (
      restorePointCount <= minimumRestorePoints &&
      !hasPendingReconciliation
    ) {
      result.skipped += 1;
      continue;
    }

      for (const execution of executions) {
        assertLease();
        result.examined += 1;

        const backup = localBackupMap.get(execution.backup_id);

      // Cloud deletion was already confirmed. If the local file is now
      // missing, the previous local deletion likely succeeded but its
      // database update did not. Reconcile the execution record.
      if (!backup && execution.retention_status === "cloud_deleted") {
        updateExecution(db, execution, {
          status: "deleted",
          attemptedAt: now.toISOString(),
          error: null,
          deletedAt: now.toISOString(),
        });

        result.deleted += 1;
        continue;
      }

      if (!backup || backup.backupType !== "scheduled") {
        result.skipped += 1;
        continue;
      }

      const expectedObjectName = expectedCloudObjectName(
        userId,
        execution.backup_id,
      );

      if (execution.remote_object_name !== expectedObjectName) {
        result.skipped += 1;
        continue;
      }

      const retentionDays = Number(execution.retention_days);

      if (!Number.isInteger(retentionDays) || retentionDays < 1) {
        result.skipped += 1;
        continue;
      }

      const createdAt = Date.parse(backup.createdAt);

      if (!Number.isFinite(createdAt)) {
        result.skipped += 1;
        continue;
      }

      const ageMs = now.getTime() - createdAt;
      const retentionMs = retentionDays * 24 * 60 * 60 * 1000;

      if (ageMs < retentionMs) {
        result.skipped += 1;
        continue;
      }

      if (restorePointCount <= minimumRestorePoints) {
        result.skipped += 1;
        continue;
      }

      const previousStatus = execution.retention_status || "active";

      if (
        !isRetryDue(execution.retention_attempted_at, now)
      ) {
        result.skipped += 1;
        continue;
      }

      const attemptedAt = now.toISOString();
      let cloudDeleted = previousStatus === "cloud_deleted";

      try {
        if (previousStatus !== "cloud_deleted") {
          updateExecution(db, execution, {
            status: "active",
            attemptedAt,
            error: null,
            deletedAt: null,
          });

          const cloudResult = await deleteCloudBackup(
            userId,
            execution.backup_id,
          );

          if (
            !cloudResult?.deleted ||
            cloudResult.alreadyMissing === true ||
            cloudResult.objectName !== expectedObjectName
          ) {
            throw new Error(
              "Cloud backup deletion could not be verified.",
            );
          }

          // Record this immediately so a database update failure
          // cannot make us repeat an already successful cloud deletion.
          cloudDeleted = true;
          result.cloudDeleted += 1;

          updateExecution(db, execution, {
            status: "cloud_deleted",
            attemptedAt,
            error: null,
            deletedAt: null,
          });
        }

        // The cloud copy has been deleted successfully.
        // Confirm lease ownership before removing the local copy.
        assertLease();

        // Only now is it safe to remove the local copy.
        deleteLocalBackup(
          backupDirectory,
          execution.backup_id,
          userId,
        );

        updateExecution(db, execution, {
          status: "deleted",
          attemptedAt,
          error: null,
          deletedAt: now.toISOString(),
        });

        localBackupMap.delete(execution.backup_id);
        restorePointCount -= 1;
        result.deleted += 1;
      } catch (error) {
        const message = safeErrorMessage(error);

        const currentStatus = cloudDeleted ? "cloud_deleted" : "failed";

        updateExecution(db, execution, {
          status: currentStatus,
          attemptedAt,
          error: message,
          deletedAt: null,
        });

        result.failed += 1;
      }
    }
  }

  return result;
}