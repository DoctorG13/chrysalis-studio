import assert from "node:assert/strict";
import {
  existsSync,
  mkdtempSync,
  mkdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";

import { tmpdir } from "node:os";
import { join } from "node:path";
import { createHash, randomBytes } from "node:crypto";
import { Readable, Writable } from "node:stream";

import {
  encryptAccountBackup,
  decryptAccountBackup,
  createGoogleCloudBackupUploader,
  createGoogleCloudBackupDownloader,
  createGoogleCloudBackupDeleter,
  createGoogleCloudBackupLister,
} from "../server/bizzibuddi-cloud-backups.js";

const key = randomBytes(32);
const plaintext = Buffer.from(
  "BizziBuddi automated backup test data."
);

const backupId =
  "bizzibuddi-2026-12-19T02-00-00-000Z-12345678-abcd-1234-abcd-123456789012.bbbackup.gz";

function checksum(data) {
  return createHash("sha256").update(data).digest("hex");
}

function testEncryptionRoundTrip() {
  const encrypted = encryptAccountBackup(plaintext, key);

  assert.notDeepEqual(encrypted, plaintext);
  assert.deepEqual(decryptAccountBackup(encrypted, key), plaintext);

  console.log("PASS: encryption and decryption round trip");
}

function testEncryptionUsesDifferentIv() {
  const first = encryptAccountBackup(plaintext, key);
  const second = encryptAccountBackup(plaintext, key);

  assert.notDeepEqual(first, second);
  assert.deepEqual(decryptAccountBackup(first, key), plaintext);
  assert.deepEqual(decryptAccountBackup(second, key), plaintext);

  console.log("PASS: every encryption uses a fresh random IV");
}

function testTamperedBackupRejected() {
  const encrypted = encryptAccountBackup(plaintext, key);
  const tampered = Buffer.from(encrypted);

  tampered[tampered.length - 1] ^= 0xff;

  assert.throws(
    () => decryptAccountBackup(tampered, key),
    /decryption failed/i
  );

  console.log("PASS: tampered backup rejected");
}

function testWrongKeyRejected() {
  const encrypted = encryptAccountBackup(plaintext, key);
  const wrongKey = randomBytes(32);

  assert.throws(
    () => decryptAccountBackup(encrypted, wrongKey),
    /decryption failed/i
  );

  console.log("PASS: incorrect encryption key rejected");
}

function testInvalidEncryptionInputs() {
  assert.throws(
    () => encryptAccountBackup("not a buffer", key),
    /Buffer/
  );

  assert.throws(
    () => encryptAccountBackup(plaintext, Buffer.alloc(16)),
    /256-bit/
  );

  assert.throws(
    () => decryptAccountBackup(Buffer.from("invalid"), key),
    /invalid/i
  );

  console.log("PASS: invalid encryption inputs rejected");
}

function createMockStorage({ corruptDownload = false } = {}) {
  let shouldCorruptDownload = corruptDownload;
  const uploaded = new Map();

  const storageClient = {
    bucket(bucketName) {
      assert.equal(bucketName, "test-backup-bucket");

      return {
        file(objectName) {
          function storeObject(data, options) {
            uploaded.set(objectName, {
              data: Buffer.from(data),
              metadata: options.metadata,
            });
          }

          function getObjectData() {
            const object = uploaded.get(objectName);

            if (!object) {
              throw new Error("Mock cloud object was not uploaded.");
            }

            const data = Buffer.from(object.data);

            if (shouldCorruptDownload) {
              data[data.length - 1] ^= 0xff;
            }

            return data;
          }

          return {
            async save(data, options) {
              assert.equal(options.resumable, false);
              assert.equal(options.validation, "crc32c");

              storeObject(data, options);
            },

            createWriteStream(options) {
              assert.equal(options.resumable, false);
              assert.equal(options.validation, "crc32c");

              const chunks = [];

              return new Writable({
                write(chunk, encoding, callback) {
                  chunks.push(Buffer.from(chunk));
                  callback();
                },

                final(callback) {
                  storeObject(Buffer.concat(chunks), options);
                  callback();
                },
              });
            },

            async getMetadata() {
              const object = uploaded.get(objectName);

              if (!object) {
                throw new Error("Mock cloud object was not uploaded.");
              }

              return [{
                size: object.data.length,
                contentType: object.metadata.contentType,
                metadata: object.metadata.metadata,
              }];
            },

            async download() {
              return [getObjectData()];
            },

            async delete() {
              if (!uploaded.has(objectName)) {
                const error = new Error("Mock cloud object not found.");
                error.code = 404;
                throw error;
              }

              uploaded.delete(objectName);
            },

            createReadStream() {
              return Readable.from([getObjectData()]);
            },
          };
        },
      };
    },
  };

    return {
    storageClient,
    uploaded,
    setCorruptDownload(value) {
      shouldCorruptDownload = value;
    },
  };
}

function createTemporaryBackup() {
  const directory = mkdtempSync(
    join(tmpdir(), "bizzibuddi-cloud-backup-test-")
  );

  const backupDirectory = join(directory, "backups");

  mkdirSync(backupDirectory, { recursive: true });

  const backupPath = join(backupDirectory, backupId);

  writeFileSync(backupPath, plaintext);

  return {
    directory,
    backupDirectory,
    backupPath,
    backup: {
      id: backupId,
      checksum: checksum(plaintext),
    },
  };
}

async function testVerifiedCloudUpload() {
  const temporary = createTemporaryBackup();

  try {
    const { storageClient, uploaded } = createMockStorage();

    const uploader = createGoogleCloudBackupUploader({
      env: {
        GCS_BUCKET: "test-backup-bucket",
        BIZZIBUDDI_BACKUP_ENCRYPTION_KEY_BASE64:
          key.toString("base64"),
      },
      storageClient,
      backupDirectory: temporary.backupDirectory,
    });

    const result = await uploader(
      "account_123",
      temporary.backup
    );

    const expectedObjectName =
      `accounts/account_123/${backupId}.enc`;

    assert.equal(result.verified, true);
    assert.equal(result.objectName, expectedObjectName);
    assert.equal(
      uploaded.has(expectedObjectName),
      true
    );

    const stored = uploaded.get(expectedObjectName);

    assert.notDeepEqual(stored.data, plaintext);
    assert.equal(
      stored.metadata.metadata.encryptedSha256,
      checksum(stored.data)
    );

    assert.deepEqual(
      decryptAccountBackup(stored.data, key),
      readFileSync(temporary.backupPath)
    );

    console.log("PASS: encrypted cloud upload and remote verification");
  } finally {
    rmSync(temporary.directory, {
      recursive: true,
      force: true,
    });
  }
}


async function testVerifiedCloudDeletion() {
  const { storageClient, uploaded } = createMockStorage();
  const objectName = `accounts/account_123/${backupId}.enc`;

  uploaded.set(objectName, {
    data: Buffer.from("encrypted test data"),
    metadata: {},
  });

  const deleter = createGoogleCloudBackupDeleter({
    env: {
      GCS_BUCKET: "test-backup-bucket",
    },
    storageClient,
  });

  const result = await deleter("account_123", backupId);

  assert.equal(result.deleted, true);
  assert.equal(result.alreadyMissing, false);
  assert.equal(result.objectName, objectName);
  assert.equal(uploaded.has(objectName), false);

  console.log("PASS: verified cloud backup deletion");
}

async function testCloudDeletionAlreadyMissing() {
  const { storageClient, uploaded } = createMockStorage();

  const deleter = createGoogleCloudBackupDeleter({
    env: {
      GCS_BUCKET: "test-backup-bucket",
    },
    storageClient,
  });

  const result = await deleter("account_123", backupId);

  assert.equal(result.deleted, true);
  assert.equal(result.alreadyMissing, true);
  assert.equal(uploaded.size, 0);

  console.log("PASS: missing cloud backup treated as already deleted");
}

async function testCloudDeletionRejectsInvalidIdentifiers() {
  const { storageClient, uploaded } = createMockStorage();

  const deleter = createGoogleCloudBackupDeleter({
    env: {
      GCS_BUCKET: "test-backup-bucket",
    },
    storageClient,
  });

  await assert.rejects(
    () => deleter("../another-account", backupId),
    /Invalid account identifier/i
  );

  await assert.rejects(
    () => deleter("account_123", `../${backupId}`),
    /Invalid backup file identifier/i
  );

  assert.equal(uploaded.size, 0);

  console.log("PASS: cloud deletion rejects invalid account IDs and backup filenames");
}

async function testVerifiedCloudDownload() {
  const temporary = createTemporaryBackup();

  try {
    const { storageClient } = createMockStorage();

    const env = {
      GCS_BUCKET: "test-backup-bucket",
      BIZZIBUDDI_BACKUP_ENCRYPTION_KEY_BASE64:
        key.toString("base64"),
    };

    const uploader = createGoogleCloudBackupUploader({
      env,
      storageClient,
      backupDirectory: temporary.backupDirectory,
    });

    await uploader("account_123", temporary.backup);

    const restoreDirectory = join(
      temporary.directory,
      "restored"
    );

    mkdirSync(restoreDirectory);

    const downloader = createGoogleCloudBackupDownloader({
      env,
      storageClient,
      destinationDirectory: restoreDirectory,
    });

    const result = await downloader(
      "account_123",
      backupId
    );

    const recovered = readFileSync(
      join(restoreDirectory, backupId)
    );

    assert.equal(result.verified, true);
    assert.equal(result.id, backupId);
    assert.equal(result.checksum, checksum(plaintext));
    assert.equal(result.size, plaintext.length);
    assert.deepEqual(recovered, plaintext);

    console.log(
      "PASS: encrypted cloud backup downloaded, decrypted and verified"
    );
  } finally {
    rmSync(temporary.directory, {
      recursive: true,
      force: true,
    });
  }
}

async function testCorruptCloudUploadRejected() {
  const temporary = createTemporaryBackup();

  try {
    const { storageClient } = createMockStorage({
      corruptDownload: true,
    });

    const uploader = createGoogleCloudBackupUploader({
      env: {
        GCS_BUCKET: "test-backup-bucket",
        BIZZIBUDDI_BACKUP_ENCRYPTION_KEY_BASE64:
          key.toString("base64"),
      },
      storageClient,
      backupDirectory: temporary.backupDirectory,
    });

    await assert.rejects(
      () => uploader("account_123", temporary.backup),
      /integrity verification failed/i
    );

    console.log("PASS: corrupted remote upload rejected");
  } finally {
    rmSync(temporary.directory, {
      recursive: true,
      force: true,
    });
  }
}

async function testCorruptCloudDownloadRejected() {
  const temporary = createTemporaryBackup();

  try {
    const {
      storageClient,
      setCorruptDownload,
    } = createMockStorage();

    const env = {
      GCS_BUCKET: "test-backup-bucket",
      BIZZIBUDDI_BACKUP_ENCRYPTION_KEY_BASE64:
        key.toString("base64"),
    };

    const uploader = createGoogleCloudBackupUploader({
      env,
      storageClient,
      backupDirectory: temporary.backupDirectory,
    });

    await uploader("account_123", temporary.backup);

    setCorruptDownload(true);

    const restoreDirectory = join(
      temporary.directory,
      "corrupt-restore"
    );

    mkdirSync(restoreDirectory);

    const downloader = createGoogleCloudBackupDownloader({
      env,
      storageClient,
      destinationDirectory: restoreDirectory,
    });

    await assert.rejects(
      () => downloader("account_123", backupId),
      /integrity verification failed/i
    );

    assert.equal(
      existsSync(join(restoreDirectory, backupId)),
      false
    );

    assert.equal(
      existsSync(join(restoreDirectory, `${backupId}.part`)),
      false
    );

    console.log(
      "PASS: corrupted cloud download rejected without leaving a partial backup"
    );
  } finally {
    rmSync(temporary.directory, {
      recursive: true,
      force: true,
    });
  }
}


async function testCloudDownloadWrongKeyRejected() {
  const temporary = createTemporaryBackup();

  try {
    const { storageClient } = createMockStorage();

    const env = {
      GCS_BUCKET: "test-backup-bucket",
      BIZZIBUDDI_BACKUP_ENCRYPTION_KEY_BASE64:
        key.toString("base64"),
    };

    const uploader = createGoogleCloudBackupUploader({
      env,
      storageClient,
      backupDirectory: temporary.backupDirectory,
    });

    await uploader("account_123", temporary.backup);

    const restoreDirectory = join(
      temporary.directory,
      "wrong-key-restore"
    );

    mkdirSync(restoreDirectory);

    const downloader = createGoogleCloudBackupDownloader({
      env: {
        ...env,
        BIZZIBUDDI_BACKUP_ENCRYPTION_KEY_BASE64:
          randomBytes(32).toString("base64"),
      },
      storageClient,
      destinationDirectory: restoreDirectory,
    });

    await assert.rejects(
      () => downloader("account_123", backupId)
    );

    assert.equal(
      existsSync(join(restoreDirectory, backupId)),
      false
    );

    assert.equal(
      existsSync(join(restoreDirectory, `${backupId}.part`)),
      false
    );

    console.log(
      "PASS: cloud download rejected when the encryption key is incorrect"
    );
  } finally {
    rmSync(temporary.directory, {
      recursive: true,
      force: true,
    });
  }
}


async function testCloudDownloadRejectsInvalidIdentifiers() {
  const temporary = createTemporaryBackup();

  try {
    const { storageClient } = createMockStorage();

    const downloader = createGoogleCloudBackupDownloader({
      env: {
        GCS_BUCKET: "test-backup-bucket",
        BIZZIBUDDI_BACKUP_ENCRYPTION_KEY_BASE64:
          key.toString("base64"),
      },
      storageClient,
      destinationDirectory: temporary.backupDirectory,
    });

    await assert.rejects(
      () => downloader("../another-account", backupId),
      /Invalid account identifier/i
    );

    await assert.rejects(
      () => downloader("account_123", `../${backupId}`),
      /Invalid backup file identifier/i
    );

    assert.equal(
      existsSync(temporary.backupPath),
      true
    );

    console.log(
      "PASS: cloud download rejects invalid account IDs and backup filenames"
    );
  } finally {
    rmSync(temporary.directory, {
      recursive: true,
      force: true,
    });
  }
}

async function testInvalidBackupChecksumRejected() {
  const temporary = createTemporaryBackup();

  try {
    const { storageClient, uploaded } = createMockStorage();

    const uploader = createGoogleCloudBackupUploader({
      env: {
        GCS_BUCKET: "test-backup-bucket",
        BIZZIBUDDI_BACKUP_ENCRYPTION_KEY_BASE64:
          key.toString("base64"),
      },
      storageClient,
      backupDirectory: temporary.backupDirectory,
    });

    await assert.rejects(
      () => uploader("account_123", {
        ...temporary.backup,
        checksum: "incorrect-checksum",
      }),
      /checksum validation failed/i
    );

    assert.equal(uploaded.size, 0);

    console.log("PASS: invalid local checksum rejected before upload");
  } finally {
    rmSync(temporary.directory, {
      recursive: true,
      force: true,
    });
  }
}

async function testInvalidAccountRejected() {
  const temporary = createTemporaryBackup();

  try {
    const { storageClient, uploaded } = createMockStorage();

    const uploader = createGoogleCloudBackupUploader({
      env: {
        GCS_BUCKET: "test-backup-bucket",
        BIZZIBUDDI_BACKUP_ENCRYPTION_KEY_BASE64:
          key.toString("base64"),
      },
      storageClient,
      backupDirectory: temporary.backupDirectory,
    });

    await assert.rejects(
      () => uploader("../another-account", temporary.backup),
      /Invalid account identifier/
    );

    assert.equal(uploaded.size, 0);

    console.log("PASS: invalid account identifier rejected");
  } finally {
    rmSync(temporary.directory, {
      recursive: true,
      force: true,
    });
  }
}

async function testInvalidBackupIdRejected() {
  const temporary = createTemporaryBackup();

  try {
    const { storageClient, uploaded } = createMockStorage();

    const uploader = createGoogleCloudBackupUploader({
      env: {
        GCS_BUCKET: "test-backup-bucket",
        BIZZIBUDDI_BACKUP_ENCRYPTION_KEY_BASE64:
          key.toString("base64"),
      },
      storageClient,
      backupDirectory: temporary.backupDirectory,
    });

    await assert.rejects(
      () => uploader("account_123", {
        ...temporary.backup,
        id: `../${backupId}`,
      }),
      /Invalid backup file identifier/
    );

    assert.equal(uploaded.size, 0);

    console.log("PASS: manipulated backup filename rejected");
  } finally {
    rmSync(temporary.directory, {
      recursive: true,
      force: true,
    });
  }
}

async function testNonFileBackupRejected() {
  const temporary = createTemporaryBackup();

  try {
    rmSync(temporary.backupPath);
    mkdirSync(temporary.backupPath);

    const { storageClient, uploaded } = createMockStorage();

    const uploader = createGoogleCloudBackupUploader({
      env: {
        GCS_BUCKET: "test-backup-bucket",
        BIZZIBUDDI_BACKUP_ENCRYPTION_KEY_BASE64:
          key.toString("base64"),
      },
      storageClient,
      backupDirectory: temporary.backupDirectory,
    });

    await assert.rejects(
      () => uploader("account_123", temporary.backup),
      /not a safe regular file/i
    );

    assert.equal(uploaded.size, 0);

    console.log("PASS: non-file backup path rejected");
  } finally {
    rmSync(temporary.directory, {
      recursive: true,
      force: true,
    });
  }
}

function testInvalidServiceAccountCredentialsRejected() {
  const baseEnv = {
    GCS_BUCKET: "test-backup-bucket",
    BIZZIBUDDI_BACKUP_ENCRYPTION_KEY_BASE64:
      key.toString("base64"),
  };

  assert.throws(
    () => createGoogleCloudBackupUploader({
      env: {
        ...baseEnv,
        GCS_SERVICE_ACCOUNT_JSON_BASE64: "not-valid-base64!",
      },
      backupDirectory: "test-backups",
    }),
    /credentials have an invalid format/i
  );

  assert.throws(
    () => createGoogleCloudBackupUploader({
      env: {
        ...baseEnv,
        GCS_SERVICE_ACCOUNT_JSON_BASE64:
          Buffer.from("not valid JSON").toString("base64"),
      },
      backupDirectory: "test-backups",
    }),
    /credentials are invalid/i
  );

  assert.throws(
    () => createGoogleCloudBackupUploader({
      env: {
        ...baseEnv,
        GCS_SERVICE_ACCOUNT_JSON_BASE64:
          Buffer.from(JSON.stringify({
            type: "service_account",
            project_id: "test-project",
          })).toString("base64"),
      },
      backupDirectory: "test-backups",
    }),
    /credentials are incomplete/i
  );

  console.log("PASS: invalid service account credentials rejected");
}

function testMissingCloudConfigurationRejected() {
  assert.throws(
    () => createGoogleCloudBackupUploader({
      env: {},
      storageClient: {},
      backupDirectory: "test-backups",
    }),
    /bucket is not configured/i
  );

  assert.throws(
    () => createGoogleCloudBackupUploader({
      env: {
        GCS_BUCKET: "test-backup-bucket",
      },
      storageClient: {},
      backupDirectory: "test-backups",
    }),
    /encryption key is not configured/i
  );

  console.log("PASS: missing cloud configuration rejected");
}


async function testAccountScopedCloudBackupListing() {
  const accountA = "account_123";
  const accountB = "account_456";

  const validMetadata = (id) => ({
    size: 4096,
    contentType: "application/octet-stream",
    metadata: {
      format: "BBBACKUPENC1",
      version: "1",
      backupId: id,
      plaintextSha256: "a".repeat(64),
      encryptedSha256: "b".repeat(64),
    },
  });

  const olderId = backupId;
  const newerId =
    "bizzibuddi-2026-12-20T02-00-00-000Z-12345678-abcd-1234-abcd-123456789012.bbbackup.gz";

  const objects = [
    {
      name: `accounts/${accountA}/${olderId}.enc`,
      metadata: {
        ...validMetadata(olderId),
        timeCreated: "2026-12-19T02:00:00.000Z",
      },
    },
    {
      name: `accounts/${accountA}/${newerId}.enc`,
      metadata: {
        ...validMetadata(newerId),
        timeCreated: "2026-12-20T02:00:00.000Z",
      },
    },
    {
      name: `accounts/${accountA}/invalid-name.enc`,
      metadata: validMetadata("invalid-name"),
    },
    {
      name: `accounts/${accountA}/nested/${olderId}.enc`,
      metadata: validMetadata(olderId),
    },
    {
      name: `accounts/${accountB}/${olderId}.enc`,
      metadata: {
        ...validMetadata(olderId),
        timeCreated: "2026-12-21T02:00:00.000Z",
      },
    },
  ];

  let requestedPrefix = "";
  let metadataReads = 0;

  const storageClient = {
    bucket(bucketName) {
      assert.equal(bucketName, "test-backup-bucket");

      return {
        async getFiles({ prefix }) {
          requestedPrefix = prefix;

          // Include an out-of-prefix result intentionally. The lister
          // must independently enforce the account boundary.
          return [objects.map((object) => ({
            name: object.name,
            async getMetadata() {
              metadataReads += 1;
              return [object.metadata];
            },
          }))];
        },
      };
    },
  };

  const lister = createGoogleCloudBackupLister({
    env: {
      GCS_BUCKET: "test-backup-bucket",
    },
    storageClient,
  });

  const backups = await lister(accountA);

  assert.equal(requestedPrefix, `accounts/${accountA}/`);
  assert.equal(backups.length, 2);
  assert.equal(backups[0].id, newerId);
  assert.equal(backups[1].id, olderId);

  assert.equal(backups[0].metadataValid, true);
  assert.equal(backups[1].metadataValid, true);

  assert.equal(backups[0].encryptedSize, 4096);
  assert.equal(
    backups[0].createdAt,
    "2026-12-20T02:00:00.000Z"
  );

  assert.equal(
    backups.some((item) => item.id.includes(accountB)),
    false
  );

  assert.equal(metadataReads, 2);

  await assert.rejects(
    () => lister("../account_123"),
    /Invalid account identifier/
  );

  console.log("PASS: account-scoped cloud backup listing and ordering");
}
async function run() {
  testEncryptionRoundTrip();
  testEncryptionUsesDifferentIv();
  testTamperedBackupRejected();
  testWrongKeyRejected();
  await testCloudDownloadRejectsInvalidIdentifiers();
  testInvalidEncryptionInputs();

  await testVerifiedCloudUpload();
  await testVerifiedCloudDeletion();
  await testCloudDeletionAlreadyMissing();
  await testCloudDeletionRejectsInvalidIdentifiers();
  await testVerifiedCloudDownload();
  await testAccountScopedCloudBackupListing();
  await testCorruptCloudDownloadRejected();
  await testCloudDownloadWrongKeyRejected();
  await testCorruptCloudUploadRejected();
  await testInvalidBackupChecksumRejected();
  await testInvalidAccountRejected();
  await testInvalidBackupIdRejected();
  await testNonFileBackupRejected();
  testInvalidServiceAccountCredentialsRejected();
  testMissingCloudConfigurationRejected();

  console.log("\nBizziBuddi cloud backup tests passed.");
}

run().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
