import {
  createHash,
  createCipheriv,
  createDecipheriv,
  randomBytes,
} from "node:crypto";

import {
  createReadStream,
  createWriteStream,
  existsSync,
  lstatSync,
  mkdtempSync,
  renameSync,
  rmSync,
  statSync,
  writeFileSync,
} from "node:fs";

import { tmpdir } from "node:os";
import { join } from "node:path";
import { Transform } from "node:stream";
import { pipeline } from "node:stream/promises";
import { Storage } from "@google-cloud/storage";

const ENCRYPTION_FORMAT = "BBBACKUPENC1";
const ENCRYPTION_HEADER = Buffer.from(ENCRYPTION_FORMAT, "ascii");
const ENCRYPTION_VERSION = "1";
const MAX_BACKUP_BYTES = 512 * 1024 * 1024;

const BACKUP_ID_PATTERN =
  /^bizzibuddi-[a-zA-Z0-9T_.-]+-[a-f0-9-]+\.bbbackup\.gz$/;

function safeUserId(value) {
  const id = String(value || "");

  if (!/^[a-zA-Z0-9_-]+$/.test(id)) {
    throw new Error("Invalid account identifier.");
  }

  return id;
}

function validBackupId(value) {
  const id = String(value || "");

  if (!BACKUP_ID_PATTERN.test(id)) {
    throw new Error("Invalid backup file identifier.");
  }

  return id;
}

function decodeBase64Secret(value, expectedLength, label) {
  const encoded = String(value || "").trim();

  if (!encoded) {
    throw new Error(`${label} is not configured.`);
  }

  const decoded = Buffer.from(encoded, "base64");

  if (
    decoded.toString("base64") !== encoded ||
    (expectedLength && decoded.length !== expectedLength)
  ) {
    throw new Error(`${label} has an invalid format.`);
  }

  return decoded;
}

function getEncryptionKey(env) {
  return decodeBase64Secret(
    env.BIZZIBUDDI_BACKUP_ENCRYPTION_KEY_BASE64,
    32,
    "Backup encryption key"
  );
}

function getServiceAccountCredentials(env) {
  const encoded = String(
    env.GCS_SERVICE_ACCOUNT_JSON_BASE64 || ""
  ).trim();

  if (!encoded) {
    throw new Error("Google Cloud service account credentials are not configured.");
  }

  const decoded = Buffer.from(encoded, "base64");

  if (decoded.toString("base64") !== encoded) {
    throw new Error("Google Cloud service account credentials have an invalid format.");
  }

  let credentials;

  try {
    credentials = JSON.parse(decoded.toString("utf8"));
  } catch {
    throw new Error("Google Cloud service account credentials are invalid.");
  }

  if (
    credentials.type !== "service_account" ||
    !credentials.project_id ||
    !credentials.client_email ||
    !credentials.private_key
  ) {
    throw new Error("Google Cloud service account credentials are incomplete.");
  }

  return credentials;
}

function sha256(bytes) {
  return createHash("sha256").update(bytes).digest("hex");
}

async function hashFile(filePath) {
  const hash = createHash("sha256");

  await pipeline(
    createReadStream(filePath),
    new Transform({
      transform(chunk, encoding, callback) {
        hash.update(chunk);
        callback();
      },
    }),
    new Transform({
      transform(chunk, encoding, callback) {
        callback();
      },
    })
  );

  return hash.digest("hex");
}

