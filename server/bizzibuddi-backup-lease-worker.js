
import { parentPort, workerData } from "node:worker_threads";
import { DatabaseSync } from "node:sqlite";

const { dbPath, ownerToken, leaseDurationMs = 90_000, heartbeatIntervalMs = 20_000 } = workerData;

let db;
let stopped = false;

function renewLease() {
  if (stopped) return;

  try {
    const now = new Date();
    const nowIso = now.toISOString();
    const expiresAt = new Date(now.getTime() + leaseDurationMs).toISOString();

    const result = db.prepare(`
      UPDATE bizzibuddi_backup_scheduler_lease
      SET expires_at = ?, updated_at = ?
      WHERE id = 1
        AND owner_token = ?
        AND expires_at > ?
    `).run(expiresAt, nowIso, ownerToken, nowIso);

    if (result.changes !== 1) {
      parentPort.postMessage({ type: "lease-lost" });
      stop();
      return;
    }

    parentPort.postMessage({ type: "lease-renewed", expiresAt });
    } catch (error) {
    parentPort.postMessage({
      type: "lease-error",
      message: String(error?.message || error),
    });
    stop();
  }
}

let heartbeatTimer;

function stop() {
  if (stopped) return;

  stopped = true;
  clearInterval(heartbeatTimer);

  if (db) {
    db.close();
    db = null;
  }

  parentPort.close();
}

try {
  if (!dbPath || !ownerToken) {
    throw new Error("The lease worker requires a database path and owner token.");
  }

  db = new DatabaseSync(dbPath);
  db.exec("PRAGMA busy_timeout = 5000");

  renewLease();

  if (!stopped) {
    heartbeatTimer = setInterval(renewLease, heartbeatIntervalMs);
    parentPort.postMessage({ type: "ready" });
  }
} catch (error) {
  parentPort.postMessage({
    type: "lease-error",
    message: String(error?.message || error),
  });
  stop();
}

parentPort.on("message", (message) => {
  if (message?.type === "stop") {
    stop();
  }
});
