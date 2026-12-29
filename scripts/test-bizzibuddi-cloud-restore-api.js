
import assert from "node:assert/strict";
import { createHash, randomBytes } from "node:crypto";
import { DatabaseSync } from "node:sqlite";
import { Readable } from "node:stream";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import {
  createAccountBackup,
} from "../server/bizzibuddi-account-backups.js";

const accountA = "cloud-restore-account-a";
const accountB = "cloud-restore-account-b";
const basePath = "/api/bizzibuddi/auth/cloud-backups";

const tables = [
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

const temporaryDirectory = mkdtempSync(
  join(tmpdir(), "bizzibuddi-cloud-restore-api-")
);

const dataDirectory = join(temporaryDirectory, "data");
const backupDirectory = join(dataDirectory, "backups");
const databasePath = join(dataDirectory, "chrysalis.db");

mkdirSync(dataDirectory, { recursive: true });
mkdirSync(backupDirectory, { recursive: true });

process.env.CHRYSALIS_DATA_DIR = dataDirectory;

const bootstrapDb = new DatabaseSync(databasePath);

const photoId = "11111111-1111-4111-8111-111111111111";
const photoName = `${photoId}.png`;
const photoBytes = Buffer.from("cloud-restore-original-photo");
const logoBytes = Buffer.from("cloud-restore-original-logo");

function createLegacyArchiveTable() {
  bootstrapDb.exec(`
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
}

function createLegacyMetadataTable() {
  bootstrapDb.exec(`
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
}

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

    CREATE TABLE workspaces (
      id TEXT PRIMARY KEY,
      owner_user_id TEXT UNIQUE,
      name TEXT,
      business_type TEXT,
      terminology_json TEXT,
      business_phone TEXT,
      business_email TEXT,
      business_address TEXT,
      business_website TEXT,
      default_hourly_rate_cents INTEGER,
      default_charge_out_hourly_rate_cents INTEGER,
      tax_registered INTEGER,
      tax_label TEXT,
      tax_rate_basis_points INTEGER,
      tax_registration_number TEXT,
      payment_bank_account_name TEXT,
      payment_bank_bsb TEXT,
      payment_bank_account_number TEXT,
      payment_payid TEXT,
      payment_instructions TEXT,
      payment_methods_json TEXT,
      accent_color TEXT,
      appearance_mode TEXT,
      status_colours_json TEXT,
      updated_at TEXT
    );

    INSERT INTO workspaces (
      id, owner_user_id, name, status_colours_json, updated_at
    ) VALUES
      ('workspace-a', '${accountA}', 'Original business',
       '{"appointment":"#123456"}', '2026-12-01T00:00:00.000Z'),
      ('workspace-b', '${accountB}', 'Other business',
       '{"appointment":"#abcdef"}', '2026-12-01T00:00:00.000Z');
  `);

  for (const table of tables) {
    if (table === "bizzibuddi_job_photos") {
      bootstrapDb.exec(`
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
      createLegacyArchiveTable();
    } else if (table === "bizzibuddi_legacy_metadata") {
      createLegacyMetadataTable();
    } else {
      bootstrapDb.exec(`
        CREATE TABLE "${table}" (
          id TEXT PRIMARY KEY,
          user_id TEXT NOT NULL,
          payload TEXT NOT NULL DEFAULT ''
        )
      `);
    }
  }
}

function insertRow(table, id, userId, payload) {
  if (table === "bizzibuddi_job_photos") {
    bootstrapDb.prepare(`
      INSERT INTO bizzibuddi_job_photos (
        id, user_id, job_id, category, caption, storage_name,
        content_type, file_size, created_at, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `).run(
      id,
      userId,
      "job-a",
      "Before",
      "Original photo",
      photoName,
      "image/png",
      photoBytes.length,
      "2026-12-01T00:00:00.000Z",
      "2026-12-01T00:00:00.000Z"
    );
    return;
  }

  if (table === "bizzibuddi_legacy_archive") {
    bootstrapDb.prepare(`
      INSERT INTO bizzibuddi_legacy_archive (
        id, user_id, source_table, source_id, raw_json,
        raw_sha256, excluded_from_live, exclusion_reason, archived_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
    `).run(
      id, userId, "clients", "legacy-client-1",
      payload, `sha256-${id}`, 0, "",
      "2026-12-01T00:00:00.000Z"
    );
    return;
  }

  if (table === "bizzibuddi_legacy_metadata") {
    bootstrapDb.prepare(`
      INSERT INTO bizzibuddi_legacy_metadata (
        id, user_id, entity_type, entity_id, source_table,
        source_id, metadata_json, created_at, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
    `).run(
      id, userId, "person", "legacy-client-1",
      "clients", "legacy-client-1", payload,
      "2026-12-01T00:00:00.000Z",
      "2026-12-01T00:00:00.000Z"
    );
    return;
  }

  bootstrapDb.prepare(`
    INSERT INTO "${table}" (id, user_id, payload)
    VALUES (?, ?, ?)
  `).run(id, userId, payload);
}