async function encryptFileToTemporaryPath(sourcePath, directory, key) {
  const iv = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", key, iv);
  const plaintextHash = createHash("sha256");

  const ciphertextPath = join(directory, "ciphertext.tmp");
  const encryptedPath = join(directory, "backup.enc");

  let authenticationTag;

  const encryptionTransform = new Transform({
    transform(chunk, encoding, callback) {
      try {
        plaintextHash.update(chunk);
        callback(null, cipher.update(chunk));
      } catch (error) {
        callback(error);
      }
    },

    flush(callback) {
      try {
        this.push(cipher.final());
        authenticationTag = cipher.getAuthTag();
        callback();
      } catch (error) {
        callback(error);
      }
    },
  });

  await pipeline(
    createReadStream(sourcePath),
    encryptionTransform,
    createWriteStream(ciphertextPath, {
      flags: "wx",
      mode: 0o600,
    })
  );

  if (!authenticationTag) {
    throw new Error("Backup encryption did not produce an authentication tag.");
  }

  writeFileSync(
    encryptedPath,
    Buffer.concat([ENCRYPTION_HEADER, iv, authenticationTag]),
    {
      flag: "wx",
      mode: 0o600,
    }
  );

  await pipeline(
    createReadStream(ciphertextPath),
    createWriteStream(encryptedPath, {
      flags: "a",
      mode: 0o600,
    })
  );

  rmSync(ciphertextPath, { force: true });

  return {
    encryptedPath,
    plaintextChecksum: plaintextHash.digest("hex"),
  };
}

async function hashReadable(readable) {
  const hash = createHash("sha256");
  let size = 0;

  for await (const chunk of readable) {
    size += chunk.length;
    hash.update(chunk);
  }

  return {
    checksum: hash.digest("hex"),
    size,
  };
}


/**
 * Downloads and decrypts an account backup from Google Cloud Storage.
 * The recovered file is only made available after integrity and
 * AES-GCM authentication checks have succeeded.
 */
export function createGoogleCloudBackupDownloader({
  env = process.env,
  storageClient = null,
  destinationDirectory,
} = {}) {
  if (!destinationDirectory) {
    throw new Error("A destination directory is required.");
  }

  const directoryStat = lstatSync(destinationDirectory);

  if (
    !directoryStat.isDirectory() ||
    directoryStat.isSymbolicLink()
  ) {
    throw new Error("The backup destination is not a safe directory.");
  }

  const bucketName = String(env.GCS_BUCKET || "").trim();

  if (!bucketName) {
    throw new Error("Google Cloud backup bucket is not configured.");
  }

  const encryptionKey = getEncryptionKey(env);

  let client = storageClient;

  if (!client) {
    const credentials = getServiceAccountCredentials(env);

    client = new Storage({
      projectId: credentials.project_id,
      credentials,
    });
  }

  const bucket = client.bucket(bucketName);

  return async function downloadBackup(userId, requestedBackupId) {
    const accountId = safeUserId(userId);
    const backupId = validBackupId(requestedBackupId);

    const destinationPath = join(destinationDirectory, backupId);
    const partialPath = `${destinationPath}.part`;

    if (
      existsSync(destinationPath) ||
      existsSync(partialPath)
    ) {
      throw new Error("A backup with that filename already exists.");
    }

    const objectName = `accounts/${accountId}/${backupId}.enc`;
    const remoteFile = bucket.file(objectName);

    const temporaryDirectory = mkdtempSync(
      join(tmpdir(), "bizzibuddi-cloud-restore-")
    );

    const encryptedPath = join(
      temporaryDirectory,
      "backup.enc"
    );

    try {
      const [metadata] = await remoteFile.getMetadata();
      const encryptedSize = Number(metadata.size);
      const cloudMetadata = metadata.metadata || {};

      if (
        !Number.isSafeInteger(encryptedSize) ||
        encryptedSize <= 40 ||
        encryptedSize > MAX_BACKUP_BYTES + 40 ||
        metadata.contentType !== "application/octet-stream" ||
        cloudMetadata.format !== ENCRYPTION_FORMAT ||
        cloudMetadata.version !== ENCRYPTION_VERSION ||
        cloudMetadata.backupId !== backupId ||
        !/^[a-f0-9]{64}$/.test(
          cloudMetadata.plaintextSha256 || ""
        ) ||
        !/^[a-f0-9]{64}$/.test(
          cloudMetadata.encryptedSha256 || ""
        )
      ) {
        throw new Error("Cloud backup metadata verification failed.");
      }

      await pipeline(
        remoteFile.createReadStream(),
        createWriteStream(encryptedPath, {
          flags: "wx",
          mode: 0o600,
        })
      );

      const encryptedStat = statSync(encryptedPath);
      const encryptedChecksum = await hashFile(encryptedPath);

      if (
        encryptedStat.size !== encryptedSize ||
        encryptedChecksum !== cloudMetadata.encryptedSha256
      ) {
        throw new Error("Cloud backup integrity verification failed.");
      }

      const headerChunks = [];

      for await (const chunk of createReadStream(encryptedPath, {
        start: 0,
        end: 39,
      })) {
        headerChunks.push(chunk);
      }

      const header = Buffer.concat(headerChunks);

      if (
        header.length !== 40 ||
        !header.subarray(0, 12).equals(ENCRYPTION_HEADER)
      ) {
        throw new Error("Cloud backup encryption format is invalid.");
      }

      const iv = header.subarray(12, 24);
      const authenticationTag = header.subarray(24, 40);

      const decipher = createDecipheriv(
        "aes-256-gcm",
        encryptionKey,
        iv
      );

      decipher.setAuthTag(authenticationTag);

      const plaintextHash = createHash("sha256");

      const plaintextTransform = new Transform({
        transform(chunk, encoding, callback) {
          plaintextHash.update(chunk);
          callback(null, chunk);
        },
      });

      await pipeline(
        createReadStream(encryptedPath, { start: 40 }),
        decipher,
        plaintextTransform,
        createWriteStream(partialPath, {
          flags: "wx",
          mode: 0o600,
        })
      );

      const plaintextChecksum = plaintextHash.digest("hex");
      const plaintextStat = statSync(partialPath);

      if (
        plaintextStat.size <= 0 ||
        plaintextStat.size > MAX_BACKUP_BYTES ||
        plaintextChecksum !== cloudMetadata.plaintextSha256
      ) {
        throw new Error("Recovered backup integrity verification failed.");
      }

      renameSync(partialPath, destinationPath);

      return {
        verified: true,
        id: backupId,
        path: destinationPath,
        checksum: plaintextChecksum,
        size: plaintextStat.size,
        objectName,
      };
    } catch (error) {
      rmSync(partialPath, { force: true });
      throw error;
    } finally {
      rmSync(temporaryDirectory, {
        recursive: true,
        force: true,
      });
    }
  };
}

