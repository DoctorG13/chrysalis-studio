
import assert from "node:assert/strict";
import { createHash, randomBytes } from "node:crypto";
import { DatabaseSync } from "node:sqlite";
import { Readable } from "node:stream";
import {
  mkdtempSync,
  mkdirSync,
  rmSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const accountA = "api-test-account-a";
const accountB = "api-test-account-b";
const basePath = "/api/bizzibuddi/auth/backup-schedules";

const temporaryDirectory = mkdtempSync(
  join(tmpdir(), "bizzibuddi-backup-api-")
);

const dataDirectory = join(temporaryDirectory, "data");
mkdirSync(dataDirectory, { recursive: true });

process.env.CHRYSALIS_DATA_DIR = dataDirectory;

const databasePath = join(dataDirectory, "chrysalis.db");
const bootstrapDb = new DatabaseSync(databasePath);

function createSchema() {
  bootstrapDb.exec(`
    PRAGMA foreign_keys = ON;

    CREATE TABLE users (
      id TEXT PRIMARY KEY,
      email TEXT,
      username TEXT,
      display_name TEXT,
      status TEXT NOT NULL DEFAULT 'active'
    );

    INSERT INTO users (id, email, username, display_name, status)
    VALUES
      ('${accountA}', 'a@example.test', 'accounta', 'Account A', 'active'),
      ('${accountB}', 'b@example.test', 'accountb', 'Account B', 'active');

    CREATE TABLE bizzibuddi_sessions (
      token_hash TEXT PRIMARY KEY,
      user_id TEXT NOT NULL,
      expires_at TEXT NOT NULL,
      created_at TEXT NOT NULL,
      FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
    );

    CREATE TABLE bizzibuddi_backup_schedules (
      id TEXT PRIMARY KEY,
      user_id TEXT NOT NULL,
      schedule_type TEXT NOT NULL
        CHECK (schedule_type IN ('once', 'daily', 'weekly', 'monthly')),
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

function createSession(userId) {
  const token = randomBytes(32).toString("base64url");
  const tokenHash = createHash("sha256").update(token).digest("hex");

  bootstrapDb.prepare(`
    INSERT INTO bizzibuddi_sessions (
      token_hash,
      user_id,
      expires_at,
      created_at
    ) VALUES (?, ?, ?, ?)
  `).run(
    tokenHash,
    userId,
    "2099-12-31T23:59:59.000Z",
    new Date().toISOString()
  );

  return token;
}

function makeRequest(method, url, token, payload) {
  const body = payload === undefined
    ? ""
    : JSON.stringify(payload);

  const request = Readable.from(body ? [body] : []);

  request.method = method;
  request.url = url;
  request.headers = {
    host: "localhost",
    cookie: token ? `bizzibuddi_session=${token}` : "",
    "content-type": "application/json",
  };
  request.socket = { remoteAddress: "127.0.0.1" };

  return request;
}

async function callApi(handler, method, url, token, payload) {
  const request = makeRequest(method, url, token, payload);

  const response = {
    statusCode: null,
    headers: {},
    body: "",
    writeHead(statusCode, headers) {
      this.statusCode = statusCode;
      this.headers = headers;
    },
    end(body = "") {
      this.body = body;
    },
  };

  await handler(request, response);

  return {
    status: response.statusCode,
    headers: response.headers,
    body: response.body ? JSON.parse(response.body) : {},
  };
}

let authModule;

try {
  createSchema();

  const tokenA = createSession(accountA);
  const tokenB = createSession(accountB);

  bootstrapDb.close();

  authModule = await import("../server/bizzibuddi-auth.js");

  const { handleBizziBuddiAuthRequest } = authModule;

  // Unauthenticated requests must be rejected.
  const unauthenticated = await callApi(
    handleBizziBuddiAuthRequest,
    "GET",
    basePath,
    null
  );

  assert.equal(unauthenticated.status, 401);

  // Account A creates a schedule.
  const created = await callApi(
    handleBizziBuddiAuthRequest,
    "POST",
    basePath,
    tokenA,
    {
      scheduleType: "daily",
      timeOfDay: "09:00",
    }
  );

  assert.equal(created.status, 201);
  assert.equal(created.body.ok, true);
  assert.equal(created.body.schedule.scheduleType, "daily");
  assert.equal(created.body.schedule.timeOfDay, "09:00");
  assert.equal(
    created.body.schedule.timezone,
    "Australia/Brisbane"
  );

  const scheduleId = created.body.schedule.id;
  assert.ok(scheduleId);

  // Account A can see its own schedule.
  const accountAList = await callApi(
    handleBizziBuddiAuthRequest,
    "GET",
    basePath,
    tokenA
  );

  assert.equal(accountAList.status, 200);
  assert.equal(accountAList.body.schedules.length, 1);
  assert.equal(accountAList.body.schedules[0].id, scheduleId);

  // Account B must not see Account A's schedule.
  const accountBList = await callApi(
    handleBizziBuddiAuthRequest,
    "GET",
    basePath,
    tokenB
  );

  assert.equal(accountBList.status, 200);
  assert.equal(accountBList.body.schedules.length, 0);

  // Account B must not be able to update Account A's schedule.
  const crossAccountUpdate = await callApi(
    handleBizziBuddiAuthRequest,
    "PUT",
    `${basePath}/${scheduleId}`,
    tokenB,
    {
      scheduleType: "daily",
      timeOfDay: "11:00",
    }
  );

  assert.equal(crossAccountUpdate.status, 404);

  // Account B must not be able to pause Account A's schedule.
  const crossAccountPause = await callApi(
    handleBizziBuddiAuthRequest,
    "POST",
    `${basePath}/${scheduleId}/pause`,
    tokenB
  );

  assert.equal(crossAccountPause.status, 404);

  // Account A can update its schedule.
  const updated = await callApi(
    handleBizziBuddiAuthRequest,
    "PUT",
    `${basePath}/${scheduleId}`,
    tokenA,
    {
      scheduleType: "weekly",
      weekday: 5,
      timeOfDay: "14:15",
      retentionDays: 90,
      minimumRestorePoints: 12,
    }
  );

  assert.equal(updated.status, 200);
  assert.equal(updated.body.schedule.scheduleType, "weekly");
  assert.equal(updated.body.schedule.weekday, 5);
  assert.equal(updated.body.schedule.timeOfDay, "14:15");
  assert.equal(updated.body.schedule.retentionDays, 90);
  assert.equal(updated.body.schedule.minimumRestorePoints, 12);

  // Account A can pause its schedule.
  const paused = await callApi(
    handleBizziBuddiAuthRequest,
    "POST",
    `${basePath}/${scheduleId}/pause`,
    tokenA
  );

  assert.equal(paused.status, 200);
  assert.equal(paused.body.schedule.enabled, false);
  assert.equal(paused.body.schedule.status, "paused");

  // Account A can resume its schedule.
  const resumed = await callApi(
    handleBizziBuddiAuthRequest,
    "POST",
    `${basePath}/${scheduleId}/resume`,
    tokenA
  );

  assert.equal(resumed.status, 200);
  assert.equal(resumed.body.schedule.enabled, true);
  assert.equal(resumed.body.schedule.status, "active");

  // Unauthenticated users must not be able to remove schedules.
  const unauthenticatedDelete = await callApi(
    handleBizziBuddiAuthRequest,
    "DELETE",
    `${basePath}/${scheduleId}`,
    null
  );

  assert.equal(unauthenticatedDelete.status, 401);

  // Account B must not be able to remove Account A's schedule.
  const crossAccountDelete = await callApi(
    handleBizziBuddiAuthRequest,
    "DELETE",
    `${basePath}/${scheduleId}`,
    tokenB
  );

  assert.equal(crossAccountDelete.status, 404);

  // Create execution history to verify removal preserves it.
  const verificationDb = new DatabaseSync(databasePath);

  verificationDb.prepare(`
    INSERT INTO bizzibuddi_backup_executions (
      id,
      schedule_id,
      user_id,
      occurrence_key,
      status,
      created_at,
      updated_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?)
  `).run(
    "api-test-execution",
    scheduleId,
    accountA,
    "api-test-occurrence",
    "completed",
    new Date().toISOString(),
    new Date().toISOString()
  );

  // Account A can remove its own schedule.
  const removed = await callApi(
    handleBizziBuddiAuthRequest,
    "DELETE",
    `${basePath}/${scheduleId}`,
    tokenA
  );

  assert.equal(removed.status, 200);
  assert.equal(removed.body.ok, true);

  // The schedule is soft-deleted, not physically deleted.
  const removedSchedule = verificationDb.prepare(`
    SELECT deleted_at, enabled, next_run_at
    FROM bizzibuddi_backup_schedules
    WHERE id = ?
      AND user_id = ?
  `).get(scheduleId, accountA);

  assert.ok(removedSchedule);
  assert.ok(removedSchedule.deleted_at);
  assert.equal(removedSchedule.enabled, 0);
  assert.equal(removedSchedule.next_run_at, null);

  // Existing execution history must remain intact.
  const preservedExecution = verificationDb.prepare(`
    SELECT *
    FROM bizzibuddi_backup_executions
    WHERE id = ?
  `).get("api-test-execution");

  assert.ok(preservedExecution);
  assert.equal(preservedExecution.status, "completed");

  // Removed schedules must no longer appear in the account's list.
  const listAfterRemoval = await callApi(
    handleBizziBuddiAuthRequest,
    "GET",
    basePath,
    tokenA
  );

  assert.equal(listAfterRemoval.status, 200);
  assert.equal(listAfterRemoval.body.schedules.length, 0);

  // Once-Off schedules retain their selected date, time, and timezone.
  const onceOff = await callApi(
    handleBizziBuddiAuthRequest,
    "POST",
    basePath,
    tokenA,
    {
      scheduleType: "once",
      scheduledAt: "2099-06-15T09:30",
      timezone: "Australia/Brisbane",
    }
  );

  assert.equal(onceOff.status, 201);
  assert.equal(onceOff.body.schedule.scheduleType, "once");
  assert.equal(onceOff.body.schedule.scheduledAt, "2099-06-15T09:30");
  assert.equal(onceOff.body.schedule.timeOfDay, "09:30");
  assert.equal(onceOff.body.schedule.timezone, "Australia/Brisbane");
  assert.equal(onceOff.body.schedule.nextRunAt, "2099-06-14T23:30:00.000Z");

  const onceOffId = onceOff.body.schedule.id;
  assert.ok(onceOffId);

  // Updating a Once-Off schedule must preserve the new date and timezone.
  const updatedOnceOff = await callApi(
    handleBizziBuddiAuthRequest,
    "PUT",
    `${basePath}/${onceOffId}`,
    tokenA,
    {
      scheduleType: "once",
      scheduledAt: "2099-06-16T10:45",
      timezone: "Pacific/Auckland",
    }
  );

  assert.equal(updatedOnceOff.status, 200);
  assert.equal(updatedOnceOff.body.schedule.scheduleType, "once");
  assert.equal(updatedOnceOff.body.schedule.scheduledAt, "2099-06-16T10:45");
  assert.equal(updatedOnceOff.body.schedule.timeOfDay, "10:45");
  assert.equal(updatedOnceOff.body.schedule.timezone, "Pacific/Auckland");
  assert.equal(updatedOnceOff.body.schedule.nextRunAt, "2099-06-15T22:45:00.000Z");

  const removedOnceOff = await callApi(
    handleBizziBuddiAuthRequest,
    "DELETE",
    `${basePath}/${onceOffId}`,
    tokenA
  );

  assert.equal(removedOnceOff.status, 200);
  verificationDb.close();

  // Invalid schedule data must be rejected.

  const invalid = await callApi(
    handleBizziBuddiAuthRequest,
    "POST",
    basePath,
    tokenA,
    {
      scheduleType: "fortnightly",
      timeOfDay: "25:99",
    }
  );

  assert.equal(invalid.status, 400);

  // A completed schedule belonging to another account remains inaccessible.
  const finalAccountBList = await callApi(
    handleBizziBuddiAuthRequest,
    "GET",
    basePath,
    tokenB
  );

  assert.equal(finalAccountBList.body.schedules.length, 0);

  console.log("BizziBuddi backup schedule API tests passed.");
} finally {
  try {
    authModule?.closeBizziBuddiAuthDatabase();
  } catch {
    // The database may already have been closed.
  }

  try {
    bootstrapDb.close();
  } catch {
    // It may already have been closed.
  }

  rmSync(temporaryDirectory, {
    recursive: true,
    force: true,
  });
}