function createSession(userId) {
  const token = randomBytes(32).toString("base64url");
  const tokenHash = createHash("sha256").update(token).digest("hex");

  bootstrapDb.prepare(`
    INSERT INTO bizzibuddi_sessions (
      token_hash, user_id, expires_at, created_at
    ) VALUES (?, ?, ?, ?)
  `).run(
    tokenHash,
    userId,
    "2099-12-31T23:59:59.000Z",
    new Date().toISOString()
  );

  return token;
}

function makeRequest(method, url, token) {
  const request = Readable.from([]);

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

async function callApi(handler, method, url, token, dependencies = {}) {
  const request = makeRequest(method, url, token);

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

  await handler(request, response, dependencies);

  return {
    status: response.statusCode,
    headers: response.headers,
    body: response.body ? JSON.parse(response.body) : {},
  };
}

let authModule;

try {
  createSchema();

  insertRow("bizzibuddi_people", "person-a", accountA, "original");
  insertRow("bizzibuddi_jobs", "job-a-row", accountA, "original");
  insertRow("bizzibuddi_jobs", "job-b-row", accountB, "must-survive");
  insertRow("bizzibuddi_legacy_archive", "archive-a", accountA, "original archive");
  insertRow("bizzibuddi_legacy_metadata", "metadata-a", accountA, "original metadata");
  insertRow("bizzibuddi_job_photos", photoId, accountA, "");

  const photoPath = join(
    dataDirectory,
    "job-photos",
    accountA,
    "job-a",
    photoName
  );
  const logoPath = join(
    dataDirectory,
    "business-logos",
    `${accountA}.img`
  );

  mkdirSync(join(dataDirectory, "job-photos", accountA, "job-a"), {
    recursive: true,
  });
  mkdirSync(join(dataDirectory, "business-logos"), {
    recursive: true,
  });

  writeFileSync(photoPath, photoBytes);
  writeFileSync(logoPath, logoBytes);

  const backup = createAccountBackup(
    bootstrapDb,
    accountA,
    dataDirectory,
    backupDirectory,
    "Cloud restore API test",
    "scheduled"
  );

  const backupPath = join(backupDirectory, backup.id);

  // Change the live data so a successful restore has something to repair.
  bootstrapDb.prepare(`
    UPDATE workspaces SET name = ? WHERE owner_user_id = ?
  `).run("Changed business", accountA);

  bootstrapDb.prepare(`
    UPDATE bizzibuddi_people SET payload = ? WHERE id = ?
  `).run("changed", "person-a");

  const changedPhotoBytes = Buffer.from("changed-photo");
    writeFileSync(photoPath, changedPhotoBytes);

    bootstrapDb.prepare(`
        UPDATE bizzibuddi_job_photos
        SET file_size = ?, updated_at = ?
        WHERE id = ? AND user_id = ?
    `).run(
    changedPhotoBytes.length,
    "2026-12-02T00:00:00.000Z",
    photoId,
    accountA
);
  writeFileSync(logoPath, Buffer.from("changed-logo"));

  const tokenA = createSession(accountA);
  const tokenB = createSession(accountB);

  bootstrapDb.close();

  authModule = await import("../server/bizzibuddi-auth.js");

  const { handleBizziBuddiAuthRequest } = authModule;
  const restorePath = `${basePath}/${encodeURIComponent(backup.id)}/restore`;
  // Cloud backup listing must be authenticated and scoped to the session user.
  let unauthenticatedListerCalled = false;

  const listingUnauthenticated = await callApi(
    handleBizziBuddiAuthRequest,
    "GET",
    basePath,
    null,
    {
      createGoogleCloudBackupLister: () => {
        unauthenticatedListerCalled = true;
        throw new Error("Lister must not be called.");
      },
    }
  );

  assert.equal(listingUnauthenticated.status, 401);
  assert.equal(listingUnauthenticated.body.ok, false);
  assert.equal(unauthenticatedListerCalled, false);

  const listingAccountCalls = [];

  const listingFactory = () => async (userId) => {
    listingAccountCalls.push(userId);

    if (userId === accountA) {
      return [{ id: "backup-account-a" }];
    }

    if (userId === accountB) {
      return [{ id: "backup-account-b" }];
    }

    throw new Error("Unexpected account ID supplied to backup lister.");
  };

  // Supplying Account B in the query must not change Account A's scope.
  const listingA = await callApi(
    handleBizziBuddiAuthRequest,
    "GET",
    `${basePath}?accountId=${encodeURIComponent(accountB)}`,
    tokenA,
    {
      createGoogleCloudBackupLister: listingFactory,
    }
  );

  assert.equal(listingA.status, 200);
  assert.equal(listingA.body.ok, true);
  assert.equal(listingA.body.source, "cloud");
  assert.deepEqual(listingA.body.backups, [
    { id: "backup-account-a" },
  ]);

  // Account B receives only its own backups.
  const listingB = await callApi(
    handleBizziBuddiAuthRequest,
    "GET",
    basePath,
    tokenB,
    {
      createGoogleCloudBackupLister: listingFactory,
    }
  );

  assert.equal(listingB.status, 200);
  assert.equal(listingB.body.ok, true);
  assert.deepEqual(listingB.body.backups, [
    { id: "backup-account-b" },
  ]);

  assert.deepEqual(listingAccountCalls, [accountA, accountB]);

  console.log("PASS: authenticated cloud backup listing is account-scoped");

  // Unauthenticated requests must be rejected before cloud download.
  let downloaderCalled = false;

  const unauthenticated = await callApi(
    handleBizziBuddiAuthRequest,
    "POST",
    restorePath,
    null,
    {
      createGoogleCloudBackupDownloader: () => {
        downloaderCalled = true;
        throw new Error("Downloader must not be called.");
      },
    }
  );

  assert.equal(unauthenticated.status, 401);
  assert.equal(downloaderCalled, false);

  // The mock cloud downloader copies the encrypted-cloud test's
  // already-validated backup package into the temporary restore directory.
  let crossAccountTemporaryDirectory = null;

  const mockDownloaderFactory = ({ destinationDirectory }) => {
    crossAccountTemporaryDirectory = destinationDirectory;

    return async (userId, requestedBackupId) => {
      assert.equal(requestedBackupId, backup.id);

      writeFileSync(
        join(destinationDirectory, requestedBackupId),
        readFileSync(backupPath)
      );

      return {
        verified: true,
        id: requestedBackupId,
        checksum: backup.checksum,
        size: backup.size,
      };
    };
  };

  // Account B must not restore Account A's backup.
  const crossAccount = await callApi(
    handleBizziBuddiAuthRequest,
    "POST",
    restorePath,
    tokenB,
    {
      createGoogleCloudBackupDownloader: mockDownloaderFactory,
    }
  );

  assert.notEqual(crossAccount.status, 200);
  assert.equal(crossAccount.body.ok, false);
  assert.ok(crossAccountTemporaryDirectory);
  assert.equal(existsSync(crossAccountTemporaryDirectory), false);

  // Cloud validation must not restore or modify the live database.
  const validatePath = `${basePath}/${encodeURIComponent(backup.id)}/validate`;

  let validationUnauthenticatedDownloaderCalled = false;

  const validationUnauthenticated = await callApi(
    handleBizziBuddiAuthRequest,
    "POST",
    validatePath,
    null,
    {
      createGoogleCloudBackupDownloader: () => {
        validationUnauthenticatedDownloaderCalled = true;
        throw new Error("Downloader must not be called.");
      },
    }
  );

  assert.equal(validationUnauthenticated.status, 401);
  assert.equal(validationUnauthenticatedDownloaderCalled, false);

  let validationTemporaryDirectory = null;

  const validationDownloaderFactory = ({ destinationDirectory }) => {
    validationTemporaryDirectory = destinationDirectory;

    return async (userId, requestedBackupId) => {
      assert.equal(userId, accountA);
      assert.equal(requestedBackupId, backup.id);

      writeFileSync(
        join(destinationDirectory, requestedBackupId),
        readFileSync(backupPath)
      );

      return {
        verified: true,
        id: requestedBackupId,
        checksum: backup.checksum,
        size: backup.size,
      };
    };
  };

  const validated = await callApi(
    handleBizziBuddiAuthRequest,
    "POST",
    validatePath,
    tokenA,
    {
      createGoogleCloudBackupDownloader: validationDownloaderFactory,
    }
  );

  assert.equal(validated.status, 200);
  assert.equal(validated.body.ok, true);
  assert.equal(validated.body.source, "cloud");
  assert.equal(validated.body.validated, true);
  assert.ok(validated.body.validation);
  assert.ok(validationTemporaryDirectory);
  assert.equal(existsSync(validationTemporaryDirectory), false);

  let validationCrossAccountTemporaryDirectory = null;

  const validationCrossAccount = await callApi(
    handleBizziBuddiAuthRequest,
    "POST",
    validatePath,
    tokenB,
    {
      createGoogleCloudBackupDownloader: ({ destinationDirectory }) => {
        validationCrossAccountTemporaryDirectory = destinationDirectory;

        return async (userId, requestedBackupId) => {
          writeFileSync(
            join(destinationDirectory, requestedBackupId),
            readFileSync(backupPath)
          );

          return {
            verified: true,
            id: requestedBackupId,
            checksum: backup.checksum,
            size: backup.size,
          };
        };
      },
    }
  );

  assert.notEqual(validationCrossAccount.status, 200);
  assert.equal(validationCrossAccount.body.ok, false);
  assert.ok(validationCrossAccountTemporaryDirectory);
  assert.equal(existsSync(validationCrossAccountTemporaryDirectory), false);

  let validationFailedTemporaryDirectory = null;

  const validationFailedDownload = await callApi(
    handleBizziBuddiAuthRequest,
    "POST",
    validatePath,
    tokenA,
    {
      createGoogleCloudBackupDownloader: ({ destinationDirectory }) => {
        validationFailedTemporaryDirectory = destinationDirectory;

        return async () => {
          throw new Error("Simulated validation download failure.");
        };
      },
    }
  );

  assert.notEqual(validationFailedDownload.status, 200);
  assert.equal(validationFailedDownload.body.ok, false);
  assert.ok(validationFailedTemporaryDirectory);
  assert.equal(existsSync(validationFailedTemporaryDirectory), false);

  const validationDb = new DatabaseSync(databasePath);

  assert.equal(
    validationDb.prepare(`
      SELECT name FROM workspaces WHERE owner_user_id = ?
    `).get(accountA).name,
    "Changed business"
  );

  assert.equal(
    validationDb.prepare(`
      SELECT payload FROM bizzibuddi_people WHERE id = ?
    `).get("person-a").payload,
    "changed"
  );

  validationDb.close();
  // Account A can restore its own cloud backup.
  let restoreTemporaryDirectory = null;

  const accountADownloaderFactory = ({ destinationDirectory }) => {
    restoreTemporaryDirectory = destinationDirectory;

    return async (userId, requestedBackupId) => {
      assert.equal(userId, accountA);
      assert.equal(requestedBackupId, backup.id);

      writeFileSync(
        join(destinationDirectory, requestedBackupId),
        readFileSync(backupPath)
      );

      return {
        verified: true,
        id: requestedBackupId,
        checksum: backup.checksum,
        size: backup.size,
      };
    };
  };

  const restored = await callApi(
    handleBizziBuddiAuthRequest,
    "POST",
    restorePath,
    tokenA,
    {
      createGoogleCloudBackupDownloader: accountADownloaderFactory,
    }
  );

  assert.equal(restored.status, 200);
  assert.equal(restored.body.ok, true);
  assert.equal(restored.body.source, "cloud");
  assert.equal(restored.body.restored.restored, true);
  assert.equal(restored.body.photosRestored, true);
  assert.equal(restored.body.logoRestored, true);
  assert.ok(restored.body.safetyBackup);
  assert.equal(existsSync(restoreTemporaryDirectory), false);

  // Confirm the real SQLite database and files were restored.
  const verificationDb = new DatabaseSync(databasePath);

  assert.equal(
    verificationDb.prepare(`
      SELECT name FROM workspaces WHERE owner_user_id = ?
    `).get(accountA).name,
    "Original business"
  );

  assert.equal(
    verificationDb.prepare(`
      SELECT payload FROM bizzibuddi_people WHERE id = ?
    `).get("person-a").payload,
    "original"
  );

  assert.equal(
    verificationDb.prepare(`
      SELECT payload FROM bizzibuddi_jobs WHERE id = ?
    `).get("job-b-row").payload,
    "must-survive"
  );

  assert.deepEqual(readFileSync(photoPath), photoBytes);
  assert.deepEqual(readFileSync(logoPath), logoBytes);

  // A failed cloud download must also remove its temporary directory.
  let failedTemporaryDirectory = null;

  const failedDownload = await callApi(
    handleBizziBuddiAuthRequest,
    "POST",
    restorePath,
    tokenA,
    {
      createGoogleCloudBackupDownloader: ({ destinationDirectory }) => {
        failedTemporaryDirectory = destinationDirectory;

        return async () => {
          throw new Error("Simulated cloud download failure.");
        };
      },
    }
  );

  assert.notEqual(failedDownload.status, 200);
  assert.equal(failedDownload.body.ok, false);
  assert.ok(failedTemporaryDirectory);
  assert.equal(existsSync(failedTemporaryDirectory), false);

  verificationDb.close();

  console.log("BizziBuddi cloud restore API tests passed.");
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