/**
 * Encrypts a compressed account backup using AES-256-GCM.
 *
 * Binary format:
 *   12 bytes  Format identifier
 *   12 bytes  Random initialization vector
 *   16 bytes  Authentication tag
 *   Remaining Encrypted backup bytes
 */
export function encryptAccountBackup(plaintext, key) {
  if (!Buffer.isBuffer(plaintext)) {
    throw new Error("Backup data must be a Buffer.");
  }

  if (!Buffer.isBuffer(key) || key.length !== 32) {
    throw new Error("A valid 256-bit backup encryption key is required.");
  }

  const iv = randomBytes(12);

  const cipher = createCipheriv(
    "aes-256-gcm",
    key,
    iv
  );

  const ciphertext = Buffer.concat([
    cipher.update(plaintext),
    cipher.final(),
  ]);

  const authenticationTag = cipher.getAuthTag();

  return Buffer.concat([
    ENCRYPTION_HEADER,
    iv,
    authenticationTag,
    ciphertext,
  ]);
}

/**
 * Decrypts an encrypted account backup.
 * Used by the future cloud restore implementation.
 */
export function decryptAccountBackup(encrypted, key) {
  if (!Buffer.isBuffer(encrypted) || encrypted.length < 40) {
    throw new Error("Encrypted backup is invalid.");
  }

  if (!Buffer.isBuffer(key) || key.length !== 32) {
    throw new Error("A valid 256-bit backup encryption key is required.");
  }

  const header = encrypted.subarray(0, ENCRYPTION_HEADER.length);

  if (!header.equals(ENCRYPTION_HEADER)) {
    throw new Error("Unsupported encrypted backup format.");
  }

  const offset = ENCRYPTION_HEADER.length;
  const iv = encrypted.subarray(offset, offset + 12);
  const authenticationTag = encrypted.subarray(offset + 12, offset + 28);
  const ciphertext = encrypted.subarray(offset + 28);

  try {
    const decipher = createDecipheriv(
      "aes-256-gcm",
      key,
      iv
    );

    decipher.setAuthTag(authenticationTag);

    return Buffer.concat([
      decipher.update(ciphertext),
      decipher.final(),
    ]);
  } catch {
    throw new Error("Backup decryption failed. The file or encryption key may be invalid.");
  }
}

/**
 * Creates an uploader compatible with the backup scheduler.
 *
 * The returned function has the signature:
 *   uploadBackup(userId, backup)
 *
 * A successful result is returned only after the uploaded object
 * has been downloaded and its encrypted SHA-256 checksum verified.
 *
 * storageClient is injectable for offline automated testing.
 */


/**
 * Creates an account-scoped Google Cloud backup deleter.
 * Missing objects are treated as already deleted, making cleanup
 * safe to retry.
 *
 * storageClient is injectable for offline automated testing.
 */
export function createGoogleCloudBackupDeleter({
  env = process.env,
  storageClient = null,
} = {}) {
  const bucketName = String(env.GCS_BUCKET || "").trim();

  if (!bucketName) {
    throw new Error("Google Cloud backup bucket is not configured.");
  }

  let client = storageClient;

  if (!client) {
    const credentials = getServiceAccountCredentials(env);

    client = new Storage({
      projectId: credentials.project_id,
      credentials,
    });
  }

  const bucket = client.bucket(bucketName);

  return async function deleteBackup(userId, requestedBackupId) {
    const accountId = safeUserId(userId);
    const backupId = validBackupId(requestedBackupId);
    const objectName = `accounts/${accountId}/${backupId}.enc`;
    const remoteFile = bucket.file(objectName);

    try {
      await remoteFile.delete();
      return {
        deleted: true,
        alreadyMissing: false,
        objectName,
      };
    } catch (error) {
      if (Number(error?.code) === 404) {
        return {
          deleted: true,
          alreadyMissing: true,
          objectName,
        };
      }

      throw error;
    }
  };
}

export function createGoogleCloudBackupUploader({
  env = process.env,
  storageClient = null,
  backupDirectory,
} = {}) {
  if (!backupDirectory) {
    throw new Error("A local backup directory is required.");
  }

  const bucketName = String(env.GCS_BUCKET || "").trim();

  if (!bucketName) {
    throw new Error("Google Cloud backup bucket is not configured.");
  }

  const encryptionKey = getEncryptionKey(env);

  let client = storageClient;

  if (!client) {
    const credentials = getServiceAccountCredentials(env);

    client = new Storage({
      projectId: credentials.project_id,
      credentials,
    });
  }

  const bucket = client.bucket(bucketName);

return async function uploadBackup(userId, backup) {
  const accountId = safeUserId(userId);
  const backupId = validBackupId(backup?.id);

  const localPath = join(backupDirectory, backupId);

  if (!existsSync(localPath)) {
    throw new Error("Local backup file could not be found.");
  }

  const fileStat = lstatSync(localPath);

  if (!fileStat.isFile() || fileStat.isSymbolicLink()) {
    throw new Error("Local backup file is not a safe regular file.");
  }

  if (
    fileStat.size <= 0 ||
    fileStat.size > MAX_BACKUP_BYTES
  ) {
    throw new Error("Local backup file has an unsupported size.");
  }

  if (
    typeof backup.checksum !== "string" ||
    !/^[a-f0-9]{64}$/.test(backup.checksum)
  ) {
    throw new Error("Local backup checksum validation failed.");
  }

  const temporaryDirectory = mkdtempSync(
    join(tmpdir(), "bizzibuddi-cloud-backup-")
  );

  try {
    const {
      encryptedPath,
      plaintextChecksum,
    } = await encryptFileToTemporaryPath(
      localPath,
      temporaryDirectory,
      encryptionKey
    );

    if (plaintextChecksum !== backup.checksum) {
      throw new Error("Local backup checksum validation failed.");
    }

    const encryptedChecksum = await hashFile(encryptedPath);
    const encryptedStat = statSync(encryptedPath);

    const objectName =
      `accounts/${accountId}/${backupId}.enc`;

    const remoteFile = bucket.file(objectName);

    await pipeline(
      createReadStream(encryptedPath),
      remoteFile.createWriteStream({
        resumable: false,
        validation: "crc32c",
        metadata: {
          contentType: "application/octet-stream",
          metadata: {
            format: ENCRYPTION_FORMAT,
            version: ENCRYPTION_VERSION,
            backupId,
            plaintextSha256: plaintextChecksum,
            encryptedSha256: encryptedChecksum,
          },
        },
      })
    );

    const [metadata] = await remoteFile.getMetadata();

    if (
      Number(metadata.size) !== encryptedStat.size ||
      metadata.contentType !== "application/octet-stream" ||
      metadata.metadata?.format !== ENCRYPTION_FORMAT ||
      metadata.metadata?.version !== ENCRYPTION_VERSION ||
      metadata.metadata?.backupId !== backupId ||
      metadata.metadata?.plaintextSha256 !== plaintextChecksum ||
      metadata.metadata?.encryptedSha256 !== encryptedChecksum
    ) {
      throw new Error("Cloud backup metadata verification failed.");
    }

    const remoteVerification = await hashReadable(
      remoteFile.createReadStream()
    );

    if (
      remoteVerification.size !== encryptedStat.size ||
      remoteVerification.checksum !== encryptedChecksum
    ) {
      throw new Error("Cloud backup integrity verification failed.");
    }

    return {
      verified: true,
      objectName,
      encryptedChecksum,
      size: encryptedStat.size,
    };
  } finally {
    rmSync(temporaryDirectory, {
      recursive: true,
      force: true,
    });
  }
};
}

/**
 * Lists encrypted cloud backups belonging only to the supplied account.
 * Reads object metadata only; backup contents are never downloaded.
 */
export function createGoogleCloudBackupLister({
  env = process.env,
  storageClient = null,
} = {}) {
  const bucketName = String(env.GCS_BUCKET || "").trim();

  if (!bucketName) {
    throw new Error("Google Cloud backup bucket is not configured.");
  }

  let client = storageClient;

  if (!client) {
    const credentials = getServiceAccountCredentials(env);

    client = new Storage({
      projectId: credentials.project_id,
      credentials,
    });
  }

  const bucket = client.bucket(bucketName);

  return async function listBackups(userId) {
    const accountId = safeUserId(userId);
    const prefix = `accounts/${accountId}/`;

    const [files] = await bucket.getFiles({ prefix });

    const backups = [];

    for (const file of files || []) {
      const objectName = String(file?.name || "");

      // Require an immediate child of this account's prefix.
      if (!objectName.startsWith(prefix)) continue;

      const filename = objectName.slice(prefix.length);

      if (
        !filename.endsWith(".enc") ||
        filename.includes("/")
      ) {
        continue;
      }

      const backupId = filename.slice(0, -4);

      try {
        validBackupId(backupId);
      } catch {
        continue;
      }

      const [metadata] = await file.getMetadata();
      const encryptedSize = Number(metadata.size);
      const cloudMetadata = metadata.metadata || {};

      const metadataValid = (
        Number.isSafeInteger(encryptedSize) &&
        encryptedSize > 40 &&
        encryptedSize <= MAX_BACKUP_BYTES + 40 &&
        metadata.contentType === "application/octet-stream" &&
        cloudMetadata.format === ENCRYPTION_FORMAT &&
        cloudMetadata.version === ENCRYPTION_VERSION &&
        cloudMetadata.backupId === backupId &&
        /^[a-f0-9]{64}$/.test(
          cloudMetadata.plaintextSha256 || ""
        ) &&
        /^[a-f0-9]{64}$/.test(
          cloudMetadata.encryptedSha256 || ""
        )
      );

      backups.push({
        id: backupId,
        createdAt: metadata.timeCreated || null,
        encryptedSize: Number.isSafeInteger(encryptedSize)
          ? encryptedSize
          : null,
        metadataValid,
      });
    }

    backups.sort((a, b) => {
      const dateA = Date.parse(a.createdAt || "") || 0;
      const dateB = Date.parse(b.createdAt || "") || 0;
      return dateB - dateA;
    });

    return backups;
  };
}
