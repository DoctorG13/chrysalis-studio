import { DatabaseSync, backup as sqliteBackup } from "node:sqlite";
import { createHash, randomBytes, randomUUID, scryptSync, timingSafeEqual } from "node:crypto";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, renameSync, rmSync, unlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { BIZZI_BUDDI_FIELD_TYPES, BIZZI_BUDDI_INDUSTRY_TEMPLATES } from "./bizzibuddi-business-config.js";
import { askBuddiOpenAI } from "./buddi-ai.js";
import { fromCents, toCents } from "../shared/money.js";
import { createAccountBackup, listAccountBackups, restoreAccountBackup, validateAccountBackup, deleteAccountBackup, renameAccountBackup } from "./bizzibuddi-account-backups.js";
import {
  listBackupSchedules,
  createBackupSchedule,
  updateBackupSchedule,
  pauseBackupSchedule,
  resumeBackupSchedule,
  removeBackupSchedule,
} from "./bizzibuddi-backup-schedules.js";
import {
  startBackupScheduler,
  stopBackupScheduler,
} from "./bizzibuddi-backup-scheduler.js";
import {
  createGoogleCloudBackupUploader,
  createGoogleCloudBackupDownloader,
  createGoogleCloudBackupDeleter,
  createGoogleCloudBackupLister,
} from "./bizzibuddi-cloud-backups.js";
import { isSelectableAppointmentStatus, normalizeAppointmentStatus, isCancelledAppointmentStatus } from "../shared/appointmentStatuses.js";

const COOKIE_NAME = "bizzibuddi_session";
const SESSION_MAX_AGE_SECONDS = 7 * 24 * 60 * 60;
const LOGIN_WINDOW_MS = 15 * 60 * 1000;
const MAX_LOGIN_ATTEMPTS = 10;
const MAX_BODY_BYTES = 5 * 1024 * 1024;
const SCRYPT_N = 32768;
const SCRYPT_R = 8;
const SCRYPT_P = 3;
const SCRYPT_KEY_LENGTH = 64;

function readMoneyCents(value, errorMessage) {
  try {
    return toCents(value);
  } catch {
    throw new Error(errorMessage);
  }
}

function calculatedMoneyCents(value) {
  const amount = Number(value);
  if (!Number.isFinite(amount)) {
    throw new TypeError("Calculated money must be a finite number.");
  }

  const cents = Math.round(amount * 100);
  if (!Number.isSafeInteger(cents) || Math.abs(amount - cents / 100) > 0.000001) {
    throw new RangeError("Calculated amount is outside the supported monetary precision.");
  }

  return cents;
}

const DATA_DIR = resolve(
  process.env.CHRYSALIS_DATA_DIR || join(process.cwd(), "data")
);
const DB_PATH = join(DATA_DIR, "chrysalis.db");
const BACKUP_DIR = join(DATA_DIR, "backups");

const loginAttempts = new Map();
const buddiChatAttempts = new Map();
let database = null;

function getDatabase() {
  if (database) return database;

  if (!existsSync(DATA_DIR)) mkdirSync(DATA_DIR, { recursive: true });

  database = new DatabaseSync(DB_PATH, {
    timeout: 5000,
    enableForeignKeyConstraints: true,
  });

  return database;
}

function safeEqual(left, right) {
  const a = Buffer.isBuffer(left) ? left : Buffer.from(String(left || ""));
  const b = Buffer.isBuffer(right) ? right : Buffer.from(String(right || ""));

  if (a.length !== b.length) return false;

  return timingSafeEqual(a, b);
}

function hashSessionToken(token) {
  return createHash("sha256").update(token).digest("hex");
}

function createSession(userId) {
  const token = randomBytes(32).toString("base64url");
  const now = new Date();
  const expiresAt = new Date(
    now.getTime() + SESSION_MAX_AGE_SECONDS * 1000
  ).toISOString();

  getDatabase()
    .prepare(
      `INSERT INTO bizzibuddi_sessions (
        token_hash, user_id, expires_at, created_at
      ) VALUES (?, ?, ?, ?)`
    )
    .run(hashSessionToken(token), userId, expiresAt, now.toISOString());

  return token;
}

function readCookie(request, name) {
  const header = String(request.headers.cookie || "");

  for (const part of header.split(";")) {
    const [key, ...valueParts] = part.trim().split("=");

    if (key === name) return valueParts.join("=");
  }

  return "";
}

export function getSessionUser(request) {
  const token = readCookie(request, COOKIE_NAME);
  if (!token) return null;

  const db = getDatabase();
  const tokenHash = hashSessionToken(token);
  const session = db
    .prepare(
      `SELECT user_id, expires_at
       FROM bizzibuddi_sessions
       WHERE token_hash = ?`
    )
    .get(tokenHash);

  if (!session) return null;

  if (String(session.expires_at) <= new Date().toISOString()) {
    db.prepare("DELETE FROM bizzibuddi_sessions WHERE token_hash = ?").run(tokenHash);
    return null;
  }

  return getUserById(session.user_id);
}

function clientAddress(request) {
  return String(request.socket?.remoteAddress || "unknown");
}

function allowLoginAttempt(request) {
  const key = clientAddress(request);
  const now = Date.now();
  const existing = loginAttempts.get(key);

  if (!existing || now - existing.startedAt >= LOGIN_WINDOW_MS) {
    loginAttempts.set(key, { startedAt: now, count: 1 });
    return true;
  }

  if (existing.count >= MAX_LOGIN_ATTEMPTS) return false;

  existing.count += 1;
  return true;
}

function clearLoginAttempts(request) {
  loginAttempts.delete(clientAddress(request));
}

export function clearExpiredBizziBuddiAuthState() {
  const cutoff = Date.now() - LOGIN_WINDOW_MS;

  for (const [key, entry] of loginAttempts) {
    if (entry.startedAt < cutoff) loginAttempts.delete(key);
  }

  getDatabase()
    .prepare("DELETE FROM bizzibuddi_sessions WHERE expires_at <= ?")
    .run(new Date().toISOString());
}

function hashPassword(password) {
  const salt = randomBytes(16);
  const hash = scryptSync(password, salt, SCRYPT_KEY_LENGTH, {
    N: SCRYPT_N,
    r: SCRYPT_R,
    p: SCRYPT_P,
    maxmem: 64 * 1024 * 1024,
  });

  return `scrypt$${SCRYPT_N}$${SCRYPT_R}$${SCRYPT_P}$${salt.toString("base64url")}$${hash.toString("base64url")}`;
}

function verifyPassword(password, storedHash) {
  const parts = String(storedHash || "").split("$");

  if (parts.length !== 6 || parts[0] !== "scrypt") return false;

  const [, nValue, rValue, pValue, saltValue, hashValue] = parts;
  const N = Number(nValue);
  const r = Number(rValue);
  const p = Number(pValue);

  if (!Number.isInteger(N) || !Number.isInteger(r) || !Number.isInteger(p)) {
    return false;
  }

  try {
    const expected = Buffer.from(hashValue, "base64url");
    const actual = scryptSync(
      password,
      Buffer.from(saltValue, "base64url"),
      expected.length,
      {
        N,
        r,
        p,
        maxmem: 64 * 1024 * 1024,
      }
    );

    return safeEqual(actual, expected);
  } catch {
    return false;
  }
}

function normalizeEmail(value) {
  return String(value || "").trim().toLowerCase();
}

function normalizeUsername(value) {
  return String(value || "").trim().toLowerCase();
}

function validateRegistration(payload) {
  const name = String(payload?.name || "").trim();
  const username = normalizeUsername(payload?.username);
  const email = normalizeEmail(payload?.email);
  const password = String(payload?.password || "");

  if (name.length < 2 || name.length > 120) {
    throw new Error("Please enter your full name.");
  }

  if (!/^[a-z0-9][a-z0-9._-]{2,31}$/.test(username)) {
    throw new Error("Username must be 3â€“32 characters and use letters, numbers, dots, underscores or hyphens.");
  }

  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) || email.length > 254) {
    throw new Error("Please enter a valid email address.");
  }

  if (password.length < 10 || password.length > 200) {
    throw new Error("Password must be at least 10 characters.");
  }

  return { name, username, email, password };
}

function parseJsonObject(value) {
  try {
    const parsed = JSON.parse(String(value || "{}"));
    return parsed && typeof parsed === "object" && !Array.isArray(parsed) ? parsed : {};
  } catch {
    return {};
  }
}

function normalizeBusinessType(value) {
  const key = String(value || "general").trim().toLowerCase();
  return BIZZI_BUDDI_INDUSTRY_TEMPLATES[key] ? key : "general";
}

function getIndustryTemplate(type) {
  return BIZZI_BUDDI_INDUSTRY_TEMPLATES[normalizeBusinessType(type)];
}

function toAccount(user) {
  const db = getDatabase();
  const workspace = db
    .prepare(
      `SELECT id, name, subscription_plan, subscription_status, business_type, terminology_json,
              business_phone, business_email, business_address, business_website,
              payment_bank_account_name, payment_bank_bsb, payment_bank_account_number,
              payment_payid, payment_instructions, payment_methods_json,
              default_hourly_rate_cents, default_charge_out_hourly_rate_cents,
              tax_registered, tax_label, tax_rate_basis_points, tax_registration_number,
              accent_color, appearance_mode, status_colours_json
       FROM workspaces
       WHERE owner_user_id = ?
       ORDER BY created_at
       LIMIT 1`
    )
    .get(user.id);

  return {
    id: user.id,
    name: user.display_name,
    username: user.username,
    email: user.email,
    business: workspace?.name || "",
    businessPhone: workspace?.business_phone || "",
    businessEmail: workspace?.business_email || "",
    businessAddress: workspace?.business_address || "",
    businessWebsite: workspace?.business_website || "",
    paymentBankAccountName: workspace?.payment_bank_account_name || "",
    paymentBankBsb: workspace?.payment_bank_bsb || "",
    paymentBankAccountNumber: workspace?.payment_bank_account_number || "",
    paymentPayId: workspace?.payment_payid || "",
    paymentInstructions: workspace?.payment_instructions || "",
    acceptedPaymentMethods: parseJsonArray(workspace?.payment_methods_json, ["Bank transfer"]),
    plan:
      workspace?.subscription_plan === "professional"
        ? "Professional"
        : workspace?.subscription_plan === "business"
          ? "Business"
          : "Free",
    workspaceId: workspace?.id || null,
    subscriptionStatus: workspace?.subscription_status || "inactive",
    businessType: workspace?.business_type || "general",
    terminology: parseJsonObject(workspace?.terminology_json),
    defaultHourlyRate: workspace?.default_hourly_rate_cents == null
      ? null
      : fromCents(Number(workspace.default_hourly_rate_cents)),
    defaultChargeOutHourlyRate: workspace?.default_charge_out_hourly_rate_cents == null
      ? null
      : fromCents(Number(workspace.default_charge_out_hourly_rate_cents)),
    taxRegistered: Number(workspace?.tax_registered || 0) === 1,
    taxLabel: workspace?.tax_label || "GST",
    taxRate: Number(workspace?.tax_rate_basis_points || 0) / 100,
    taxRegistrationNumber: workspace?.tax_registration_number || "",
    accentColor: workspace?.accent_color || "#2563EB",
    appearanceMode: workspace?.appearance_mode || "dark",
    statusColours: parseJsonObject(workspace?.status_colours_json),
  };
}

function getUserById(id) {
  const user = getDatabase()
    .prepare(
      `SELECT id, email, username, display_name, status
       FROM users
       WHERE id = ?`
    )
    .get(id);

  if (!user || user.status !== "active") return null;

  return user;
}

function getUserByIdentifier(identifier) {
  const normalized = normalizeUsername(identifier);
  const email = normalizeEmail(identifier);

  return getDatabase()
    .prepare(
      `SELECT id, email, username, display_name, password_hash, status
       FROM users
       WHERE email = ? COLLATE NOCASE OR username = ? COLLATE NOCASE
       LIMIT 1`
    )
    .get(email, normalized);
}

function createAccount(payload) {
  const { name, username, email, password } = validateRegistration(payload);
  const db = getDatabase();

  const existing = db
    .prepare(
      `SELECT id
       FROM users
       WHERE email = ? COLLATE NOCASE OR username = ? COLLATE NOCASE
       LIMIT 1`
    )
    .get(email, username);

  if (existing) {
    throw new Error("An account with that email address or username already exists.");
  }

  const now = new Date().toISOString();
  const userId = randomUUID();
  const workspaceId = randomUUID();
  const slug = `${username}-${userId.slice(0, 8)}`;
  const passwordHash = hashPassword(password);

  db.exec("BEGIN IMMEDIATE");

  try {
    db.prepare(
      `INSERT INTO users (
        id, email, username, display_name, password_hash, status, created_at, updated_at
      ) VALUES (?, ?, ?, ?, ?, 'active', ?, ?)`
    ).run(userId, email, username, name, passwordHash, now, now);

    db.prepare(
      `INSERT INTO workspaces (
        id, name, slug, owner_user_id, subscription_plan,
        subscription_status, created_at, updated_at
      ) VALUES (?, ?, ?, ?, 'free', 'inactive', ?, ?)`
    ).run(
      workspaceId,
      "",
      slug,
      userId,
      now,
      now
    );

    db.prepare(
      `INSERT INTO workspace_memberships (
        workspace_id, user_id, role, status, created_at, updated_at
      ) VALUES (?, ?, 'owner', 'active', ?, ?)`
    ).run(workspaceId, userId, now, now);

    db.exec("COMMIT");
  } catch (error) {
    db.exec("ROLLBACK");
    throw error;
  }

  return toAccount(getUserById(userId));
}

function updateAccount(userId, payload) {
  const requestedBusiness = payload?.business;
  const requestedPlan = payload?.plan == null ? null : String(payload.plan || "").trim();
  const requestedBusinessType = payload?.businessType == null ? null : normalizeBusinessType(payload.businessType);

  const planMap = new Map([
    ["Free", "free"],
    ["Professional", "professional"],
    ["Business", "business"],
  ]);

  if (requestedPlan && !planMap.has(requestedPlan)) {
    throw new Error("Please select a valid BizziBuddi membership.");
  }

  const db = getDatabase();
  const workspace = db
    .prepare(
      `SELECT id, name, business_type, terminology_json, business_phone, business_email,
              business_address, business_website, payment_bank_account_name,
              payment_bank_bsb, payment_bank_account_number, payment_payid,
              payment_instructions, payment_methods_json, default_hourly_rate_cents,
              default_charge_out_hourly_rate_cents, tax_registered, tax_label,
              tax_rate_basis_points, tax_registration_number,
              accent_color, appearance_mode, status_colours_json
       FROM workspaces
       WHERE owner_user_id = ?
       ORDER BY created_at
       LIMIT 1`
    )
    .get(userId);

  if (!workspace) throw new Error("Business account could not be found.");
  const business = String(requestedBusiness === undefined ? workspace.name || "" : requestedBusiness || "").trim();
  if (business.length > 120) throw new Error("Business name must be 120 characters or fewer.");

  const nextPlan = requestedPlan ? planMap.get(requestedPlan) : null;
  const nextType = requestedBusinessType || workspace.business_type || "general";
  const template = getIndustryTemplate(nextType);
  const existingTerminology = parseJsonObject(workspace.terminology_json);
  const terminology = payload?.terminology && typeof payload.terminology === "object"
    ? { ...existingTerminology, ...payload.terminology }
    : (Object.keys(existingTerminology).length ? existingTerminology : template.terminology);

  const fields = Array.isArray(payload?.customFields) ? payload.customFields : null;
  const requestedDefaultHourlyRate = payload?.defaultHourlyRate === undefined
    ? (workspace.default_hourly_rate_cents == null
        ? null
        : Number(workspace.default_hourly_rate_cents))
    : (payload.defaultHourlyRate === "" || payload.defaultHourlyRate === null
        ? null
        : readMoneyCents(
            payload.defaultHourlyRate,
            "Default hourly rate must be a valid amount with no more than two decimal places."
          ));

  if (requestedDefaultHourlyRate !== null &&
      (!Number.isSafeInteger(requestedDefaultHourlyRate) ||
       requestedDefaultHourlyRate < 0 ||
       requestedDefaultHourlyRate > 10000000000)) {
    throw new Error("Default hourly rate must be a valid non-negative amount.");
  }

  const requestedChargeOutRate = payload?.defaultChargeOutHourlyRate === undefined
    ? (workspace.default_charge_out_hourly_rate_cents == null
        ? null
        : Number(workspace.default_charge_out_hourly_rate_cents))
    : (payload.defaultChargeOutHourlyRate === "" || payload.defaultChargeOutHourlyRate === null
        ? null
        : readMoneyCents(
            payload.defaultChargeOutHourlyRate,
            "Default customer charge-out rate must be a valid amount with no more than two decimal places."
          ));
  if (requestedChargeOutRate !== null &&
      (!Number.isSafeInteger(requestedChargeOutRate) ||
       requestedChargeOutRate < 0 || requestedChargeOutRate > 10000000000)) {
    throw new Error("Default customer charge-out rate must be a valid non-negative amount.");
  }

  const requestedTaxRegistered = payload?.taxRegistered === undefined
    ? Number(workspace.tax_registered || 0) === 1
    : payload.taxRegistered === true;
  if (payload?.taxRegistered !== undefined &&
      typeof payload.taxRegistered !== "boolean") {
    throw new Error("Tax registration status must be true or false.");
  }

  const requestedTaxLabel = payload?.taxLabel === undefined
    ? (workspace.tax_label || "GST")
    : String(payload.taxLabel || "").trim();
  if (!requestedTaxLabel || requestedTaxLabel.length > 24) {
    throw new Error("Tax label is required and must be 24 characters or fewer.");
  }

  const requestedTaxRate = payload?.taxRate === undefined
    ? Number(workspace.tax_rate_basis_points || 0) / 100
    : Number(payload.taxRate);
  if (!Number.isFinite(requestedTaxRate) || requestedTaxRate < 0 || requestedTaxRate > 100) {
    throw new Error("Tax rate must be between 0 and 100 percent.");
  }
  const requestedTaxRateBasisPoints = Math.round(requestedTaxRate * 100);

  const requestedTaxRegistrationNumber = payload?.taxRegistrationNumber === undefined
    ? (workspace.tax_registration_number || "")
    : String(payload.taxRegistrationNumber || "").trim();
  if (requestedTaxRegistrationNumber.length > 80) {
    throw new Error("Tax registration number must be 80 characters or fewer.");
  }

  const requestedAccentColor = payload?.accentColor === undefined
    ? (workspace.accent_color || "#2563EB")
    : String(payload.accentColor || "").trim();
  if (!/^#[0-9a-fA-F]{6}$/.test(requestedAccentColor)) {
    throw new Error("Accent colour must be a six-digit hexadecimal colour.");
  }
  const requestedAppearanceMode = payload?.appearanceMode === undefined
    ? (workspace.appearance_mode || "dark")
    : String(payload.appearanceMode || "").trim();
  if (!["dark", "light", "system"].includes(requestedAppearanceMode)) {
    throw new Error("Choose a valid appearance preference.");
  }

    const existingStatusColours = parseJsonObject(
    workspace.status_colours_json
  );

  const requestedStatusColours = payload?.statusColours === undefined
    ? existingStatusColours
    : payload.statusColours;

  if (
    !requestedStatusColours ||
    typeof requestedStatusColours !== "object" ||
    Array.isArray(requestedStatusColours)
  ) {
    throw new Error("Appointment colour preferences must be an object.");
  }

  const requestedAppointmentColours =
    requestedStatusColours.appointmentColours || {};

  if (
    !requestedAppointmentColours ||
    typeof requestedAppointmentColours !== "object" ||
    Array.isArray(requestedAppointmentColours)
  ) {
    throw new Error("Appointment colours must be supplied as a colour map.");
  }

  for (const [key, value] of Object.entries(requestedAppointmentColours)) {
    if (
      !/^[A-Za-z][A-Za-z0-9 _-]{0,39}$/.test(key) ||
      typeof value !== "string" ||
      !/^#[0-9a-fA-F]{6}$/.test(value)
    ) {
      throw new Error(
        "Each appointment colour must have a valid label and six-digit hexadecimal colour."
      );
    }
  }

  const statusColoursJson = JSON.stringify({
    appointmentColours: {
      ...(existingStatusColours.appointmentColours || {}),
      ...requestedAppointmentColours,
    },
  });

  const profileText = (key, existing, max, label) => {
    const value = payload?.[key] === undefined ? (existing || "") : String(payload[key] || "").trim();
    if (value.length > max) throw new Error(`${label} must be ${max} characters or fewer.`);
    return value;
  };
  const businessPhone = profileText("businessPhone", workspace.business_phone, 60, "Business phone");
  const businessEmail = profileText("businessEmail", workspace.business_email, 254, "Business email");
  const businessAddress = profileText("businessAddress", workspace.business_address, 300, "Business address");
  const businessWebsite = profileText("businessWebsite", workspace.business_website, 300, "Business website");
  const paymentBankAccountName = profileText("paymentBankAccountName", workspace.payment_bank_account_name, 120, "Bank account name");
  const paymentBankBsb = profileText("paymentBankBsb", workspace.payment_bank_bsb, 20, "BSB");
  const paymentBankAccountNumber = profileText("paymentBankAccountNumber", workspace.payment_bank_account_number, 40, "Bank account number");
  const paymentPayId = profileText("paymentPayId", workspace.payment_payid, 120, "PayID");
  const paymentInstructions = profileText("paymentInstructions", workspace.payment_instructions, 1000, "Payment instructions");
  const acceptedPaymentMethods = payload?.acceptedPaymentMethods === undefined
    ? parseJsonArray(workspace.payment_methods_json, ["Bank transfer"])
    : payload.acceptedPaymentMethods;
  if (!Array.isArray(acceptedPaymentMethods) || acceptedPaymentMethods.length > 12 ||
      acceptedPaymentMethods.some((item) => typeof item !== "string" || item.trim().length > 40)) {
    throw new Error("Choose valid accepted payment methods.");
  }
  const paymentMethods = [...new Set(acceptedPaymentMethods.map((item) => item.trim()).filter(Boolean))];

  db.exec("BEGIN IMMEDIATE");
  try {
    if (nextPlan) {
      db.prepare(
        `UPDATE workspaces
         SET name = ?, subscription_plan = ?, business_type = ?, terminology_json = ?,
             business_phone = ?, business_email = ?, business_address = ?, business_website = ?,
             payment_bank_account_name = ?, payment_bank_bsb = ?, payment_bank_account_number = ?,
             payment_payid = ?, payment_instructions = ?, payment_methods_json = ?,
             default_hourly_rate_cents = ?, default_charge_out_hourly_rate_cents = ?,
             tax_registered = ?, tax_label = ?, tax_rate_basis_points = ?,
             tax_registration_number = ?, accent_color = ?, appearance_mode = ?, status_colours_json = ?, updated_at = ?
         WHERE id = ? AND owner_user_id = ?`
      ).run(business, nextPlan, nextType, JSON.stringify(terminology),
        businessPhone, businessEmail, businessAddress, businessWebsite,
        paymentBankAccountName, paymentBankBsb, paymentBankAccountNumber,
        paymentPayId, paymentInstructions, JSON.stringify(paymentMethods),
        requestedDefaultHourlyRate, requestedChargeOutRate, requestedTaxRegistered ? 1 : 0,
        requestedTaxLabel, requestedTaxRateBasisPoints, requestedTaxRegistrationNumber,
        requestedAccentColor, requestedAppearanceMode, statusColoursJson,
        new Date().toISOString(), workspace.id, userId);
    } else {
      db.prepare(
        `UPDATE workspaces
         SET name = ?, business_type = ?, terminology_json = ?,
             business_phone = ?, business_email = ?, business_address = ?, business_website = ?,
             payment_bank_account_name = ?, payment_bank_bsb = ?, payment_bank_account_number = ?,
             payment_payid = ?, payment_instructions = ?, payment_methods_json = ?,
             default_hourly_rate_cents = ?, default_charge_out_hourly_rate_cents = ?,
             tax_registered = ?, tax_label = ?, tax_rate_basis_points = ?,
             tax_registration_number = ?, accent_color = ?, appearance_mode = ?, status_colours_json = ?, updated_at = ?
         WHERE id = ? AND owner_user_id = ?`
      ).run(business, nextType, JSON.stringify(terminology),
        businessPhone, businessEmail, businessAddress, businessWebsite,
        paymentBankAccountName, paymentBankBsb, paymentBankAccountNumber,
        paymentPayId, paymentInstructions, JSON.stringify(paymentMethods),
        requestedDefaultHourlyRate, requestedChargeOutRate, requestedTaxRegistered ? 1 : 0,
        requestedTaxLabel, requestedTaxRateBasisPoints, requestedTaxRegistrationNumber,
        requestedAccentColor, requestedAppearanceMode, statusColoursJson,
        new Date().toISOString(), workspace.id, userId);
    }

    if (requestedBusinessType && fields === null) {
      const now = new Date().toISOString();
      const existing = db
        .prepare(`SELECT COUNT(*) AS count FROM bizzibuddi_custom_field_definitions WHERE user_id = ?`)
        .get(userId)?.count || 0;

      if (!existing && template.fields.length) {
        const insert = db.prepare(
          `INSERT INTO bizzibuddi_custom_field_definitions
           (id, user_id, entity_type, name, field_key, field_type, options_json, unit, required, sort_order, active, created_at, updated_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1, ?, ?)`
        );
        template.fields.forEach((field, index) => {
          insert.run(
            randomUUID(), userId, "person", field.name, field.key, field.type,
            JSON.stringify(field.options || []), field.unit || "", 0, index, now, now
          );
        });
      }
    }

    if (fields) {
      replaceCustomFieldDefinitions(userId, fields);
    }

    db.exec("COMMIT");
  } catch (error) {
    db.exec("ROLLBACK");
    throw error;
  }

  return toAccount(getUserById(userId));
}


function createSessionCookie(userId, request) {
  const secure =
    process.env.NODE_ENV === "production" ||
    String(request.headers["x-forwarded-proto"] || "").split(",")[0].trim() === "https";

  return [
    `${COOKIE_NAME}=${createSession(userId)}`,
    "Path=/",
    "HttpOnly",
    secure ? "Secure" : "",
    "SameSite=Strict",
    `Max-Age=${SESSION_MAX_AGE_SECONDS}`,
  ]
    .filter(Boolean)
    .join("; ");
}

function createLogoutCookie(request) {
  const secure =
    process.env.NODE_ENV === "production" ||
    String(request.headers["x-forwarded-proto"] || "").split(",")[0].trim() === "https";

  return [
    `${COOKIE_NAME}=`,
    "Path=/",
    "HttpOnly",
    secure ? "Secure" : "",
    "SameSite=Strict",
    "Max-Age=0",
  ]
    .filter(Boolean)
    .join("; ");
}

function revokeSession(request) {
  const token = readCookie(request, COOKIE_NAME);
  if (!token) return;

  getDatabase()
    .prepare("DELETE FROM bizzibuddi_sessions WHERE token_hash = ?")
    .run(hashSessionToken(token));
}

function isSameOrigin(request) {
  const origin = String(request.headers.origin || "").trim();

  if (!origin) return true;

  let originUrl;

  try {
    originUrl = new URL(origin);
  } catch {
    return false;
  }

  const forwardedProto = String(
    request.headers["x-forwarded-proto"] || ""
  )
    .split(",")[0]
    .trim()
    .toLowerCase();

  const protocol = forwardedProto || (process.env.NODE_ENV === "production" ? "https" : "http");
  const forwardedHost = String(request.headers["x-forwarded-host"] || "").split(",")[0].trim();
  const requestHost = String(request.headers.host || "").split(",")[0].trim();
  const candidateHosts = [forwardedHost, requestHost].filter(Boolean);

  return candidateHosts.some((candidateHost) => {
    try {
      const candidateUrl = new URL(`${protocol}://${candidateHost}`);
      return (
        originUrl.protocol === candidateUrl.protocol &&
        originUrl.hostname.toLowerCase() === candidateUrl.hostname.toLowerCase() &&
        (originUrl.port || (originUrl.protocol === "https:" ? "443" : "80")) ===
          (candidateUrl.port || (candidateUrl.protocol === "https:" ? "443" : "80"))
      );
    } catch {
      return false;
    }
  });
}

function sendJson(response, statusCode, payload, headers = {}) {
  const body = JSON.stringify(payload);

  response.writeHead(statusCode, {
    "Content-Type": "application/json; charset=utf-8",
    "Content-Length": Buffer.byteLength(body),
    "Cache-Control": "no-store",
    ...headers,
  });

  response.end(body);
}

async function readJsonBody(request) {
  return new Promise((resolveBody, rejectBody) => {
    let body = "";
    let size = 0;
    let settled = false;

    request.setEncoding("utf8");

    request.on("data", (chunk) => {
      if (settled) return;

      size += Buffer.byteLength(chunk);

      if (size > MAX_BODY_BYTES) {
        settled = true;
        rejectBody(new Error("Request body is too large."));
        request.destroy();
        return;
      }

      body += chunk;
    });

    request.on("end", () => {
      if (settled) return;
      settled = true;

      if (!body.trim()) {
        resolveBody({});
        return;
      }

      try {
        resolveBody(JSON.parse(body));
      } catch {
        rejectBody(new Error("Request body must contain valid JSON."));
      }
    });

    request.on("error", (error) => {
      if (!settled) {
        settled = true;
        rejectBody(error);
      }
    });
  });
}

const BIZZIBUDDI_JOB_STATUSES = ["New", "In progress", "Waiting", "Complete"];

function validateJobPayload(payload) {
  const title = String(payload?.title || "").trim();
  const personId = String(payload?.personId || "").trim();
  const status = String(payload?.status || "New").trim();
  const dueDate = String(payload?.dueDate || "").trim();
  const description = String(payload?.description || "").trim();
  const priceInput = payload?.price === "" ? 0 : (payload?.price ?? 0);
  const priceCents = readMoneyCents(
    priceInput,
    "Job price must be a valid amount with no more than two decimal places."
  );
  const hourlyRateInput = payload?.hourlyRate === "" || payload?.hourlyRate == null
    ? null
    : payload.hourlyRate;
  const hourlyRateCents = hourlyRateInput === null
    ? null
    : readMoneyCents(
        hourlyRateInput,
        "Job hourly rate must be a valid amount with no more than two decimal places."
      );
  const chargeOutRateInput = payload?.chargeOutHourlyRate === "" || payload?.chargeOutHourlyRate == null
    ? null
    : payload.chargeOutHourlyRate;
  const chargeOutRateCents = chargeOutRateInput === null
    ? null
    : readMoneyCents(
        chargeOutRateInput,
        "Job customer charge-out rate must be a valid amount with no more than two decimal places."
      );

  if (!title || title.length > 160) {
    throw new Error("Job name is required and must be 160 characters or fewer.");
  }

  if (!personId) {
    throw new Error("Please select a person for this job.");
  }

  if (!BIZZIBUDDI_JOB_STATUSES.includes(status)) {
    throw new Error("Please select a valid job status.");
  }

  if (dueDate && !isValidDateString(dueDate)) {
    throw new Error("Please enter a valid job due date.");
  }

  if (description.length > 2000) {
    throw new Error("Job description must be 2000 characters or fewer.");
  }

  if (priceCents < 0 || priceCents > 10000000000) {
    throw new Error("Job price must be a valid non-negative amount.");
  }
  if (hourlyRateCents !== null && (hourlyRateCents < 0 || hourlyRateCents > 10000000000)) {
    throw new Error("Job hourly rate must be a valid non-negative amount.");
  }
  if (chargeOutRateCents !== null && (chargeOutRateCents < 0 || chargeOutRateCents > 10000000000)) {
    throw new Error("Job customer charge-out rate must be a valid non-negative amount.");
  }

  return {
    title,
    personId,
    status,
    dueDate,
    description,
    price: fromCents(priceCents),
    hourlyRate: hourlyRateCents === null ? null : fromCents(hourlyRateCents),
    chargeOutHourlyRate: chargeOutRateCents === null ? null : fromCents(chargeOutRateCents),
  };
}

function toJob(row) {
  if (!row) return null;

  return {
    id: row.id,
    personId: row.person_id || null,
    title: row.title,
    description: row.description || "",
    clientName: row.client_name || "Unassigned",
    status: row.status,
    dueDate: row.due_date || "",
    price: Number(row.price || 0),
    hourlyRate: row.hourly_rate_cents == null ? null : fromCents(Number(row.hourly_rate_cents)),
    chargeOutHourlyRate: row.charge_out_hourly_rate_cents == null
      ? null
      : fromCents(Number(row.charge_out_hourly_rate_cents)),
    createdAt: row.created_at,
    updatedAt: row.updated_at,
    productionStage: row.production_stage || "Not started",
    productionProgress: Number(row.production_progress || 0),
    productionDueDate: row.production_due_date || "",
    productionTaskCount: Number(row.production_task_count || 0),
    productionCompletedTaskCount: Number(row.production_completed_task_count || 0),
    productionTaskProgress: Number(row.production_task_progress || 0),
    productionReadiness: row.production_readiness || "In progress",
    productionReadinessDetail: row.production_readiness_detail || "",
  };
}

function getPersonForUser(userId, personId) {
  return getDatabase()
    .prepare(
      `SELECT id, name
       FROM bizzibuddi_people
       WHERE id = ? AND user_id = ?`
    )
    .get(personId, userId);
}

function getJobs(userId) {
  const jobs = getDatabase()
    .prepare(
      `SELECT
         jobs.id,
         jobs.person_id,
         jobs.title,
         jobs.description,
         jobs.status,
         jobs.due_date,
         jobs.price,
         jobs.hourly_rate_cents,
         jobs.charge_out_hourly_rate_cents,
         jobs.created_at,
         jobs.updated_at,
         people.name AS client_name
       FROM bizzibuddi_jobs AS jobs
       LEFT JOIN bizzibuddi_people AS people
         ON people.id = jobs.person_id
        AND people.user_id = jobs.user_id
       WHERE jobs.user_id = ?
       ORDER BY jobs.created_at DESC`
    )
    .all(userId);

  const productionByJob = new Map(
    getProductionRecords(userId).map((record) => [record.jobId, record])
  );

  return jobs.map((job) => {
    const production = productionByJob.get(job.id);
    const tasks = production?.tasks || [];
    return {
      ...job,
      production_stage: production?.stage || "Not started",
      production_progress: production ? productionStageProgress(production.stage) : 0,
      production_due_date: production?.dueDate || "",
      production_task_count: tasks.length,
      production_completed_task_count: tasks.filter((task) => task.complete).length,
      production_task_progress: productionTaskProgress(tasks),
      production_readiness: productionReadiness(
        production?.stage,
        production?.dueDate,
        tasks
      ).status,
      production_readiness_detail: productionReadiness(
        production?.stage,
        production?.dueDate,
        tasks
      ).detail,
    };
  });
}

function createJob(userId, payload) {
  const { title, personId, status, dueDate, description, price, hourlyRate, chargeOutHourlyRate } = validateJobPayload(payload);
  const person = getPersonForUser(userId, personId);

  if (!person) {
    throw new Error("The selected person could not be found.");
  }

  const now = new Date().toISOString();
  const job = {
    id: randomUUID(),
    person_id: person.id,
    title,
    status,
    due_date: dueDate,
    description,
    price,
    hourly_rate_cents: hourlyRate === null ? null : calculatedMoneyCents(hourlyRate),
    charge_out_hourly_rate_cents: chargeOutHourlyRate === null
      ? null
      : calculatedMoneyCents(chargeOutHourlyRate),
    created_at: now,
    updated_at: now,
  };

  getDatabase()
    .prepare(
      `INSERT INTO bizzibuddi_jobs (
        id, user_id, person_id, title, status, due_date, description, price,
        hourly_rate_cents, charge_out_hourly_rate_cents, created_at, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    )
    .run(
      job.id,
      userId,
      job.person_id,
      job.title,
      job.status,
      job.due_date,
      job.description,
      job.price,
      job.hourly_rate_cents,
      job.charge_out_hourly_rate_cents,
      job.created_at,
      job.updated_at
    );

  createAutomationEvent(userId, {
    type: "job-created",
    title: "Job created",
    detail: job.title + " was created for " + person.name + ".",
    sourceKey: "job-created:" + job.id + ":" + job.created_at,
    jobId: job.id,
  });

  getDatabase()
    .prepare(
      `INSERT INTO bizzibuddi_production (
        id, user_id, job_id, job_title, stage, due_date, notes, tasks_json, created_at, updated_at
      ) VALUES (?, ?, ?, ?, 'Not started', ?, '', '[]', ?, ?)`
    )
    .run(randomUUID(), userId, job.id, job.title, job.due_date, now, now);

  createAutomationEvent(userId, {
    type: "job-production-started",
    title: "Production tracking ready",
    detail: job.title + " is ready for production tracking.",
    sourceKey: "job-production-started:" + job.id + ":" + now,
    jobId: job.id,
  });

  const createdJob = getJobs(userId).find((item) => item.id === job.id) || null;
  return toJob(createdJob);
}

function updateJob(userId, jobId, payload) {
  const { title, personId, status, dueDate, description, price, hourlyRate, chargeOutHourlyRate } = validateJobPayload(payload);
  const person = getPersonForUser(userId, personId);

  if (!person) {
    throw new Error("The selected person could not be found.");
  }

  const existing = getDatabase()
    .prepare("SELECT id, title, status, person_id, due_date, description, price, hourly_rate_cents, charge_out_hourly_rate_cents FROM bizzibuddi_jobs WHERE id = ? AND user_id = ?")
    .get(jobId, userId);

  if (!existing) return null;

  const nextHourlyRateCents = payload?.hourlyRate === undefined
    ? (existing.hourly_rate_cents == null ? null : Number(existing.hourly_rate_cents))
    : (hourlyRate === null ? null : calculatedMoneyCents(hourlyRate));
  const nextChargeOutRateCents = payload?.chargeOutHourlyRate === undefined
    ? (existing.charge_out_hourly_rate_cents == null ? null : Number(existing.charge_out_hourly_rate_cents))
    : (chargeOutHourlyRate === null ? null : calculatedMoneyCents(chargeOutHourlyRate));
  const now = new Date().toISOString();
  const result = getDatabase()
    .prepare(
      `UPDATE bizzibuddi_jobs
       SET person_id = ?, title = ?, status = ?, due_date = ?, description = ?, price = ?,
           hourly_rate_cents = ?, charge_out_hourly_rate_cents = ?, updated_at = ?
       WHERE id = ? AND user_id = ?`
    )
    .run(person.id, title, status, dueDate, description, price,
      nextHourlyRateCents, nextChargeOutRateCents, now, jobId, userId);

  if (!result.changes) return null;

  getDatabase()
    .prepare(
      `UPDATE bizzibuddi_production
       SET due_date = ?, updated_at = ?
       WHERE job_id = ? AND user_id = ?`
    )
    .run(dueDate, now, jobId, userId);

  if (existing.status !== status) {
    createAutomationEvent(userId, {
      type: "job-status-changed",
      title: "Job status changed",
      detail: title + ": " + existing.status + " â†’ " + status + ".",
      sourceKey: "job-status:" + jobId + ":" + existing.status + ":" + status + ":" + now,
      jobId,
    });
  } else if (
    existing.title !== title ||
    existing.person_id !== person.id ||
    existing.due_date !== dueDate ||
    existing.description !== description ||
    Number(existing.price || 0) !== price ||
    (existing.hourly_rate_cents == null ? null : Number(existing.hourly_rate_cents)) !==
      nextHourlyRateCents ||
    (existing.charge_out_hourly_rate_cents == null ? null : Number(existing.charge_out_hourly_rate_cents)) !==
      nextChargeOutRateCents
  ) {
    createAutomationEvent(userId, {
      type: "job-updated",
      title: "Job updated",
      detail: title + " was updated.",
      sourceKey: "job-updated:" + jobId + ":" + now,
      jobId,
    });
  }

  const updatedJob = getJobs(userId).find((item) => item.id === jobId) || null;
  return toJob(updatedJob);
}

function deleteJob(userId, jobId) {
  const database = getDatabase();
  database.exec("BEGIN IMMEDIATE");

  try {
    const job = database
      .prepare("SELECT id FROM bizzibuddi_jobs WHERE id = ? AND user_id = ?")
      .get(jobId, userId);

    if (!job) {
      database.exec("ROLLBACK");
      return false;
    }

    const paymentCount = database
      .prepare(
        `SELECT COUNT(*) AS count
         FROM bizzibuddi_job_payments
         WHERE job_id = ? AND user_id = ?`
      )
      .get(jobId, userId);

    if (Number(paymentCount?.count || 0) > 0) {
      throw new Error("This job has recorded payments and cannot be deleted.");
    }

    const paymentActivityCount = database
      .prepare(
        `SELECT COUNT(*) AS count
         FROM bizzibuddi_automation_events
         WHERE user_id = ? AND job_id = ?
           AND type IN (
             'finance-job-payment-recorded',
             'finance-job-refund-recorded',
             'finance-job-payment-updated',
             'finance-job-payment-removed'
           )`
      )
      .get(userId, jobId);
    const jobPhotoFiles = database.prepare(
      "SELECT storage_name FROM bizzibuddi_job_photos WHERE user_id = ? AND job_id = ?"
    ).all(userId, jobId);

    if (Number(paymentActivityCount?.count || 0) > 0) {
      throw new Error(
        "This job has payment activity history and cannot be deleted. Keep it for your financial records."
      );
    }

    const result = database
      .prepare(
        `DELETE FROM bizzibuddi_jobs
         WHERE id = ? AND user_id = ?`
      )
      .run(jobId, userId);

    database.exec("COMMIT");
    for (const photo of jobPhotoFiles) {
      try { unlinkSync(jobPhotoFilePath(userId, jobId, photo.storage_name)); } catch {}
    }
    return Boolean(result.changes);
  } catch (error) {
    database.exec("ROLLBACK");
    throw error;
  }
}

const BIZZIBUDDI_INVOICE_STATUSES = ["Issued", "Part Paid", "Paid", "Overdue"];

function isValidDateString(value) {
  const text = String(value || "").trim();
  if (!/^\d{4}-\d{2}-\d{2}$/.test(text)) return false;

  const [year, month, day] = text.split("-").map(Number);
  const date = new Date(Date.UTC(year, month - 1, day));

  return (
    Number.isInteger(year) &&
    Number.isInteger(month) &&
    Number.isInteger(day) &&
    month >= 1 &&
    month <= 12 &&
    day >= 1 &&
    date.getUTCFullYear() === year &&
    date.getUTCMonth() === month - 1 &&
    date.getUTCDate() === day
  );
}

function isValidTimeString(value) {
  const text = String(value || "").trim();
  if (!/^\d{2}:\d{2}$/.test(text)) return false;

  const [hours, minutes] = text.split(":").map(Number);
  return hours >= 0 && hours <= 23 && minutes >= 0 && minutes <= 59;
}

function todayDate() {
  return new Date().toISOString().slice(0, 10);
}

function getBrisbaneDateKey() {
  const parts = new Intl.DateTimeFormat("en-AU", {
    timeZone: "Australia/Brisbane",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).formatToParts(new Date());
  const values = Object.fromEntries(parts.map(({ type, value }) => [type, value]));
  return `${values.year}-${values.month}-${values.day}`;
}

function getDateDifferenceInDays(startDate, endDate) {
  if (!isValidDateString(startDate) || !isValidDateString(endDate)) return null;

  const [startYear, startMonth, startDay] = startDate.split("-").map(Number);
  const [endYear, endMonth, endDay] = endDate.split("-").map(Number);
  const start = Date.UTC(startYear, startMonth - 1, startDay);
  const end = Date.UTC(endYear, endMonth - 1, endDay);

  return Math.round((end - start) / 86_400_000);
}

function validateInvoicePayload(payload, taxSettings = null) {
  const personId = String(payload?.personId || "").trim();
  const issueDate = String(payload?.issueDate || todayDate()).trim();
  const requestedDueDate = String(payload?.dueDate || "").trim();
  const paymentTermsMode = ["days", "manual", "none"].includes(String(payload?.paymentTermsMode || ""))
    ? String(payload.paymentTermsMode)
    : (requestedDueDate ? "manual" : "days");
  const rawPaymentTermsDays = Number(payload?.paymentTermsDays ?? 7);
  if (!Number.isFinite(rawPaymentTermsDays) || rawPaymentTermsDays < 0 || rawPaymentTermsDays > 3650) {
    throw new Error("Payment terms must be between 0 and 3650 days.");
  }
  const paymentTermsDays = Math.round(rawPaymentTermsDays);
  let dueDate = requestedDueDate;
  if (paymentTermsMode === "none") dueDate = "";
  if (paymentTermsMode === "days") {
    const [year, month, day] = issueDate.split("-").map(Number);
    if (isValidDateString(issueDate)) {
      const date = new Date(Date.UTC(year, month - 1, day + paymentTermsDays));
      dueDate = date.toISOString().slice(0, 10);
    }
  }
  const description = String(payload?.description || "").trim().slice(0, 200);
  const jobId = String(payload?.jobId || "").trim();
  const notes = String(payload?.notes || "").trim().slice(0, 1000);

  if (!personId) throw new Error("Please select a person for this invoice.");
  if (!isValidDateString(issueDate)) throw new Error("Please enter a valid invoice issue date.");
  if (paymentTermsMode === "manual" && !isValidDateString(dueDate)) {
    throw new Error("Please enter a valid invoice due date.");
  }
  if (!Number.isInteger(paymentTermsDays) || paymentTermsDays < 0 || paymentTermsDays > 3650) {
    throw new Error("Payment terms must be between 0 and 3650 days.");
  }

  const hasLineItems = Array.isArray(payload?.lineItems);
  const lineItems = hasLineItems ? payload.lineItems.map((item, index) => {
    const itemDescription = String(item?.description || "").trim().slice(0, 200);
    const quantity = Number(item?.quantity ?? 1);
    const rateCents = readMoneyCents(
      item?.rate ?? item?.unitPrice ?? 0,
      "Each invoice line rate must be a valid amount with no more than two decimal places."
    );
    if (!itemDescription) throw new Error(`Enter a description for invoice line ${index + 1}.`);
    if (!Number.isFinite(quantity) || quantity <= 0 || quantity > 100000 ||
        Math.abs(quantity * 1000 - Math.round(quantity * 1000)) > 0.000001) {
      throw new Error(`Invoice line ${index + 1} quantity must be greater than zero and use no more than three decimal places.`);
    }
    if (rateCents < 0 || rateCents > 10000000000) {
      throw new Error(`Invoice line ${index + 1} rate must be a valid non-negative amount.`);
    }
    const lineTotalCents = item?.lineTotalOverride != null && item.lineTotalOverride !== ""
      ? readMoneyCents(
          item.lineTotalOverride,
          "Each invoice line total must be a valid amount with no more than two decimal places."
        )
      : Math.round(quantity * rateCents);
    if (!Number.isSafeInteger(lineTotalCents) || lineTotalCents < 0 || lineTotalCents > 10000000000) {
      throw new Error("Invoice line total is outside the supported range.");
    }
    return {
      description: itemDescription,
      quantity,
      rateCents,
      lineTotalCents,
    };
  }) : [];

  if (hasLineItems && (!lineItems.length || lineItems.length > 100)) {
    throw new Error("An invoice must contain between 1 and 100 line items.");
  }

  const subtotalCents = hasLineItems
    ? lineItems.reduce((sum, item) => sum + item.lineTotalCents, 0)
    : readMoneyCents(payload?.amount ?? 0, "Invoice amount must be a valid amount with no more than two decimal places.");

  const taxRegistered = Boolean(taxSettings?.tax_registered);
  const taxRateBasisPoints = taxRegistered ? Number(taxSettings?.tax_rate_basis_points || 0) : 0;
  const taxLabel = taxRegistered ? String(taxSettings?.tax_label || "GST") : "";
  const taxAmountCents = hasLineItems
    ? Math.round(subtotalCents * taxRateBasisPoints / 10000)
    : 0;
  const totalCents = hasLineItems ? subtotalCents + taxAmountCents : subtotalCents;

  if (!Number.isSafeInteger(totalCents) || totalCents <= 0 || totalCents > 10000000000) {
    throw new Error("Invoice total must be greater than zero and within the supported range.");
  }

  return {
    personId,
    amount: fromCents(totalCents),
    subtotalCents: hasLineItems ? subtotalCents : null,
    taxLabel,
    taxRateBasisPoints: hasLineItems ? taxRateBasisPoints : 0,
    taxAmountCents: hasLineItems ? taxAmountCents : 0,
    lineItems,
    hasLineItems,
    issueDate,
    dueDate,
    paymentTermsMode,
    paymentTermsDays,
    description,
    jobId,
    notes,
  };
}

function getInvoicePerson(userId, personId) {
  return getDatabase()
    .prepare(
      `SELECT id, name
       FROM bizzibuddi_people
       WHERE id = ? AND user_id = ?`
    )
    .get(personId, userId);
}

function getInvoicePaymentTotal(userId, invoiceId) {
  const row = getDatabase()
    .prepare(
      `SELECT COALESCE(SUM(CASE WHEN payment_type = 'Refund' THEN -amount ELSE amount END), 0) AS amount_paid
       FROM bizzibuddi_payments
       WHERE invoice_id = ? AND user_id = ?`
    )
    .get(invoiceId, userId);

  return Number(row?.amount_paid || 0);
}

function toInvoicePayment(row) {
  if (!row) return null;

  return {
    id: row.id,
    invoiceId: row.invoice_id,
    amount: Number(row.amount || 0),
    paymentType: row.payment_type === "Refund" ? "Refund" : "Payment",
    date: row.date,
    method: row.method || "Other",
    description: row.description || "",
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

function getInvoiceLineItems(userId, invoiceId) {
  return getDatabase()
    .prepare(
      `SELECT id, description, quantity, rate_cents, line_total_cents, sort_order
       FROM bizzibuddi_invoice_line_items
       WHERE invoice_id = ? AND user_id = ?
       ORDER BY sort_order, id`
    )
    .all(invoiceId, userId)
    .map((row) => {
      const quantity = Number(row.quantity);
      const rateCents = Number(row.rate_cents || 0);
      const lineTotalCents = Number(row.line_total_cents || 0);
      const calculatedLineTotalCents = Math.round(quantity * rateCents);
      return {
        id: row.id,
        description: row.description,
        quantity,
        rate: fromCents(rateCents),
        lineTotal: fromCents(lineTotalCents),
        ...(lineTotalCents !== calculatedLineTotalCents
          ? { lineTotalOverride: fromCents(lineTotalCents) }
          : {}),
      };
    });
}

function getInvoicePayments(userId, invoiceId) {
  return getDatabase()
    .prepare(
      `SELECT id, invoice_id, amount, payment_type, date, method, description, created_at, updated_at
       FROM bizzibuddi_payments
       WHERE invoice_id = ? AND user_id = ?
       ORDER BY date DESC, created_at DESC`
    )
    .all(invoiceId, userId)
    .map(toInvoicePayment);
}

function formatPaymentAuditCurrency(value) {
  return new Intl.NumberFormat("en-AU", {
    style: "currency",
    currency: "AUD",
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  }).format(Number(value) || 0);
}

function formatPaymentAuditDate(value) {
  const raw = String(value || "");
  if (!raw) return "Date not set";

  const parts = raw.split("-");
  if (parts.length === 3 && parts[0].length === 4) {
    const date = new Date(
      Number(parts[0]),
      Number(parts[1]) - 1,
      Number(parts[2])
    );
    if (!Number.isNaN(date.getTime())) {
      return date.toLocaleDateString("en-AU", {
        day: "numeric",
        month: "short",
        year: "numeric",
      });
    }
  }

  const date = new Date(raw);
  if (Number.isNaN(date.getTime())) return raw;

  return date.toLocaleDateString("en-AU", {
    day: "numeric",
    month: "short",
    year: "numeric",
  });
}

function getInvoicePaymentActivity(userId, invoiceId) {
  const database = getDatabase();
  const payments = getInvoicePayments(userId, invoiceId);
  const invoice = database
    .prepare(
      `SELECT number
       FROM bizzibuddi_invoices
       WHERE id = ? AND user_id = ?`
    )
    .get(invoiceId, userId);
  const invoiceNumber = invoice?.number || invoiceId;
  const paymentIds = new Set(payments.map((payment) => payment.id));

  const events = database
    .prepare(
      `SELECT id, type, title, detail, source_key, created_at
       FROM bizzibuddi_automation_events
       WHERE user_id = ?
         AND type IN (
           'finance-payment-recorded', 'finance-refund-recorded',
           'finance-payment-updated',
           'finance-payment-removed'
         )
       ORDER BY created_at DESC
       LIMIT 500`
    )
    .all(userId)
    .filter((row) => {
      const sourceKey = String(row.source_key || "");
      const detail = String(row.detail || "");

      if (sourceKey.includes(":" + invoiceId)) return true;

      if (
        [...paymentIds].some((paymentId) =>
          sourceKey.includes(":" + paymentId + ":")
        )
      ) {
        return true;
      }

      return detail.includes(invoiceNumber);
    })
    .map((row) => ({
      id: row.id,
      type: row.type,
      title: row.title,
      detail: row.detail,
      createdAt: row.created_at,
    }));

  return events.sort(
    (left, right) =>
      new Date(right.createdAt || 0).getTime() -
      new Date(left.createdAt || 0).getTime()
  );
}

function getInvoiceStatus(amount, amountPaid, storedStatus, dueDate) {
  const balance = Math.max(0, Number(amount || 0) - Number(amountPaid || 0));

  if (balance <= 0) return "Paid";
  if (Number(amountPaid || 0) > 0) return "Part Paid";
  if (storedStatus === "Draft") return "Draft";
  if (dueDate && dueDate < todayDate()) return "Overdue";
  return "Issued";
}

function toInvoice(row) {
  if (!row) return null;

  const amount = Number(row.amount || 0);
  const amountPaid = Number(row.amount_paid || 0);
  const balance = Math.max(0, amount - amountPaid);

  return {
    id: row.id,
    number: row.number,
    personId: row.person_id || null,
    personName: row.person_name || "Unassigned",
    amount,
    amountPaid,
    balance,
    issueDate: row.issue_date,
    dueDate: row.due_date || "",
    paymentTermsMode: row.payment_terms_mode || (row.due_date ? "manual" : "none"),
    paymentTermsDays: Number(row.payment_terms_days ?? 7),
    paymentDetails: parseJsonObject(row.payment_details_json),
    businessDetails: parseJsonObject(row.business_details_json),
    showQuantity: Boolean(row.show_quantity),
    showRate: Boolean(row.show_rate),
    description: row.description || "",
    jobId: row.job_id || null,
    jobTitle: row.job_title || "",
    notes: row.notes || "",
    lineItems: Array.isArray(row.lineItems) ? row.lineItems : [],
    subtotal: row.subtotal_cents == null ? null : fromCents(Number(row.subtotal_cents)),
    taxLabel: row.tax_label || "",
    taxRate: Number(row.tax_rate_basis_points || 0) / 100,
    taxAmount: fromCents(Number(row.tax_amount_cents || 0)),
    parentInvoiceId: row.parent_invoice_id || null,
    parentInvoiceNumber: row.parent_invoice_number || "",
    payments: Array.isArray(row.payments) ? row.payments : [],
    paymentActivity: Array.isArray(row.paymentActivity)
      ? row.paymentActivity
      : Array.isArray(row.payment_activity)
        ? row.payment_activity
        : [],
    status: getInvoiceStatus(amount, amountPaid, row.status, row.due_date),
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

function getInvoices(userId) {
  const invoices = getDatabase()
    .prepare(
      `SELECT
         invoices.id,
         invoices.number,
         invoices.person_id,
         invoices.amount,
         invoices.status,
         invoices.issue_date,
         invoices.due_date,
         invoices.payment_terms_mode,
         invoices.payment_terms_days,
         invoices.payment_details_json,
         invoices.business_details_json,
         invoices.show_quantity,
         invoices.show_rate,
         invoices.description,
         invoices.job_id,
         invoices.notes,
         invoices.subtotal_cents,
         invoices.tax_label,
         invoices.tax_rate_basis_points,
         invoices.tax_amount_cents,
         invoices.parent_invoice_id,
         parent.number AS parent_invoice_number,
         jobs.title AS job_title,
         invoices.created_at,
         invoices.updated_at,
         people.name AS person_name,
         COALESCE(
           (SELECT SUM(CASE WHEN payments.payment_type = 'Refund' THEN -payments.amount ELSE payments.amount END)
            FROM bizzibuddi_payments AS payments
            WHERE payments.invoice_id = invoices.id
              AND payments.user_id = invoices.user_id),
           0
         ) AS amount_paid
       FROM bizzibuddi_invoices AS invoices
       LEFT JOIN bizzibuddi_invoices AS parent
         ON parent.id = invoices.parent_invoice_id
        AND parent.user_id = invoices.user_id
       LEFT JOIN bizzibuddi_people AS people
         ON people.id = invoices.person_id
        AND people.user_id = invoices.user_id
       LEFT JOIN bizzibuddi_jobs AS jobs
         ON jobs.id = invoices.job_id
        AND jobs.user_id = invoices.user_id
       WHERE invoices.user_id = ?
       ORDER BY invoices.created_at DESC, invoices.id DESC`
    )
    .all(userId);

  return invoices.map((invoice) => ({
    ...invoice,
    payments: getInvoicePayments(userId, invoice.id),
    paymentActivity: getInvoicePaymentActivity(userId, invoice.id),
    lineItems: getInvoiceLineItems(userId, invoice.id),
  }));
}

function nextInvoiceNumber(userId) {
  const prefix = "INV-";
  for (let attempt = 0; attempt < 10; attempt += 1) {
    const number = prefix + String(Math.floor(100000 + Math.random() * 900000));
    const existing = getDatabase()
      .prepare(
        `SELECT id FROM bizzibuddi_invoices
         WHERE user_id = ? AND number = ?`
      )
      .get(userId, number);
    if (!existing) return number;
  }
  return prefix + Date.now().toString().slice(-8);
}

function getInvoiceTaxSettings(userId) {
  return getDatabase().prepare(
    `SELECT tax_registered, tax_label, tax_rate_basis_points
     FROM workspaces WHERE owner_user_id = ? ORDER BY created_at LIMIT 1`
  ).get(userId) || { tax_registered: 0, tax_label: "GST", tax_rate_basis_points: 0 };
}

function replaceInvoiceLineItems(userId, invoiceId, lineItems, now) {
  const database = getDatabase();
  database.prepare(
    "DELETE FROM bizzibuddi_invoice_line_items WHERE invoice_id = ? AND user_id = ?"
  ).run(invoiceId, userId);
  const insert = database.prepare(
    `INSERT INTO bizzibuddi_invoice_line_items
     (id, user_id, invoice_id, sort_order, description, quantity, rate_cents, line_total_cents, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
  );
  lineItems.forEach((item, index) => insert.run(
    randomUUID(), userId, invoiceId, index, item.description, item.quantity,
    item.rateCents, item.lineTotalCents, now, now
  ));
}

function getWorkspaceBusinessDetails(userId) {
  const workspace = getDatabase().prepare(
    `SELECT name, business_type, terminology_json, business_phone, business_email,
            business_address, business_website, tax_registered, tax_label,
            tax_rate_basis_points, tax_registration_number
     FROM workspaces WHERE owner_user_id = ? ORDER BY created_at LIMIT 1`
  ).get(userId) || {};
  const logoPath = businessLogoFilePath(userId);
  let logoDataUrl = "";
  if (existsSync(logoPath)) {
    const image = readFileSync(logoPath);
    const contentType = detectBusinessLogoType(image);
    if (contentType && image.length <= BUSINESS_LOGO_MAX_BYTES) {
      logoDataUrl = `data:${contentType};base64,${image.toString("base64")}`;
    }
  }
  return {
    name: workspace.name || "",
    phone: workspace.business_phone || "",
    email: workspace.business_email || "",
    address: workspace.business_address || "",
    website: workspace.business_website || "",
    businessType: workspace.business_type || "general",
    terminology: parseJsonObject(workspace.terminology_json),
    taxRegistered: Number(workspace.tax_registered || 0) === 1,
    taxLabel: workspace.tax_label || "GST",
    taxRate: Number(workspace.tax_rate_basis_points || 0) / 100,
    taxRegistrationNumber: workspace.tax_registration_number || "",
    logoDataUrl,
  };
}

function refreshDocumentBusinessDetails(userId) {
  const database = getDatabase();
  const businessDetails = getWorkspaceBusinessDetails(userId);
  const paymentDetails = getWorkspacePaymentDetails(userId);
  const now = new Date().toISOString();

  database.exec("BEGIN IMMEDIATE");
  try {
    const insertHistory = database.prepare(
      `INSERT INTO bizzibuddi_document_profile_history
       (id, user_id, document_type, document_id, document_number, document_status,
        previous_business_details_json, previous_payment_details_json, captured_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`
    );

    const invoices = database.prepare(
      `SELECT id, number, status, business_details_json, payment_details_json
       FROM bizzibuddi_invoices WHERE user_id = ?`
    ).all(userId);
    const updateInvoice = database.prepare(
      `UPDATE bizzibuddi_invoices
       SET business_details_json = ?, payment_details_json = ?, updated_at = ?
       WHERE id = ? AND user_id = ?`
    );

    for (const invoice of invoices) {
      insertHistory.run(
        randomUUID(), userId, "invoice", invoice.id, invoice.number || "",
        invoice.status || "", invoice.business_details_json || "{}",
        invoice.payment_details_json || "{}", now
      );
      updateInvoice.run(
        JSON.stringify(businessDetails), JSON.stringify(paymentDetails),
        now, invoice.id, userId
      );
    }

    const quotes = database.prepare(
      `SELECT id, number, status, data_json FROM bizzibuddi_quotes WHERE user_id = ?`
    ).all(userId);
    const updateQuote = database.prepare(
      `UPDATE bizzibuddi_quotes SET data_json = ?, updated_at = ?
       WHERE id = ? AND user_id = ?`
    );

    for (const row of quotes) {
      let quote = {};
      try { quote = JSON.parse(row.data_json || "{}"); } catch { quote = {}; }
      const previousBusinessDetails = quote.businessDetails && typeof quote.businessDetails === "object"
        ? quote.businessDetails : {};
      const previousPaymentDetails = quote.paymentDetails && typeof quote.paymentDetails === "object"
        ? quote.paymentDetails : {};
      insertHistory.run(
        randomUUID(), userId, "quote", row.id, row.number || quote.number || "",
        row.status || quote.status || "", JSON.stringify(previousBusinessDetails),
        JSON.stringify(previousPaymentDetails), now
      );
      quote.businessDetails = businessDetails;
      quote.paymentDetails = paymentDetails;
      updateQuote.run(JSON.stringify(quote), now, row.id, userId);
    }

    database.exec("COMMIT");
    return {
      updatedInvoices: invoices.length,
      updatedQuotes: quotes.length,
      archivedOriginalSnapshots: invoices.length + quotes.length,
    };
  } catch (error) {
    database.exec("ROLLBACK");
    throw error;
  }
}

function getWorkspacePaymentDetails(userId) {
  const workspace = getDatabase().prepare(
    `SELECT payment_bank_account_name, payment_bank_bsb, payment_bank_account_number,
            payment_payid, payment_instructions, payment_methods_json
     FROM workspaces WHERE owner_user_id = ? ORDER BY created_at LIMIT 1`
  ).get(userId) || {};
  return {
    bankAccountName: workspace.payment_bank_account_name || "",
    bsb: workspace.payment_bank_bsb || "",
    accountNumber: workspace.payment_bank_account_number || "",
    payId: workspace.payment_payid || "",
    instructions: workspace.payment_instructions || "",
    acceptedPaymentMethods: parseJsonArray(workspace.payment_methods_json, []),
  };
}

function createInvoice(userId, payload, parentInvoiceId = null) {
  const taxSettings = getInvoiceTaxSettings(userId);
  const values = validateInvoicePayload(payload, taxSettings);
  const person = getInvoicePerson(userId, values.personId);

  if (!person) throw new Error("The selected person could not be found.");
  const job = values.jobId ? getDatabase().prepare(
    "SELECT id, title, person_id FROM bizzibuddi_jobs WHERE id = ? AND user_id = ?"
  ).get(values.jobId, userId) : null;
  if (values.jobId && (!job || job.person_id !== person.id)) {
    throw new Error("Choose a job linked to the selected client.");
  }

  let parent = null;
  if (parentInvoiceId) {
    parent = getDatabase().prepare(
      `SELECT id, person_id, job_id, status, payment_details_json, business_details_json FROM bizzibuddi_invoices
       WHERE id = ? AND user_id = ?`
    ).get(parentInvoiceId, userId);
    if (!parent) throw new Error("The original invoice could not be found.");
    if (parent.person_id !== person.id) throw new Error("A supplementary invoice must belong to the same client as the original invoice.");
  }

  const now = new Date().toISOString();
  const paymentDetails = parent
    ? parseJsonObject(parent.payment_details_json)
    : getWorkspacePaymentDetails(userId);
  const businessDetails = parent
    ? parseJsonObject(parent.business_details_json)
    : getWorkspaceBusinessDetails(userId);
  const requestedStatus = String(payload?.status || "Draft").trim();
  if (!["Draft", "Issued"].includes(requestedStatus)) {
    throw new Error("New invoices can only be saved as Draft or Issued.");
  }

  const invoice = {
    id: randomUUID(),
    user_id: userId,
    person_id: person.id,
    number: nextInvoiceNumber(userId),
    amount: values.amount,
    status: requestedStatus,
    issue_date: values.issueDate,
    due_date: values.dueDate,
    payment_terms_mode: values.paymentTermsMode,
    payment_terms_days: values.paymentTermsDays,
    show_quantity: Number(Boolean(payload?.showQuantity)),
    show_rate: Number(Boolean(payload?.showRate)),
    payment_details_json: JSON.stringify(paymentDetails),
    business_details_json: JSON.stringify(businessDetails),
    description: values.description,
    job_id: job?.id || parent?.job_id || null,
    job_title: job?.title || "",
    notes: values.notes,
    subtotal_cents: values.subtotalCents,
    tax_label: values.taxLabel,
    tax_rate_basis_points: values.taxRateBasisPoints,
    tax_amount_cents: values.taxAmountCents,
    parent_invoice_id: parent?.id || null,
    created_at: now,
    updated_at: now,
  };

  const database = getDatabase();
  database.exec("BEGIN IMMEDIATE");
  try {
    database.prepare(
      `INSERT INTO bizzibuddi_invoices (
        id, user_id, person_id, number, amount, status, issue_date, due_date,
        description, job_id, notes, subtotal_cents, tax_label,
        tax_rate_basis_points, tax_amount_cents, parent_invoice_id, payment_details_json,
        business_details_json, payment_terms_mode, payment_terms_days, show_quantity, show_rate, created_at, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    ).run(
      invoice.id, invoice.user_id, invoice.person_id, invoice.number, invoice.amount,
      invoice.status, invoice.issue_date, invoice.due_date, invoice.description,
      invoice.job_id, invoice.notes, invoice.subtotal_cents, invoice.tax_label,
      invoice.tax_rate_basis_points, invoice.tax_amount_cents,
      invoice.parent_invoice_id, invoice.payment_details_json, invoice.business_details_json, invoice.payment_terms_mode,
      invoice.payment_terms_days, Number(Boolean(payload?.showQuantity)), Number(Boolean(payload?.showRate)), invoice.created_at, invoice.updated_at
    );
    if (values.hasLineItems) {
      replaceInvoiceLineItems(userId, invoice.id, values.lineItems, now);
    }
    database.exec("COMMIT");
  } catch (error) {
    database.exec("ROLLBACK");
    throw error;
  }

  return toInvoice({
    ...invoice,
    person_name: person.name,
    amount_paid: 0,
    payments: [],
    paymentActivity: [],
    lineItems: values.lineItems.map((item) => ({
      id: null, description: item.description, quantity: item.quantity,
      rate: fromCents(item.rateCents), lineTotal: fromCents(item.lineTotalCents),
    })),
  });
}

function createSupplementaryInvoice(userId, invoiceId, payload) {
  const original = getDatabase().prepare(
    `SELECT id, person_id, job_id, status
     FROM bizzibuddi_invoices WHERE id = ? AND user_id = ?`
  ).get(invoiceId, userId);
  if (!original) return null;
  if (String(original.status) === "Draft") {
    throw new Error("Issue the original invoice before creating a supplementary invoice.");
  }
  const childPayload = {
    ...payload,
    personId: original.person_id,
    jobId: payload?.jobId || original.job_id || "",
  };
  return createInvoice(userId, childPayload, original.id);
}

function updateInvoice(userId, invoiceId, payload) {
  const database = getDatabase();
  const values = validateInvoicePayload(payload, getInvoiceTaxSettings(userId));
  const person = getInvoicePerson(userId, values.personId);
  if (!person) throw new Error("The selected person could not be found.");
  const job = values.jobId
    ? getDatabase().prepare(
        "SELECT id, person_id FROM bizzibuddi_jobs WHERE id = ? AND user_id = ?"
      ).get(values.jobId, userId)
    : null;
  if (values.jobId && (!job || job.person_id !== person.id)) {
    throw new Error("Choose a job linked to the selected client.");
  }

  // Lock the invoice and its payment total together so a concurrent payment
  // cannot make the saved invoice total lower than the amount actually paid.
  database.exec("BEGIN IMMEDIATE");
  try {
    const existing = database.prepare(
      `SELECT id, status, amount, due_date FROM bizzibuddi_invoices WHERE id = ? AND user_id = ?`
    ).get(invoiceId, userId);
    if (!existing) {
      database.exec("ROLLBACK");
      return null;
    }

    // Editing document content must not be blocked solely because the invoice
    // has been issued. Financial safeguards below still prevent reducing the
    // total below payments already recorded; payment rows are never changed.

    const paid = getInvoicePaymentTotal(userId, invoiceId);
    if (calculatedMoneyCents(values.amount) < calculatedMoneyCents(paid)) {
      throw new Error("The invoice total cannot be less than payments already recorded.");
    }

    const now = new Date().toISOString();
    // Preserve the stored lifecycle state. The public status is derived from
    // payments and due date by toInvoice(); editing text/lines must not reissue it.
    const status = String(existing.status || "Draft");
    database.prepare(
      `UPDATE bizzibuddi_invoices
       SET person_id = ?, amount = ?, status = ?, issue_date = ?, due_date = ?,
           payment_terms_mode = ?, payment_terms_days = ?, show_quantity = ?, show_rate = ?, description = ?,
           subtotal_cents = ?, tax_label = ?, tax_rate_basis_points = ?, tax_amount_cents = ?,
           job_id = ?, notes = ?, updated_at = ?
       WHERE id = ? AND user_id = ?`
    ).run(
      values.personId, values.amount, status, values.issueDate, values.dueDate,
      values.paymentTermsMode, values.paymentTermsDays, Number(Boolean(payload?.showQuantity)), Number(Boolean(payload?.showRate)), values.description, values.subtotalCents, values.taxLabel,
      values.taxRateBasisPoints, values.taxAmountCents, values.jobId || null,
      values.notes, now, invoiceId, userId
    );
    if (values.hasLineItems) {
      replaceInvoiceLineItems(userId, invoiceId, values.lineItems, now);
    } else {
      const existingLineItems = database.prepare(
        "SELECT COUNT(*) AS count FROM bizzibuddi_invoice_line_items WHERE invoice_id = ? AND user_id = ?"
      ).get(invoiceId, userId);
      if (Number(existingLineItems?.count || 0) > 0) {
        throw new Error("This invoice contains line items. Reopen it with the line-item editor to make changes.");
      }
    }

    const row = database.prepare(
      `SELECT invoices.*, people.name AS person_name,
        COALESCE((SELECT SUM(CASE WHEN payment_type = 'Refund' THEN -amount ELSE amount END) FROM bizzibuddi_payments WHERE invoice_id = invoices.id AND user_id = invoices.user_id), 0) AS amount_paid
       FROM bizzibuddi_invoices AS invoices
       LEFT JOIN bizzibuddi_people AS people
         ON people.id = invoices.person_id AND people.user_id = invoices.user_id
       WHERE invoices.id = ? AND invoices.user_id = ?`
    ).get(invoiceId, userId);
    const result = toInvoice({
      ...row,
      payments: getInvoicePayments(userId, invoiceId),
      paymentActivity: getInvoicePaymentActivity(userId, invoiceId),
      lineItems: getInvoiceLineItems(userId, invoiceId),
    });
    database.exec("COMMIT");
    return result;
  } catch (error) {
    database.exec("ROLLBACK");
    throw error;
  }
}

function deleteInvoice(userId, invoiceId) {
  const database = getDatabase();

  // Keep the payment checks and delete in one write transaction. This also
  // protects audit history when a payment was recorded and later removed.
  database.exec("BEGIN IMMEDIATE");
  try {
    const invoice = database.prepare(
      "SELECT id FROM bizzibuddi_invoices WHERE id = ? AND user_id = ?"
    ).get(invoiceId, userId);
    if (!invoice) {
      database.exec("ROLLBACK");
      return null;
    }

    const supplementaryCount = database.prepare(
      "SELECT COUNT(*) AS count FROM bizzibuddi_invoices WHERE parent_invoice_id = ? AND user_id = ?"
    ).get(invoiceId, userId);
    if (Number(supplementaryCount?.count || 0) > 0) {
      throw new Error("This invoice has supplementary invoices linked to it and cannot be deleted.");
    }

    const paymentCount = database.prepare(
      "SELECT COUNT(*) AS count FROM bizzibuddi_payments WHERE invoice_id = ? AND user_id = ?"
    ).get(invoiceId, userId);
    if (Number(paymentCount?.count || 0) > 0) {
      throw new Error("This invoice has recorded payments and cannot be deleted.");
    }

    const activityCount = database.prepare(
      `SELECT COUNT(*) AS count
       FROM bizzibuddi_automation_events
       WHERE user_id = ?
         AND type IN ('finance-payment-recorded', 'finance-refund-recorded', 'finance-payment-updated', 'finance-payment-removed')
         AND (
           source_key LIKE '%:' || ? || ':%'
           OR source_key LIKE '%:' || ?
         )`
    ).get(userId, invoiceId, invoiceId);
    if (Number(activityCount?.count || 0) > 0) {
      throw new Error("This invoice has payment activity history and cannot be deleted. Keep it for your financial records.");
    }

    database.prepare(
      "DELETE FROM bizzibuddi_invoices WHERE id = ? AND user_id = ?"
    ).run(invoiceId, userId);
    database.exec("COMMIT");
    return { id: invoiceId };
  } catch (error) {
    database.exec("ROLLBACK");
    throw error;
  }
}

function issueInvoice(userId, invoiceId) {
  const database = getDatabase();
  const invoice = database
    .prepare(
      `SELECT id, amount, status, due_date
       FROM bizzibuddi_invoices
       WHERE id = ? AND user_id = ?`
    )
    .get(invoiceId, userId);

  if (!invoice) return null;
  if (String(invoice.status) !== "Draft") {
    throw new Error("Only draft invoices can be issued.");
  }

  const now = new Date().toISOString();
  const paid = getInvoicePaymentTotal(userId, invoiceId);
  const nextStatus = getInvoiceStatus(invoice.amount, paid, "Issued", invoice.due_date);

  database
    .prepare(
      `UPDATE bizzibuddi_invoices
       SET status = ?, updated_at = ?
       WHERE id = ? AND user_id = ?`
    )
    .run(nextStatus, now, invoiceId, userId);

  return toInvoice({
    ...database
      .prepare(
        `SELECT invoices.*, people.name AS person_name,
                COALESCE((SELECT SUM(CASE WHEN payment_type = 'Refund' THEN -amount ELSE amount END) FROM bizzibuddi_payments WHERE invoice_id = invoices.id AND user_id = invoices.user_id), 0) AS amount_paid
         FROM bizzibuddi_invoices AS invoices
         LEFT JOIN bizzibuddi_people AS people
           ON people.id = invoices.person_id AND people.user_id = invoices.user_id
         WHERE invoices.id = ? AND invoices.user_id = ?`
      )
      .get(invoiceId, userId),
    payments: getInvoicePayments(userId, invoiceId),
    paymentActivity: getInvoicePaymentActivity(userId, invoiceId),
    lineItems: getInvoiceLineItems(userId, invoiceId),
  });
}

function recordInvoicePayment(userId, invoiceId, payload = {}) {
  const database = getDatabase();

  // Lock the invoice and its payment history before calculating
  // the available balance or refund limit.
  database.exec("BEGIN IMMEDIATE");

  try {
    const invoice = database.prepare(
      `SELECT id, number, amount, status, due_date
       FROM bizzibuddi_invoices
       WHERE id = ? AND user_id = ?`
    ).get(invoiceId, userId);

    if (!invoice) {
      database.exec("ROLLBACK");
      return null;
    }

    if (String(invoice.status) === "Draft") {
      throw new Error("Issue the invoice before recording a payment or refund.");
    }

    const paymentType =
      String(payload?.paymentType || "Payment").trim() === "Refund"
        ? "Refund"
        : "Payment";

    // Read the latest total after obtaining the write lock.
    const currentPaid = getInvoicePaymentTotal(userId, invoiceId);
    const currentPaidCents = calculatedMoneyCents(currentPaid);
    const invoiceAmountCents = calculatedMoneyCents(Number(invoice.amount || 0));
    const balanceCents = Math.max(0, invoiceAmountCents - currentPaidCents);
    const maximumCents = paymentType === "Refund"
      ? Math.max(0, currentPaidCents)
      : balanceCents;
    const maximum = fromCents(maximumCents);

    const requestedAmount =
      payload?.amount === undefined ||
      payload?.amount === null ||
      payload?.amount === ""
        ? maximum
        : payload.amount;
    const amountCents = readMoneyCents(
      requestedAmount,
      "Payment or refund amount must be a valid amount with no more than two decimal places."
    );
    const amount = fromCents(amountCents);

    const method = String(payload?.method || "Other")
      .trim()
      .slice(0, 60) || "Other";

    const date = String(payload?.date || todayDate()).trim();

    const description = String(
      payload?.description || paymentType
    ).trim().slice(0, 160) || paymentType;

    if (amountCents <= 0 || amountCents > maximumCents) {
      throw new Error(
        paymentType === "Refund"
          ? `Refund amount must be greater than zero and no more than the amount received (${maximum.toFixed(2)}).`
          : `Payment amount must be greater than zero and no more than the remaining balance (${maximum.toFixed(2)}).`
      );
    }

    if (!isValidDateString(date)) {
      throw new Error("Please enter a valid transaction date.");
    }

    const now = new Date().toISOString();

    const payment = {
      id: randomUUID(),
      user_id: userId,
      invoice_id: invoiceId,
      amount,
      payment_type: paymentType,
      date,
      method,
      description,
      created_at: now,
      updated_at: now,
    };

    database.prepare(
      `INSERT INTO bizzibuddi_payments (
        id, user_id, invoice_id, amount, payment_type,
        date, method, description, created_at, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    ).run(
      payment.id,
      userId,
      invoiceId,
      amount,
      paymentType,
      date,
      method,
      description,
      now,
      now
    );

    const nextPaidCents = currentPaidCents +
      (paymentType === "Refund" ? -amountCents : amountCents);
    const nextPaid = fromCents(nextPaidCents);

    const nextStatus = getInvoiceStatus(
      invoice.amount,
      nextPaid,
      invoice.status,
      invoice.due_date
    );

    database.prepare(
      `UPDATE bizzibuddi_invoices
       SET status = ?, updated_at = ?
       WHERE id = ? AND user_id = ?`
    ).run(nextStatus, now, invoiceId, userId);

    createAutomationEvent(userId, {
      type: paymentType === "Refund"
        ? "finance-refund-recorded"
        : "finance-payment-recorded",
      title: paymentType === "Refund"
        ? "Refund recorded"
        : "Payment recorded",
      detail:
        `${formatPaymentAuditCurrency(amount)} ` +
        `${paymentType.toLowerCase()} recorded on ` +
        `${invoice.number || invoiceId} Â· ` +
        `${formatPaymentAuditDate(date)} Â· ${method}` +
        `${description ? " Â· " + description : ""}.`,
      sourceKey:
        `finance-${paymentType.toLowerCase()}:recorded:${payment.id}:${invoiceId}`,
    });

    database.exec("COMMIT");
  } catch (error) {
    database.exec("ROLLBACK");
    throw error;
  }

  const updatedInvoice = database.prepare(
    `SELECT invoices.*,
            people.name AS person_name,
            COALESCE((
              SELECT SUM(
                CASE WHEN payment_type = 'Refund'
                  THEN -amount
                  ELSE amount
                END
              )
              FROM bizzibuddi_payments
              WHERE invoice_id = invoices.id
                AND user_id = invoices.user_id
            ), 0) AS amount_paid
     FROM bizzibuddi_invoices AS invoices
     LEFT JOIN bizzibuddi_people AS people
       ON people.id = invoices.person_id
      AND people.user_id = invoices.user_id
     WHERE invoices.id = ? AND invoices.user_id = ?`
  ).get(invoiceId, userId);

  return {
    ...toInvoice({
      ...updatedInvoice,
      payments: getInvoicePayments(userId, invoiceId),
    }),
    paymentActivity: getInvoicePaymentActivity(userId, invoiceId),
  };
}
function updateInvoicePayment(userId, invoiceId, paymentId, payload = {}) {
  const database = getDatabase();
  let actualInvoiceId = invoiceId;

  // Lock the invoice payment history before calculating the new balance.
  // This prevents concurrent changes from invalidating refund safeguards.
  database.exec("BEGIN IMMEDIATE");

  try {
    const payment = database.prepare(
      `SELECT payments.id, payments.invoice_id, payments.amount,
              payments.payment_type, payments.date, payments.method,
              payments.description,
              invoices.number AS invoice_number,
              invoices.amount AS invoice_amount,
              invoices.status AS invoice_status,
              invoices.due_date
       FROM bizzibuddi_payments AS payments
       INNER JOIN bizzibuddi_invoices AS invoices
         ON invoices.id = payments.invoice_id
        AND invoices.user_id = payments.user_id
       WHERE payments.id = ? AND payments.user_id = ?`
    ).get(paymentId, userId);

    if (!payment || payment.invoice_id !== invoiceId) {
      database.exec("ROLLBACK");
      return null;
    }

    actualInvoiceId = payment.invoice_id;

    const oldType = payment.payment_type === "Refund"
      ? "Refund"
      : "Payment";

    const nextType = String(payload?.paymentType || oldType).trim() === "Refund"
      ? "Refund"
      : "Payment";

    const currentAmount = Number(payment.amount || 0);

    const currentContribution = oldType === "Refund"
      ? -currentAmount
      : currentAmount;

    const currentPaid = getInvoicePaymentTotal(userId, actualInvoiceId);
    const netWithoutCurrent = currentPaid - currentContribution;

    const maximum = nextType === "Refund"
      ? Math.max(0, netWithoutCurrent)
      : Math.max(0, Number(payment.invoice_amount || 0) - netWithoutCurrent);

    const amountInput =
      payload?.amount === undefined ||
      payload?.amount === null ||
      payload?.amount === ""
        ? currentAmount
        : payload.amount;
    const amountCents = readMoneyCents(
      amountInput,
      "Payment or refund amount must be a valid amount with no more than two decimal places."
    );
    const amount = fromCents(amountCents);

    const method = String(payload?.method || payment.method || "Other")
      .trim()
      .slice(0, 60) || "Other";

    const date = String(payload?.date || payment.date || todayDate()).trim();

    const description = String(
      payload?.description === undefined
        ? payment.description || nextType
        : payload.description
    ).trim().slice(0, 160) || nextType;

    const maximumCents = calculatedMoneyCents(maximum);
    if (amountCents <= 0 || amountCents > maximumCents) {
      throw new Error(
        nextType === "Refund"
          ? `Refund amount must be greater than zero and no more than the available amount received (${maximum.toFixed(2)}).`
          : `Payment amount must be greater than zero and no more than the available invoice balance (${maximum.toFixed(2)}).`
      );
    }

    // Calculate the resulting net receipts before saving anything.
    const netWithoutCurrentCents = calculatedMoneyCents(netWithoutCurrent);
    const nextPaidCents = netWithoutCurrentCents +
      (nextType === "Refund" ? -amountCents : amountCents);
    const nextPaid = fromCents(nextPaidCents);

    // A payment cannot be reduced below the value of existing refunds.
    if (nextPaidCents < 0) {
      const minimumRequired = fromCents(Math.max(0, -netWithoutCurrentCents));

      throw new Error(
        `Payment amount must be at least ${minimumRequired.toFixed(2)} to cover refunds already recorded.`
      );
    }

    if (!isValidDateString(date)) {
      throw new Error("Please enter a valid transaction date.");
    }

    const changes = [];

    if (currentAmount !== amount) {
      changes.push(
        `Amount ${formatPaymentAuditCurrency(currentAmount)} to ${formatPaymentAuditCurrency(amount)}`
      );
    }

    if (oldType !== nextType) {
      changes.push(`Type ${oldType} to ${nextType}`);
    }

    if (String(payment.date || "") !== date) {
      changes.push(
        `Date ${formatPaymentAuditDate(payment.date)} to ${formatPaymentAuditDate(date)}`
      );
    }

    if (String(payment.method || "Other") !== method) {
      changes.push(`Method ${payment.method || "Other"} to ${method}`);
    }

    if (String(payment.description || oldType) !== description) {
      changes.push(
        `Description ${payment.description || oldType} to ${description}`
      );
    }

    const now = new Date().toISOString();

    database.prepare(
      `UPDATE bizzibuddi_payments
       SET amount = ?, payment_type = ?, date = ?, method = ?,
           description = ?, updated_at = ?
       WHERE id = ? AND invoice_id = ? AND user_id = ?`
    ).run(
      amount,
      nextType,
      date,
      method,
      description,
      now,
      paymentId,
      actualInvoiceId,
      userId
    );

    const nextStatus = getInvoiceStatus(
      payment.invoice_amount,
      nextPaid,
      payment.invoice_status,
      payment.due_date
    );

    database.prepare(
      `UPDATE bizzibuddi_invoices
       SET status = ?, updated_at = ?
       WHERE id = ? AND user_id = ?`
    ).run(nextStatus, now, actualInvoiceId, userId);

    if (changes.length) {
      createAutomationEvent(userId, {
        type: "finance-payment-updated",
        title: `${nextType} updated`,
        detail: `${payment.invoice_number || actualInvoiceId} | ${changes.join(" | ")}.`,
        sourceKey: `finance-payment:updated:${actualInvoiceId}:${paymentId}:${now}`,
      });
    }

    database.exec("COMMIT");
  } catch (error) {
    database.exec("ROLLBACK");
    throw error;
  }

  const row = database.prepare(
    `SELECT invoices.*,
            people.name AS person_name,
            COALESCE((
              SELECT SUM(
                CASE WHEN payment_type = 'Refund'
                  THEN -amount
                  ELSE amount
                END
              )
              FROM bizzibuddi_payments
              WHERE invoice_id = invoices.id
                AND user_id = invoices.user_id
            ), 0) AS amount_paid
     FROM bizzibuddi_invoices AS invoices
     LEFT JOIN bizzibuddi_people AS people
       ON people.id = invoices.person_id
      AND people.user_id = invoices.user_id
     WHERE invoices.id = ? AND invoices.user_id = ?`
  ).get(actualInvoiceId, userId);

  return {
    ...toInvoice({
      ...row,
      payments: getInvoicePayments(userId, actualInvoiceId),
    }),
    paymentActivity: getInvoicePaymentActivity(userId, actualInvoiceId),
  };
}
function deleteInvoicePayment(userId, paymentId) {
  const database = getDatabase();
  let invoiceId = "";

  database.exec("BEGIN IMMEDIATE");
  try {
    const payment = database.prepare(
      `SELECT id, invoice_id, amount, payment_type, date, method, description
       FROM bizzibuddi_payments
       WHERE id = ? AND user_id = ?`
    ).get(paymentId, userId);

    if (!payment) {
      database.exec("ROLLBACK");
      return null;
    }

    const invoice = database.prepare(
      `SELECT id, number, amount, status, due_date
       FROM bizzibuddi_invoices
       WHERE id = ? AND user_id = ?`
    ).get(payment.invoice_id, userId);

    if (!invoice) {
      database.exec("ROLLBACK");
      return null;
    }

    const paymentType = payment.payment_type === "Refund" ? "Refund" : "Payment";
    const currentPaid = getInvoicePaymentTotal(userId, payment.invoice_id);
    const contribution = paymentType === "Refund"
      ? -Number(payment.amount || 0)
      : Number(payment.amount || 0);
    const nextPaid = currentPaid - contribution;

    // A receipt cannot be removed while an active refund depends on it.
    // Remove or reduce the refund first so the invoice never ends up with
    // a negative net amount received.
    if (nextPaid < -0.000001) {
      throw new Error(
        "This payment cannot be removed while refunds depend on it. Remove or reduce the related refund first."
      );
    }

    const nextStatus = getInvoiceStatus(
      invoice.amount,
      Math.max(0, nextPaid),
      invoice.status,
      invoice.due_date
    );
    const now = new Date().toISOString();

    database.prepare(
      `DELETE FROM bizzibuddi_payments
       WHERE id = ? AND user_id = ?`
    ).run(paymentId, userId);

    database.prepare(
      `UPDATE bizzibuddi_invoices
       SET status = ?, updated_at = ?
       WHERE id = ? AND user_id = ?`
    ).run(nextStatus, now, payment.invoice_id, userId);

    createAutomationEvent(userId, {
      type: "finance-payment-removed",
      title: `${paymentType} removed`,
      detail: `${formatPaymentAuditCurrency(Number(payment.amount) || 0)} ${paymentType.toLowerCase()} removed from ${invoice.number || payment.invoice_id} Â· ${formatPaymentAuditDate(payment.date)} Â· ${payment.method || "Other"}${payment.description ? " Â· " + payment.description : ""}.`,
      sourceKey: `finance-payment:removed:${payment.invoice_id}:${paymentId}:${now}`,
    });

    invoiceId = payment.invoice_id;
    database.exec("COMMIT");
  } catch (error) {
    database.exec("ROLLBACK");
    throw error;
  }

  const row = database.prepare(
    `SELECT invoices.*, people.name AS person_name,
      COALESCE((SELECT SUM(CASE WHEN payment_type = 'Refund' THEN -amount ELSE amount END)
        FROM bizzibuddi_payments
        WHERE invoice_id = invoices.id AND user_id = invoices.user_id), 0) AS amount_paid
     FROM bizzibuddi_invoices AS invoices
     LEFT JOIN bizzibuddi_people AS people
       ON people.id = invoices.person_id AND people.user_id = invoices.user_id
     WHERE invoices.id = ? AND invoices.user_id = ?`
  ).get(invoiceId, userId);

  return {
    ...toInvoice({ ...row, payments: getInvoicePayments(userId, invoiceId) }),
    paymentActivity: getInvoicePaymentActivity(userId, invoiceId),
  };
}


const BIZZIBUDDI_JOB_PAYMENT_TYPES = [
  "Deposit",
  "Part Payment",
  "Final Payment",
  "Payment",
  "Other",
  "Refund",
];

function normalizeJobPaymentType(value, fallback = "Payment") {
  const requested = String(value ?? fallback).trim();
  if (!BIZZIBUDDI_JOB_PAYMENT_TYPES.includes(requested)) {
    throw new Error("Please select a valid job payment type.");
  }
  return requested;
}

function getJobPaymentTotal(userId, jobId) {
  const row = getDatabase()
    .prepare(
      `SELECT COALESCE(
         SUM(CASE WHEN payment_type = 'Refund' THEN -amount ELSE amount END),
         0
       ) AS amount_paid
       FROM bizzibuddi_job_payments
       WHERE job_id = ? AND user_id = ?`
    )
    .get(jobId, userId);

  return Number(row?.amount_paid || 0);
}

function toJobPayment(row) {
  if (!row) return null;

  return {
    ...parseJsonObject(row.data_json),
    id: row.id,
    jobId: row.job_id,
    jobTitle: row.job_title || "",
    personId: row.person_id || null,
    personName: row.person_name || "Unassigned",
    amount: Number(row.amount || 0),
    paymentType: normalizeJobPaymentType(row.payment_type || "Payment"),
    date: row.date || "",
    method: row.method || "Other",
    description: row.description || "",
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

function getJobPayments(userId, jobId = null) {
  const database = getDatabase();
  const filterByJob = Boolean(jobId);
  const rows = database
    .prepare(
      `SELECT
         payments.id,
         payments.job_id,
         payments.amount,
         payments.payment_type,
         payments.date,
         payments.method,
         payments.description,
         payments.data_json,
         payments.created_at,
         payments.updated_at,
         jobs.title AS job_title,
         jobs.person_id,
         people.name AS person_name
       FROM bizzibuddi_job_payments AS payments
       INNER JOIN bizzibuddi_jobs AS jobs
         ON jobs.id = payments.job_id
        AND jobs.user_id = payments.user_id
       LEFT JOIN bizzibuddi_people AS people
         ON people.id = jobs.person_id
        AND people.user_id = jobs.user_id
       WHERE payments.user_id = ?
         AND (? = 0 OR payments.job_id = ?)
       ORDER BY payments.date DESC, payments.created_at DESC, payments.id DESC`
    )
    .all(userId, filterByJob ? 1 : 0, jobId || "");

  return rows.map(toJobPayment);
}

function getJobPaymentForUser(userId, jobId, paymentId) {
  const row = getDatabase()
    .prepare(
      `SELECT
         payments.id,
         payments.job_id,
         payments.amount,
         payments.payment_type,
         payments.date,
         payments.method,
         payments.description,
         payments.data_json,
         payments.created_at,
         payments.updated_at,
         jobs.title AS job_title,
         jobs.person_id,
         people.name AS person_name
       FROM bizzibuddi_job_payments AS payments
       INNER JOIN bizzibuddi_jobs AS jobs
         ON jobs.id = payments.job_id
        AND jobs.user_id = payments.user_id
       LEFT JOIN bizzibuddi_people AS people
         ON people.id = jobs.person_id
        AND people.user_id = jobs.user_id
       WHERE payments.id = ?
         AND payments.job_id = ?
         AND payments.user_id = ?`
    )
    .get(paymentId, jobId, userId);

  return toJobPayment(row);
}

function getJobPaymentJob(userId, jobId) {
  return getDatabase()
    .prepare(
      `SELECT jobs.id, jobs.title, jobs.price,
              jobs.person_id, people.name AS person_name
       FROM bizzibuddi_jobs AS jobs
       LEFT JOIN bizzibuddi_people AS people
         ON people.id = jobs.person_id
        AND people.user_id = jobs.user_id
       WHERE jobs.id = ? AND jobs.user_id = ?`
    )
    .get(jobId, userId);
}

function validateJobPaymentValues(payload, existing = null) {
  const paymentType = normalizeJobPaymentType(
    payload?.paymentType === undefined ? existing?.payment_type || "Payment" : payload.paymentType
  );
  const amountInput =
    payload?.amount === undefined || payload?.amount === null || payload?.amount === ""
      ? Number(existing?.amount || 0)
      : payload.amount;
  const amountCents = readMoneyCents(
    amountInput,
    "Payment amount must be a valid amount with no more than two decimal places."
  );
  const amount = fromCents(amountCents);
  const method = String(payload?.method ?? existing?.method ?? "Other")
    .trim()
    .slice(0, 60) || "Other";
  const date = String(payload?.date ?? existing?.date ?? todayDate()).trim();
  const description = String(payload?.description ?? existing?.description ?? paymentType)
    .trim()
    .slice(0, 160) || paymentType;

  if (amountCents <= 0 || amountCents > 10000000000) {
    throw new Error("Payment amount must be greater than zero and no more than $100,000,000.");
  }

  if (!isValidDateString(date)) {
    throw new Error("Please enter a valid transaction date.");
  }

  return { amount, paymentType, date, method, description };
}

function getJobPaymentMaximum(job, netWithoutCurrent, paymentType) {
  if (paymentType === "Refund") {
    return Math.max(0, netWithoutCurrent);
  }

  const jobPrice = Number(job?.price || 0);
  if (jobPrice <= 0) return Number.POSITIVE_INFINITY;
  return Math.max(0, jobPrice - netWithoutCurrent);
}

function recordJobPayment(userId, jobId, payload = {}) {
  const database = getDatabase();
  let newPaymentId = "";
  database.exec("BEGIN IMMEDIATE");

  try {
    const job = getJobPaymentJob(userId, jobId);
    if (!job) {
      database.exec("ROLLBACK");
      return null;
    }

    const values = validateJobPaymentValues(payload);
    const currentPaid = getJobPaymentTotal(userId, jobId);
    const maximum = getJobPaymentMaximum(job, currentPaid, values.paymentType);

    if (Number.isFinite(maximum) && toCents(values.amount) > calculatedMoneyCents(maximum)) {
      const limitText = Number.isFinite(maximum)
        ? formatPaymentAuditCurrency(maximum)
        : "the available amount";
      throw new Error(
        values.paymentType === "Refund"
          ? `Refund amount must be greater than zero and no more than the amount received (${limitText}).`
          : `Payment amount exceeds the remaining job balance (${limitText}).`
      );
    }

    const now = new Date().toISOString();
    newPaymentId = randomUUID();
    const payment = {
      id: newPaymentId,
      user_id: userId,
      job_id: jobId,
      amount: values.amount,
      payment_type: values.paymentType,
      date: values.date,
      method: values.method,
      description: values.description,
      data_json: JSON.stringify({
        amount: values.amount,
        paymentType: values.paymentType,
        date: values.date,
        method: values.method,
        description: values.description,
      }),
      created_at: now,
      updated_at: now,
    };

    database.prepare(
      `INSERT INTO bizzibuddi_job_payments (
        id, user_id, job_id, amount, payment_type, date, method,
        description, data_json, created_at, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    ).run(
      payment.id,
      payment.user_id,
      payment.job_id,
      payment.amount,
      payment.payment_type,
      payment.date,
      payment.method,
      payment.description,
      payment.data_json,
      payment.created_at,
      payment.updated_at
    );

    const isRefund = values.paymentType === "Refund";
    createAutomationEvent(userId, {
      type: isRefund ? "finance-job-refund-recorded" : "finance-job-payment-recorded",
      title: isRefund ? "Job refund recorded" : "Job payment recorded",
      detail:
        `${formatPaymentAuditCurrency(values.amount)} ${values.paymentType.toLowerCase()} ` +
        `recorded for ${job.title || jobId} Â· ${formatPaymentAuditDate(values.date)} Â· ${values.method}` +
        `${values.description ? " Â· " + values.description : ""}.`,
      sourceKey: `finance-job-payment:recorded:${payment.id}:${jobId}`,
      jobId,
    });

    database.exec("COMMIT");
  } catch (error) {
    database.exec("ROLLBACK");
    throw error;
  }

  return getJobPaymentForUser(userId, jobId, newPaymentId);
}

function updateJobPayment(userId, jobId, paymentId, payload = {}) {
  const database = getDatabase();
  database.exec("BEGIN IMMEDIATE");

  try {
    const existing = database
      .prepare(
        `SELECT payments.id, payments.job_id, payments.amount,
                payments.payment_type, payments.date, payments.method,
                payments.description, payments.data_json,
                jobs.title AS job_title, jobs.price
         FROM bizzibuddi_job_payments AS payments
         INNER JOIN bizzibuddi_jobs AS jobs
           ON jobs.id = payments.job_id
          AND jobs.user_id = payments.user_id
         WHERE payments.id = ?
           AND payments.job_id = ?
           AND payments.user_id = ?`
      )
      .get(paymentId, jobId, userId);

    if (!existing) {
      database.exec("ROLLBACK");
      return null;
    }

    const oldType = normalizeJobPaymentType(existing.payment_type || "Payment");
    const values = validateJobPaymentValues(payload, existing);
    const currentAmount = Number(existing.amount || 0);
    const oldContribution = oldType === "Refund" ? -currentAmount : currentAmount;
    const currentPaid = getJobPaymentTotal(userId, jobId);
    const netWithoutCurrent = currentPaid - oldContribution;
    const nextContribution = values.paymentType === "Refund" ? -values.amount : values.amount;
    const nextPaid = netWithoutCurrent + nextContribution;

    if (values.paymentType === "Refund") {
      const maximumRefund = Math.max(0, netWithoutCurrent);
      if (calculatedMoneyCents(values.amount) > calculatedMoneyCents(maximumRefund)) {
        throw new Error(
          `Refund amount must be greater than zero and no more than the amount received (${formatPaymentAuditCurrency(maximumRefund)}).`
        );
      }
    }

    if (calculatedMoneyCents(nextPaid) < 0) {
      const minimumRequired = fromCents(Math.max(0, -calculatedMoneyCents(netWithoutCurrent)));
      throw new Error(
        `Payment amount must be at least ${formatPaymentAuditCurrency(minimumRequired)} to cover refunds already recorded.`
      );
    }

    const jobPrice = Number(existing.price || 0);
    if (
      values.paymentType !== "Refund" &&
      jobPrice > 0 &&
      calculatedMoneyCents(nextPaid) > calculatedMoneyCents(currentPaid) &&
      calculatedMoneyCents(nextPaid) > calculatedMoneyCents(jobPrice)
    ) {
      const remaining = Math.max(0, jobPrice - netWithoutCurrent);
      throw new Error(
        `Payment amount exceeds the remaining job balance (${formatPaymentAuditCurrency(remaining)}).`
      );
    }

    const changes = [];
    if (currentAmount !== values.amount) {
      changes.push(
        `Amount ${formatPaymentAuditCurrency(currentAmount)} to ${formatPaymentAuditCurrency(values.amount)}`
      );
    }
    if (oldType !== values.paymentType) changes.push(`Type ${oldType} to ${values.paymentType}`);
    if (String(existing.date || "") !== values.date) {
      changes.push(`Date ${formatPaymentAuditDate(existing.date)} to ${formatPaymentAuditDate(values.date)}`);
    }
    if (String(existing.method || "Other") !== values.method) {
      changes.push(`Method ${existing.method || "Other"} to ${values.method}`);
    }
    if (String(existing.description || oldType) !== values.description) {
      changes.push(`Description ${existing.description || oldType} to ${values.description}`);
    }

    const now = new Date().toISOString();
    const previousData = parseJsonObject(existing.data_json);
    const nextData = {
      ...previousData,
      amount: values.amount,
      paymentType: values.paymentType,
      date: values.date,
      method: values.method,
      description: values.description,
    };

    database.prepare(
      `UPDATE bizzibuddi_job_payments
       SET amount = ?, payment_type = ?, date = ?, method = ?,
           description = ?, data_json = ?, updated_at = ?
       WHERE id = ? AND job_id = ? AND user_id = ?`
    ).run(
      values.amount,
      values.paymentType,
      values.date,
      values.method,
      values.description,
      JSON.stringify(nextData),
      now,
      paymentId,
      jobId,
      userId
    );

    if (changes.length) {
      createAutomationEvent(userId, {
        type: "finance-job-payment-updated",
        title: `${values.paymentType} updated`,
        detail: `${existing.job_title || jobId} | ${changes.join(" | ")}.`,
        sourceKey: `finance-job-payment:updated:${jobId}:${paymentId}:${now}`,
        jobId,
      });
    }

    database.exec("COMMIT");
  } catch (error) {
    database.exec("ROLLBACK");
    throw error;
  }

  return getJobPaymentForUser(userId, jobId, paymentId);
}

function deleteJobPayment(userId, jobId, paymentId) {
  const database = getDatabase();
  database.exec("BEGIN IMMEDIATE");

  try {
    const payment = database
      .prepare(
        `SELECT payments.id, payments.job_id, payments.amount,
                payments.payment_type, payments.date, payments.method,
                payments.description, jobs.title AS job_title
         FROM bizzibuddi_job_payments AS payments
         INNER JOIN bizzibuddi_jobs AS jobs
           ON jobs.id = payments.job_id
          AND jobs.user_id = payments.user_id
         WHERE payments.id = ?
           AND payments.job_id = ?
           AND payments.user_id = ?`
      )
      .get(paymentId, jobId, userId);

    if (!payment) {
      database.exec("ROLLBACK");
      return null;
    }

    const paymentType = normalizeJobPaymentType(payment.payment_type || "Payment");
    const currentPaid = getJobPaymentTotal(userId, jobId);
    const contribution = paymentType === "Refund"
      ? -Number(payment.amount || 0)
      : Number(payment.amount || 0);
    const nextPaid = currentPaid - contribution;

    if (nextPaid < -0.000001) {
      throw new Error(
        "This payment cannot be removed while refunds depend on it. Remove or reduce the related refund first."
      );
    }

    const now = new Date().toISOString();
    database.prepare(
      `DELETE FROM bizzibuddi_job_payments
       WHERE id = ? AND job_id = ? AND user_id = ?`
    ).run(paymentId, jobId, userId);

    createAutomationEvent(userId, {
      type: "finance-job-payment-removed",
      title: `${paymentType} removed`,
      detail:
        `${formatPaymentAuditCurrency(Number(payment.amount) || 0)} ${paymentType.toLowerCase()} ` +
        `removed from ${payment.job_title || jobId} Â· ${formatPaymentAuditDate(payment.date)} Â· ${payment.method || "Other"}` +
        `${payment.description ? " Â· " + payment.description : ""}.`,
      sourceKey: `finance-job-payment:removed:${jobId}:${paymentId}:${now}`,
      jobId,
    });

    database.exec("COMMIT");
  } catch (error) {
    database.exec("ROLLBACK");
    throw error;
  }

  return { id: paymentId, jobId };
}

function toExpense(row) {
  if (!row) return null;

  return {
    id: row.id,
    amount: Number(row.amount || 0),
    date: row.date || "",
    category: row.category || "Other",
    method: row.method || "Other",
    description: row.description || "",
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

function validateExpensePayload(payload = {}) {
  const amountInput = payload?.amount === "" ? 0 : (payload?.amount ?? 0);
  const amountCents = readMoneyCents(
    amountInput,
    "Expense amount must be a valid amount with no more than two decimal places."
  );
  const amount = fromCents(amountCents);
  const date = String(payload?.date || todayDate()).trim();
  const category = String(payload?.category || "Other").trim().slice(0, 80) || "Other";
  const method = String(payload?.method || "Other").trim().slice(0, 60) || "Other";
  const description = String(payload?.description || "").trim().slice(0, 160);

  if (amountCents <= 0) {
    throw new Error("Expense amount must be greater than zero.");
  }

  if (!isValidDateString(date)) {
    throw new Error("Please enter a valid expense date.");
  }

  return { amount, date, category, method, description };
}

function getExpenses(userId) {
  return getDatabase()
    .prepare(
      `SELECT id, amount, date, category, method, description, created_at, updated_at
       FROM bizzibuddi_expenses
       WHERE user_id = ?
       ORDER BY date DESC, created_at DESC`
    )
    .all(userId)
    .map(toExpense);
}

function createExpense(userId, payload = {}) {
  const values = validateExpensePayload(payload);
  const now = new Date().toISOString();
  const expense = {
    id: randomUUID(),
    user_id: userId,
    amount: values.amount,
    date: values.date,
    category: values.category,
    method: values.method,
    description: values.description,
    created_at: now,
    updated_at: now,
  };

  getDatabase()
    .prepare(
      `INSERT INTO bizzibuddi_expenses (
        id, user_id, amount, date, category, method, description, created_at, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`
    )
    .run(
      expense.id,
      expense.user_id,
      expense.amount,
      expense.date,
      expense.category,
      expense.method,
      expense.description,
      expense.created_at,
      expense.updated_at
    );

  createAutomationEvent(userId, {
    type: "finance-expense-recorded",
    title: "Expense recorded",
    detail:
      formatPaymentAuditCurrency(expense.amount) +
      " expense recorded on " +
      formatPaymentAuditDate(expense.date) +
      " Â· " +
      expense.category +
      " Â· " +
      expense.method +
      (expense.description ? " Â· " + expense.description : "") +
      ".",
    sourceKey: "finance-expense:recorded:" + expense.id,
  });

  return toExpense(expense);
}

function updateExpense(userId, expenseId, payload = {}) {
  const database = getDatabase();
  const existing = database
    .prepare(
      `SELECT id, amount, date, category, method, description
       FROM bizzibuddi_expenses
       WHERE id = ? AND user_id = ?`
    )
    .get(expenseId, userId);

  if (!existing) return null;

  const values = validateExpensePayload(payload);
  const changes = [];

  if (Number(existing.amount || 0) !== values.amount) {
    changes.push(
      "Amount " +
      formatPaymentAuditCurrency(Number(existing.amount) || 0) +
      " â†’ " +
      formatPaymentAuditCurrency(values.amount)
    );
  }

  if (String(existing.date || "") !== values.date) {
    changes.push(
      "Date " +
      formatPaymentAuditDate(existing.date) +
      " â†’ " +
      formatPaymentAuditDate(values.date)
    );
  }

  if (String(existing.category || "Other") !== values.category) {
    changes.push(
      "Category " +
      String(existing.category || "Other") +
      " â†’ " +
      values.category
    );
  }

  if (String(existing.method || "Other") !== values.method) {
    changes.push(
      "Method " +
      String(existing.method || "Other") +
      " â†’ " +
      values.method
    );
  }

  if (String(existing.description || "") !== values.description) {
    changes.push(
      "Description " +
      (String(existing.description || "") || "â€”") +
      " â†’ " +
      (values.description || "â€”")
    );
  }

  const now = new Date().toISOString();

  database
    .prepare(
      `UPDATE bizzibuddi_expenses
       SET amount = ?, date = ?, category = ?, method = ?, description = ?, updated_at = ?
       WHERE id = ? AND user_id = ?`
    )
    .run(
      values.amount,
      values.date,
      values.category,
      values.method,
      values.description,
      now,
      expenseId,
      userId
    );

  if (changes.length > 0) {
    createAutomationEvent(userId, {
      type: "finance-expense-updated",
      title: "Expense updated",
      detail: changes.join(" Â· ") + ".",
      sourceKey: "finance-expense:updated:" + expenseId + ":" + now,
    });
  }

  return toExpense(
    getDatabase()
      .prepare(
        `SELECT id, amount, date, category, method, description, created_at, updated_at
         FROM bizzibuddi_expenses
         WHERE id = ? AND user_id = ?`
      )
      .get(expenseId, userId)
  );
}

function deleteExpense(userId, expenseId) {
  const database = getDatabase();
  const expense = database
    .prepare(
      `SELECT id, amount, date, category, method, description
       FROM bizzibuddi_expenses
       WHERE id = ? AND user_id = ?`
    )
    .get(expenseId, userId);

  if (!expense) return null;

  database
    .prepare(
      `DELETE FROM bizzibuddi_expenses
       WHERE id = ? AND user_id = ?`
    )
    .run(expenseId, userId);

  createAutomationEvent(userId, {
    type: "finance-expense-removed",
    title: "Expense removed",
    detail:
      formatPaymentAuditCurrency(Number(expense.amount) || 0) +
      " expense removed from " +
      formatPaymentAuditDate(expense.date) +
      " Â· " +
      String(expense.category || "Other") +
      " Â· " +
      String(expense.method || "Other") +
      (expense.description ? " Â· " + expense.description : "") +
      ".",
    sourceKey: "finance-expense:removed:" + expenseId + ":" + new Date().toISOString(),
  });

  return toExpense(expense);
}

function validateCalendarPayload(payload, existingStatus = "") {
  const title = String(payload?.title || "").trim();
  const date = String(payload?.date || "").trim();
  const time = String(payload?.time || "").trim();
  const personId = String(payload?.personId || "").trim();
  const jobId = String(payload?.jobId || "").trim();
  const notes = String(payload?.notes || "").trim();
  const duration = Number(payload?.duration ?? 60);
  const buffer = Number(payload?.buffer ?? 0);
  const status = normalizeAppointmentStatus(payload?.status || "New Job");
  const currentStatus = normalizeAppointmentStatus(existingStatus);

  if (!title || title.length > 160) throw new Error("Appointment title is required and must be 160 characters or fewer.");
  if (!isValidDateString(date)) throw new Error("Please enter a valid appointment date.");
  if (!isValidTimeString(time)) throw new Error("Please enter a valid appointment time.");
  if (!Number.isInteger(duration) || duration < 5 || duration > 1440) throw new Error("Appointment duration must be between 5 and 1440 minutes.");
  if (!Number.isInteger(buffer) || buffer < 0 || buffer > 480) throw new Error("Appointment buffer must be between 0 and 480 minutes.");

  const isUnchangedExistingStatus = Boolean(currentStatus) &&
    status === currentStatus &&
    !isSelectableAppointmentStatus(currentStatus);
  if (!isSelectableAppointmentStatus(status) && !isUnchangedExistingStatus) {
    throw new Error("Please select a valid appointment status.");
  }

  return {
    title,
    date,
    time,
    personId: personId || null,
    jobId: jobId || null,
    duration,
    buffer,
    status,
    notes: notes.slice(0, 2000),
  };
}

function getCalendarPerson(userId, personId) {
  if (!personId) return null;
  return getDatabase().prepare(
    `SELECT id, name FROM bizzibuddi_people WHERE id = ? AND user_id = ?`
  ).get(personId, userId);
}

function getCalendarJob(userId, jobId) {
  if (!jobId) return null;
  return getDatabase().prepare(
    `SELECT id, title FROM bizzibuddi_jobs WHERE id = ? AND user_id = ?`
  ).get(jobId, userId);
}

function toCalendarEntry(row) {
  if (!row) return null;
  return {
    id: row.id,
    title: row.title,
    date: row.date,
    time: row.time,
    personId: row.person_id || null,
    personName: row.person_name || "",
    jobId: row.job_id || null,
    jobTitle: row.job_title || "",
    duration: row.duration,
    buffer: row.buffer,
    status: row.status,
    notes: row.notes,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

function getCalendar(userId) {
  return getDatabase().prepare(
    `SELECT calendar.id, calendar.title, calendar.date, calendar.time,
            calendar.person_id, calendar.job_id, calendar.duration,
            calendar.buffer, calendar.status, calendar.notes,
            calendar.created_at, calendar.updated_at,
            people.name AS person_name, jobs.title AS job_title
     FROM bizzibuddi_calendar AS calendar
     LEFT JOIN bizzibuddi_people AS people
       ON people.id = calendar.person_id AND people.user_id = calendar.user_id
     LEFT JOIN bizzibuddi_jobs AS jobs
       ON jobs.id = calendar.job_id AND jobs.user_id = calendar.user_id
     WHERE calendar.user_id = ?
     ORDER BY calendar.date ASC, calendar.time ASC, calendar.created_at ASC`
  ).all(userId);
}

function createCalendarEntry(userId, payload) {
  const values = validateCalendarPayload(payload);
  const person = getCalendarPerson(userId, values.personId);
  const job = getCalendarJob(userId, values.jobId);

  if (values.personId && !person) throw new Error("The selected person could not be found.");
  if (values.jobId && !job) throw new Error("The selected job could not be found.");

  const now = new Date().toISOString();
  const entry = { id: randomUUID(), ...values, created_at: now, updated_at: now };

  getDatabase().prepare(
    `INSERT INTO bizzibuddi_calendar (
      id, user_id, person_id, job_id, title, date, time,
      duration, buffer, status, notes, created_at, updated_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
  ).run(
    entry.id, userId, entry.personId, entry.jobId, entry.title,
    entry.date, entry.time, entry.duration, entry.buffer,
    entry.status, entry.notes, entry.created_at, entry.updated_at
  );

  return toCalendarEntry({ ...entry, person_name: person?.name || "", job_title: job?.title || "" });
}

function updateCalendarEntry(userId, entryId, payload) {
  const existing = getDatabase().prepare(
    "SELECT status FROM bizzibuddi_calendar WHERE id = ? AND user_id = ?"
  ).get(entryId, userId);
  if (!existing) return null;

  const values = validateCalendarPayload(payload, existing.status);
  const person = getCalendarPerson(userId, values.personId);
  const job = getCalendarJob(userId, values.jobId);

  if (values.personId && !person) throw new Error("The selected person could not be found.");
  if (values.jobId && !job) throw new Error("The selected job could not be found.");

  const now = new Date().toISOString();
  const result = getDatabase().prepare(
    `UPDATE bizzibuddi_calendar
     SET person_id = ?, job_id = ?, title = ?, date = ?, time = ?,
         duration = ?, buffer = ?, status = ?, notes = ?, updated_at = ?
     WHERE id = ? AND user_id = ?`
  ).run(
    values.personId, values.jobId, values.title, values.date, values.time,
    values.duration, values.buffer, values.status, values.notes,
    now, entryId, userId
  );

  if (!result.changes) return null;

  return toCalendarEntry(getDatabase().prepare(
    `SELECT calendar.id, calendar.title, calendar.date, calendar.time,
            calendar.person_id, calendar.job_id, calendar.duration,
            calendar.buffer, calendar.status, calendar.notes,
            calendar.created_at, calendar.updated_at,
            people.name AS person_name, jobs.title AS job_title
     FROM bizzibuddi_calendar AS calendar
     LEFT JOIN bizzibuddi_people AS people
       ON people.id = calendar.person_id AND people.user_id = calendar.user_id
     LEFT JOIN bizzibuddi_jobs AS jobs
       ON jobs.id = calendar.job_id AND jobs.user_id = calendar.user_id
     WHERE calendar.id = ? AND calendar.user_id = ?`
  ).get(entryId, userId));
}

function deleteCalendarEntry(userId, entryId) {
  const result = getDatabase().prepare(
    `DELETE FROM bizzibuddi_calendar WHERE id = ? AND user_id = ?`
  ).run(entryId, userId);
  return Boolean(result.changes);
}


function validatePersonPayload(payload) {
  const name = String(payload?.name || "").trim();
  const email = normalizeEmail(payload?.email);
  const phone = String(payload?.phone || "").trim();
  const clientSince = String(payload?.clientSince || "").trim();
  const relationshipType = String(payload?.relationshipType || "client").trim().toLowerCase();

  if (!name || name.length > 120) {
    throw new Error("Person name is required and must be 120 characters or fewer.");
  }

  if (email && (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) || email.length > 254)) {
    throw new Error("Please enter a valid email address.");
  }

  if (phone.length > 60) {
    throw new Error("Phone number must be 60 characters or fewer.");
  }

  if (clientSince && !isValidDateString(clientSince)) {
    throw new Error("Please enter a valid client since date.");
  }

  if (!["client", "contact"].includes(relationshipType)) {
    throw new Error("Please choose Client or Contact.");
  }

  return { name, email, phone, clientSince, relationshipType };
}

function toPerson(row) {
  if (!row) return null;

  return {
    id: row.id,
    name: row.name,
    email: row.email,
    phone: row.phone,
    clientSince: row.client_since || "",
    relationshipType: row.relationship_type || "client",
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

function getPeople(userId) {
  return getDatabase()
    .prepare(
      `SELECT id, name, email, phone, client_since, relationship_type, created_at, updated_at
       FROM bizzibuddi_people
       WHERE user_id = ?
       ORDER BY created_at DESC`
    )
    .all(userId);
}

function createPerson(userId, payload) {
  const { name, email, phone, clientSince, relationshipType } = validatePersonPayload(payload);
  const now = new Date().toISOString();
  const person = {
    id: randomUUID(),
    name,
    email,
    phone,
    client_since: clientSince,
    relationship_type: relationshipType,
    created_at: now,
    updated_at: now,
  };

  getDatabase()
    .prepare(
      `INSERT INTO bizzibuddi_people (
        id, user_id, name, email, phone, client_since, relationship_type, created_at, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`
    )
    .run(
      person.id,
      userId,
      person.name,
      person.email,
      person.phone,
      person.client_since,
      person.relationship_type,
      person.created_at,
      person.updated_at
    );

  return toPerson(person);
}

function updatePerson(userId, personId, payload) {
  const { name, email, phone, clientSince, relationshipType } = validatePersonPayload(payload);
  const now = new Date().toISOString();

  const result = getDatabase()
    .prepare(
      `UPDATE bizzibuddi_people
       SET name = ?, email = ?, phone = ?, client_since = ?, relationship_type = ?, updated_at = ?
       WHERE id = ? AND user_id = ?`
    )
    .run(name, email, phone, clientSince, relationshipType, now, personId, userId);

  if (!result.changes) return null;

  return toPerson(
    getDatabase()
      .prepare(
        `SELECT id, name, email, phone, client_since, relationship_type, created_at, updated_at
         FROM bizzibuddi_people
         WHERE id = ? AND user_id = ?`
      )
      .get(personId, userId)
  );
}

function deletePerson(userId, personId) {
  const result = getDatabase()
    .prepare(
      `DELETE FROM bizzibuddi_people
       WHERE id = ? AND user_id = ?`
    )
    .run(personId, userId);

  return Boolean(result.changes);
}

function getMeasurements(userId, personId) {
  const person = getDatabase()
    .prepare(
      `SELECT id FROM bizzibuddi_people
       WHERE id = ? AND user_id = ?`
    )
    .get(personId, userId);

  if (!person) return null;

  return getDatabase()
    .prepare(
      `SELECT id, person_id, label, data_json, created_at, updated_at
       FROM bizzibuddi_measurements
       WHERE person_id = ? AND user_id = ?
       ORDER BY created_at DESC`
    )
    .all(personId, userId)
    .map(toMeasurement);
}

function toMeasurement(row) {
  if (!row) return null;
  let data = {};
  try {
    const parsed = JSON.parse(String(row.data_json || "{}"));
    data = parsed && typeof parsed === "object" && !Array.isArray(parsed) ? parsed : {};
  } catch {
    data = {};
  }

  return {
    id: row.id,
    personId: row.person_id,
    label: row.label || "Measurement set",
    data,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

function validateMeasurementPayload(payload) {
  const label = String(payload?.label || "Measurement set").trim();
  const allowedFields = [
    "bust",
    "waist",
    "hip",
    "shoulder",
    "sleeve",
    "neck",
    "backWaist",
    "inseam",
    "height",
    "shoeSize",
    "notes",
  ];
  const data = {};

  if (!label || label.length > 120) {
    throw new Error("Measurement label is required and must be 120 characters or fewer.");
  }

  for (const field of allowedFields) {
    const value = String(payload?.data?.[field] ?? "").trim();
    if (value.length > 120) {
      throw new Error("Measurement values must be 120 characters or fewer.");
    }
    if (value) data[field] = value;
  }

  if (!Object.keys(data).length) {
    throw new Error("Please enter at least one measurement.");
  }

  return { label, data };
}

function createMeasurement(userId, personId, payload) {
  const person = getDatabase()
    .prepare(
      `SELECT id FROM bizzibuddi_people
       WHERE id = ? AND user_id = ?`
    )
    .get(personId, userId);

  if (!person) return null;

  const { label, data } = validateMeasurementPayload(payload);
  const now = new Date().toISOString();
  const measurement = {
    id: randomUUID(),
    user_id: userId,
    person_id: personId,
    label,
    data_json: JSON.stringify(data),
    created_at: now,
    updated_at: now,
  };

  getDatabase()
    .prepare(
      `INSERT INTO bizzibuddi_measurements (
        id, user_id, person_id, label, data_json, created_at, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?)`
    )
    .run(
      measurement.id,
      measurement.user_id,
      measurement.person_id,
      measurement.label,
      measurement.data_json,
      measurement.created_at,
      measurement.updated_at
    );

  return toMeasurement(measurement);
}



const BIZZIBUDDI_PRODUCTION_STAGES = [
  "Not started",
  "In production",
  "Quality check",
  "Ready",
  "Complete",
];

function productionStageProgress(stage) {
  const index = BIZZIBUDDI_PRODUCTION_STAGES.indexOf(stage);
  if (index < 0) return 0;
  return Math.round((index / (BIZZIBUDDI_PRODUCTION_STAGES.length - 1)) * 100);
}

function productionTaskProgress(tasks) {
  const total = Array.isArray(tasks) ? tasks.length : 0;
  if (!total) return 0;
  const completed = tasks.filter((task) => task.complete).length;
  return Math.round((completed / total) * 100);
}

function productionReadiness(stage, dueDate, tasks) {
  const normalizedStage = String(stage || "Not started");
  const totalTasks = Array.isArray(tasks) ? tasks.length : 0;
  const completedTasks = Array.isArray(tasks) ? tasks.filter((task) => task.complete).length : 0;
  const today = new Date().toISOString().slice(0, 10);

  if (normalizedStage === "Complete") {
    return { status: "Complete", detail: "Production is complete." };
  }

  if (dueDate && dueDate < today) {
    return { status: "Overdue", detail: "Ready-by date has passed." };
  }

  if (normalizedStage === "Ready") {
    if (totalTasks > 0 && completedTasks < totalTasks) {
      return { status: "Tasks outstanding", detail: (totalTasks - completedTasks) + " production task(s) remain." };
    }
    return { status: "Ready", detail: "Production is ready for completion." };
  }

  if (normalizedStage === "Not started") {
    return { status: "Not started", detail: "Production has not started." };
  }

  return { status: "In progress", detail: "Production is moving through its workflow." };
}

function validateProductionPayload(payload) {
  const jobId = String(payload?.jobId || "").trim();
  const stage = String(payload?.stage || "Not started").trim();
  const dueDate = String(payload?.dueDate || "").trim();
  const notes = String(payload?.notes || "").trim();
  const tasks = Array.isArray(payload?.tasks) ? payload.tasks : [];

  if (!jobId) throw new Error("Please select a job for this production record.");
  if (!BIZZIBUDDI_PRODUCTION_STAGES.includes(stage)) throw new Error("Please select a valid production stage.");
  if (dueDate && !isValidDateString(dueDate)) throw new Error("Please enter a valid production ready-by date.");
  if (notes.length > 2000) throw new Error("Production notes must be 2000 characters or fewer.");
  if (tasks.length > 100) throw new Error("Production cannot contain more than 100 tasks.");

  const normalizedTasks = tasks.map((task, index) => {
    const title = String(task?.title || "").trim();
    if (!title || title.length > 200) throw new Error("Production task " + (index + 1) + " must contain a title of 200 characters or fewer.");
    return { id: String(task?.id || randomUUID()), title, complete: Boolean(task?.complete) };
  });

  return { jobId, stage, dueDate, notes, tasks: normalizedTasks };
}

function toProductionRecord(row) {
  if (!row) return null;
  let tasks = [];
  try {
    const parsed = JSON.parse(String(row.tasks_json || "[]"));
    tasks = Array.isArray(parsed) ? parsed : [];
  } catch {
    tasks = [];
  }
  return {
    id: row.id, jobId: row.job_id, jobTitle: row.job_title || "Untitled job",
    stage: row.stage, dueDate: row.due_date || "", notes: row.notes || "", tasks,
    createdAt: row.created_at, updatedAt: row.updated_at,
  };
}

function getProductionRecords(userId) {
  return getDatabase()
    .prepare(`SELECT id, job_id, job_title, stage, due_date, notes, tasks_json, created_at, updated_at
      FROM bizzibuddi_production
      WHERE user_id = ?
      ORDER BY updated_at DESC`)
    .all(userId)
    .map(toProductionRecord);
}

function saveProductionRecord(userId, payload) {
  const values = validateProductionPayload(payload);
  const database = getDatabase();
  const job = database.prepare(`SELECT id, title FROM bizzibuddi_jobs WHERE id = ? AND user_id = ?`).get(values.jobId, userId);
  if (!job) throw new Error("The selected job could not be found.");

  const existing = database.prepare(`SELECT id, stage, tasks_json, created_at FROM bizzibuddi_production WHERE job_id = ? AND user_id = ?`).get(values.jobId, userId);
  const existingTasks = (() => {
    if (!existing?.tasks_json) return [];
    try {
      const parsed = JSON.parse(String(existing.tasks_json));
      return Array.isArray(parsed) ? parsed : [];
    } catch {
      return [];
    }
  })();
  const now = new Date().toISOString();
  const id = existing?.id || randomUUID();

  database.prepare(`INSERT INTO bizzibuddi_production
    (id, user_id, job_id, job_title, stage, due_date, notes, tasks_json, created_at, updated_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT(user_id, job_id) DO UPDATE SET
      job_title = excluded.job_title, stage = excluded.stage, due_date = excluded.due_date,
      notes = excluded.notes, tasks_json = excluded.tasks_json, updated_at = excluded.updated_at`).run(
    id, userId, job.id, job.title, values.stage, values.dueDate, values.notes,
    JSON.stringify(values.tasks), existing?.created_at || now, now
  );

  if (!existing) {
    createAutomationEvent(userId, {
      type: "job-production-started",
      title: "Production tracking started",
      detail: job.title + " entered production tracking.",
      sourceKey: "job-production-started:" + job.id + ":" + now,
      jobId: job.id,
    });
  } else if (existing.stage !== values.stage) {
    createAutomationEvent(userId, {
      type: "job-production-stage-changed",
      title: "Production stage changed",
      detail: job.title + ": " + existing.stage + " â†’ " + values.stage + ".",
      sourceKey: "job-production-stage:" + job.id + ":" + existing.stage + ":" + values.stage + ":" + now,
      jobId: job.id,
    });
  }

  const previousTasksById = new Map(existingTasks.map((task) => [String(task.id), task]));
  values.tasks.forEach((task) => {
    const previous = previousTasksById.get(String(task.id));
    if (!previous || previous.complete === task.complete) return;
    const type = task.complete ? "job-production-task-completed" : "job-production-task-reopened";
    const title = task.complete ? "Production task completed" : "Production task reopened";
    createAutomationEvent(userId, {
      type,
      title,
      detail: job.title + ": " + task.title + ".",
      sourceKey: type + ":" + job.id + ":" + task.id + ":" + now,
      jobId: job.id,
    });
  });

  return toProductionRecord(database.prepare(`SELECT id, job_id, job_title, stage, due_date, notes, tasks_json, created_at, updated_at
    FROM bizzibuddi_production WHERE id = ? AND user_id = ?`).get(id, userId));
}

function updateProductionRecord(userId, recordId, payload) {
  const values = validateProductionPayload(payload);
  const database = getDatabase();
  const job = database.prepare(`SELECT id, title FROM bizzibuddi_jobs WHERE id = ? AND user_id = ?`).get(values.jobId, userId);
  if (!job) throw new Error("The selected job could not be found.");

  const existing = database.prepare(`SELECT stage FROM bizzibuddi_production WHERE id = ? AND user_id = ?`).get(recordId, userId);
  if (!existing) return null;
  const now = new Date().toISOString();

  const result = database.prepare(`UPDATE bizzibuddi_production
    SET job_id = ?, job_title = ?, stage = ?, due_date = ?, notes = ?, tasks_json = ?, updated_at = ?
    WHERE id = ? AND user_id = ?`).run(
    job.id, job.title, values.stage, values.dueDate, values.notes, JSON.stringify(values.tasks),
    now, recordId, userId
  );
  if (!result.changes) return null;

  if (existing.stage !== values.stage) {
    createAutomationEvent(userId, {
      type: "job-production-stage-changed",
      title: "Production stage changed",
      detail: job.title + ": " + existing.stage + " â†’ " + values.stage + ".",
      sourceKey: "job-production-stage:" + job.id + ":" + existing.stage + ":" + values.stage + ":" + now,
      jobId: job.id,
    });
  }
  return toProductionRecord(database.prepare(`SELECT id, job_id, job_title, stage, due_date, notes, tasks_json, created_at, updated_at
    FROM bizzibuddi_production WHERE id = ? AND user_id = ?`).get(recordId, userId));
}

function deleteProductionRecord(userId, recordId) {
  const result = getDatabase().prepare(`DELETE FROM bizzibuddi_production WHERE id = ? AND user_id = ?`).run(recordId, userId);
  return Boolean(result.changes);
}

function toProductionTimeEntry(row) {
  if (!row) return null;
  const durationSeconds = Number(row.duration_seconds || 0);
  const hourlyRateCents = row.hourly_rate_cents == null
    ? null
    : Number(row.hourly_rate_cents);
  const labourValueCents = hourlyRateCents === null
    ? null
    : Math.round((durationSeconds * hourlyRateCents) / 3600);

  return {
    id: row.id,
    jobId: row.job_id,
    jobTitle: row.job_title || "",
    startedAt: row.started_at,
    stoppedAt: row.stopped_at || null,
    durationSeconds,
    notes: row.notes || "",
    hourlyRate: hourlyRateCents === null ? null : fromCents(hourlyRateCents),
    currencyCode: row.currency_code || "AUD",
    labourValue: labourValueCents === null ? null : fromCents(labourValueCents),
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

function getProductionTimeEntries(userId) {
  return getDatabase()
    .prepare(
      `SELECT id, job_id, job_title, started_at, stopped_at, duration_seconds,
              notes, hourly_rate_cents, currency_code, created_at, updated_at
       FROM bizzibuddi_production_time_entries
       WHERE user_id = ?
       ORDER BY started_at DESC`
    )
    .all(userId)
    .map(toProductionTimeEntry);
}

function getEffectiveHourlyRateCents(userId, jobId) {
  const database = getDatabase();
  const job = database
    .prepare("SELECT hourly_rate_cents FROM bizzibuddi_jobs WHERE id = ? AND user_id = ?")
    .get(jobId, userId);
  if (!job) throw new Error("The selected production job could not be found.");
  if (job.hourly_rate_cents !== null && job.hourly_rate_cents !== undefined) {
    return Number(job.hourly_rate_cents);
  }
  const workspace = database
    .prepare("SELECT default_hourly_rate_cents FROM workspaces WHERE owner_user_id = ? ORDER BY created_at LIMIT 1")
    .get(userId);
  return workspace?.default_hourly_rate_cents == null
    ? null
    : Number(workspace.default_hourly_rate_cents);
}

function startProductionTimeEntry(userId, payload) {
  const jobId = String(payload?.jobId || "").trim();
  if (!jobId) throw new Error("A production job is required to start the timer.");

  const database = getDatabase();
  const job = database
    .prepare("SELECT id, title FROM bizzibuddi_jobs WHERE id = ? AND user_id = ?")
    .get(jobId, userId);

  if (!job) throw new Error("The selected production job could not be found.");

  const active = database
    .prepare(
      `SELECT id, job_id, job_title, started_at, stopped_at, duration_seconds,
              notes, hourly_rate_cents, currency_code, created_at, updated_at
       FROM bizzibuddi_production_time_entries
       WHERE user_id = ? AND stopped_at IS NULL
       LIMIT 1`
    )
    .get(userId);

  if (active) {
    throw new Error("Stop the current production timer before starting another one.");
  }

  const now = new Date().toISOString();
  const hourlyRateCents = getEffectiveHourlyRateCents(userId, jobId);
  const entry = {
    id: randomUUID(),
    user_id: userId,
    job_id: job.id,
    job_title: job.title || "Untitled job",
    started_at: now,
    stopped_at: null,
    duration_seconds: 0,
    notes: String(payload?.notes || "").trim().slice(0, 500),
    hourly_rate_cents: hourlyRateCents,
    currency_code: "AUD",
    created_at: now,
    updated_at: now,
  };

  database
    .prepare(
      `INSERT INTO bizzibuddi_production_time_entries (
        id, user_id, job_id, job_title, started_at, stopped_at,
        duration_seconds, notes, hourly_rate_cents, currency_code, created_at, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    )
    .run(
      entry.id, entry.user_id, entry.job_id, entry.job_title,
      entry.started_at, entry.stopped_at, entry.duration_seconds,
      entry.notes, entry.hourly_rate_cents, entry.currency_code,
      entry.created_at, entry.updated_at
    );

  createAutomationEvent(userId, {
    type: "job-production-time-started",
    title: "Production timer started",
    detail: job.title + ".",
    sourceKey: "job-production-time-started:" + entry.id,
    jobId: job.id,
  });

  return toProductionTimeEntry(entry);
}

function stopProductionTimeEntry(userId, entryId) {
  const database = getDatabase();
  const existing = database
    .prepare(
      `SELECT id, job_id, job_title, started_at, stopped_at, duration_seconds,
              notes, hourly_rate_cents, currency_code, created_at, updated_at
       FROM bizzibuddi_production_time_entries
       WHERE id = ? AND user_id = ?`
    )
    .get(entryId, userId);

  if (!existing) return null;
  if (existing.stopped_at) return toProductionTimeEntry(existing);

  const stoppedAt = new Date();
  const durationSeconds = Math.max(
    0,
    Math.round((stoppedAt.getTime() - new Date(existing.started_at).getTime()) / 1000)
  );
  const updatedAt = stoppedAt.toISOString();

  database
    .prepare(
      `UPDATE bizzibuddi_production_time_entries
       SET stopped_at = ?, duration_seconds = ?, updated_at = ?
       WHERE id = ? AND user_id = ?`
    )
    .run(updatedAt, durationSeconds, updatedAt, entryId, userId);

  createAutomationEvent(userId, {
    type: "job-production-time-stopped",
    title: "Production timer stopped",
    detail: existing.job_title + ": " + formatProductionDuration(durationSeconds) + ".",
    sourceKey: "job-production-time-stopped:" + existing.id + ":" + updatedAt,
    jobId: existing.job_id,
  });

  return toProductionTimeEntry(
    database
      .prepare(
        `SELECT id, job_id, job_title, started_at, stopped_at, duration_seconds,
                notes, hourly_rate_cents, currency_code, created_at, updated_at
         FROM bizzibuddi_production_time_entries
         WHERE id = ? AND user_id = ?`
      )
      .get(entryId, userId)
  );
}

function createManualProductionTimeEntry(userId, payload) {
  const jobId = String(payload?.jobId || "").trim();
  const date = String(payload?.date || "").trim();
  const hours = Number(payload?.durationHours);
  const notes = String(payload?.notes || "").trim().slice(0, 500);
  if (!jobId) throw new Error("Select a job for this time entry.");
  if (!isValidDateString(date)) throw new Error("Enter a valid date for this time entry.");
  if (!Number.isFinite(hours) || hours <= 0 || hours > 1000) {
    throw new Error("Time must be greater than zero and no more than 1,000 hours.");
  }

  const database = getDatabase();
  const job = database
    .prepare("SELECT id, title FROM bizzibuddi_jobs WHERE id = ? AND user_id = ?")
    .get(jobId, userId);
  if (!job) throw new Error("The selected job could not be found.");

  const activeTimer = database.prepare(
    "SELECT id FROM bizzibuddi_production_time_entries WHERE user_id = ? AND stopped_at IS NULL LIMIT 1"
  ).get(userId);
  if (activeTimer) {
    throw new Error("Stop the active production timer before adding a manual time entry.");
  }

  const durationSeconds = Math.round(hours * 3600);
  const startedAt = new Date(`${date}T12:00:00.000Z`);
  const stoppedAt = new Date(startedAt.getTime() + durationSeconds * 1000);
  const now = new Date().toISOString();
  const entry = {
    id: randomUUID(),
    user_id: userId,
    job_id: job.id,
    job_title: job.title || "Untitled job",
    started_at: startedAt.toISOString(),
    stopped_at: stoppedAt.toISOString(),
    duration_seconds: durationSeconds,
    notes,
    hourly_rate_cents: getEffectiveHourlyRateCents(userId, jobId),
    currency_code: "AUD",
    created_at: now,
    updated_at: now,
  };

  database.prepare(
    `INSERT INTO bizzibuddi_production_time_entries (
      id, user_id, job_id, job_title, started_at, stopped_at, duration_seconds,
      notes, hourly_rate_cents, currency_code, created_at, updated_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
  ).run(
    entry.id, entry.user_id, entry.job_id, entry.job_title, entry.started_at,
    entry.stopped_at, entry.duration_seconds, entry.notes, entry.hourly_rate_cents,
    entry.currency_code, entry.created_at, entry.updated_at
  );

  return toProductionTimeEntry(entry);
}

function updateProductionTimeEntry(userId, entryId, payload) {
  const database = getDatabase();
  const existing = database.prepare(
    `SELECT id, job_id, job_title, started_at, stopped_at, duration_seconds,
            notes, hourly_rate_cents, currency_code, created_at, updated_at
     FROM bizzibuddi_production_time_entries
     WHERE id = ? AND user_id = ?`
  ).get(entryId, userId);
  if (!existing || !existing.stopped_at) return null;

  const date = String(payload?.date || existing.started_at.slice(0, 10)).trim();
  const hours = Number(payload?.durationHours);
  const notes = String(payload?.notes ?? existing.notes ?? "").trim().slice(0, 500);
  if (!isValidDateString(date)) throw new Error("Enter a valid date for this time entry.");
  if (!Number.isFinite(hours) || hours <= 0 || hours > 1000) {
    throw new Error("Time must be greater than zero and no more than 1,000 hours.");
  }

  const durationSeconds = Math.round(hours * 3600);
  const startedAt = new Date(`${date}T12:00:00.000Z`);
  const stoppedAt = new Date(startedAt.getTime() + durationSeconds * 1000);
  const updatedAt = new Date().toISOString();
  database.prepare(
    `UPDATE bizzibuddi_production_time_entries
     SET started_at = ?, stopped_at = ?, duration_seconds = ?, notes = ?, updated_at = ?
     WHERE id = ? AND user_id = ? AND stopped_at IS NOT NULL`
  ).run(
    startedAt.toISOString(), stoppedAt.toISOString(), durationSeconds,
    notes, updatedAt, entryId, userId
  );

  return toProductionTimeEntry(database.prepare(
    `SELECT id, job_id, job_title, started_at, stopped_at, duration_seconds,
            notes, hourly_rate_cents, currency_code, created_at, updated_at
     FROM bizzibuddi_production_time_entries
     WHERE id = ? AND user_id = ?`
  ).get(entryId, userId));
}

function deleteProductionTimeEntry(userId, entryId) {
  const result = getDatabase().prepare(
    `DELETE FROM bizzibuddi_production_time_entries
     WHERE id = ? AND user_id = ? AND stopped_at IS NOT NULL`
  ).run(entryId, userId);
  return Boolean(result.changes);
}

function formatProductionDuration(totalSeconds) {
  const seconds = Math.max(0, Number(totalSeconds || 0));
  const hours = Math.floor(seconds / 3600);
  const minutes = Math.floor((seconds % 3600) / 60);
  if (hours) return hours + "h " + minutes + "m";
  return minutes + "m";
}

function validateProductionTemplatePayload(payload) {
  const name = String(payload?.name || "").trim();
  const description = String(payload?.description || "").trim();
  const tasks = Array.isArray(payload?.tasks) ? payload.tasks : [];

  if (!name || name.length > 120) {
    throw new Error("Template name is required and must be 120 characters or fewer.");
  }

  if (description.length > 500) {
    throw new Error("Template description must be 500 characters or fewer.");
  }

  if (tasks.length > 100) {
    throw new Error("A production template cannot contain more than 100 tasks.");
  }

  const normalizedTasks = tasks.map((task, index) => {
    const title = String(task?.title || "").trim();
    if (!title || title.length > 200) {
      throw new Error("Template task " + (index + 1) + " must contain a title of 200 characters or fewer.");
    }
    return {
      id: String(task?.id || randomUUID()),
      title,
    };
  });

  return { name, description, tasks: normalizedTasks };
}

function toProductionTaskTemplate(row) {
  if (!row) return null;

  let tasks = [];
  try {
    const parsed = JSON.parse(String(row.tasks_json || "[]"));
    tasks = Array.isArray(parsed)
      ? parsed.map((task) => ({
          id: String(task?.id || randomUUID()),
          title: String(task?.title || "").trim(),
        })).filter((task) => task.title)
      : [];
  } catch {
    tasks = [];
  }

  return {
    id: row.id,
    name: row.name,
    description: row.description || "",
    tasks,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

function getProductionTaskTemplates(userId) {
  return getDatabase()
    .prepare(
      `SELECT id, name, description, tasks_json, created_at, updated_at
       FROM bizzibuddi_production_task_templates
       WHERE user_id = ?
       ORDER BY name COLLATE NOCASE ASC`
    )
    .all(userId)
    .map(toProductionTaskTemplate);
}

function createProductionTaskTemplate(userId, payload) {
  const values = validateProductionTemplatePayload(payload);
  const now = new Date().toISOString();
  const template = {
    id: randomUUID(),
    user_id: userId,
    name: values.name,
    description: values.description,
    tasks_json: JSON.stringify(values.tasks),
    created_at: now,
    updated_at: now,
  };

  getDatabase()
    .prepare(
      `INSERT INTO bizzibuddi_production_task_templates (
        id, user_id, name, description, tasks_json, created_at, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?)`
    )
    .run(
      template.id,
      template.user_id,
      template.name,
      template.description,
      template.tasks_json,
      template.created_at,
      template.updated_at
    );

  return toProductionTaskTemplate(template);
}

function updateProductionTaskTemplate(userId, templateId, payload) {
  const values = validateProductionTemplatePayload(payload);
  const now = new Date().toISOString();

  const result = getDatabase()
    .prepare(
      `UPDATE bizzibuddi_production_task_templates
       SET name = ?, description = ?, tasks_json = ?, updated_at = ?
       WHERE id = ? AND user_id = ?`
    )
    .run(
      values.name,
      values.description,
      JSON.stringify(values.tasks),
      now,
      templateId,
      userId
    );

  if (!result.changes) return null;

  return toProductionTaskTemplate(
    getDatabase()
      .prepare(
        `SELECT id, name, description, tasks_json, created_at, updated_at
         FROM bizzibuddi_production_task_templates
         WHERE id = ? AND user_id = ?`
      )
      .get(templateId, userId)
  );
}

function deleteProductionTaskTemplate(userId, templateId) {
  const result = getDatabase()
    .prepare(
      `DELETE FROM bizzibuddi_production_task_templates
       WHERE id = ? AND user_id = ?`
    )
    .run(templateId, userId);

  return Boolean(result.changes);
}

const BIZZIBUDDI_AUTOMATION_TYPES = [
  "appointment-created",
  "invoice-overdue",
  "check-complete",
  "finance-payment-recorded",
  "finance-refund-recorded",
  "finance-payment-updated",
  "finance-payment-removed",
  "finance-job-payment-recorded",
  "finance-job-refund-recorded",
  "finance-job-payment-updated",
  "finance-job-payment-removed",
  "finance-expense-recorded",
  "finance-expense-updated",
  "finance-expense-removed",
  "job-created",
  "job-status-changed",
  "job-updated",
  "job-production-started",
  "job-production-stage-changed",
  "job-production-task-completed",
  "job-production-task-reopened",
  "job-production-template-applied",
  "job-production-time-started",
  "job-production-time-stopped",
];

function validateAutomationEventPayload(payload) {
  const type = String(payload?.type || "").trim();
  const title = String(payload?.title || "").trim();
  const detail = String(payload?.detail || "").trim();
  const sourceKey = String(payload?.sourceKey || "").trim();
  const jobId = payload?.jobId ? String(payload.jobId).trim() : null;

  if (!BIZZIBUDDI_AUTOMATION_TYPES.includes(type)) {
    throw new Error("Please provide a valid automation event type.");
  }

  if (!title || title.length > 160) {
    throw new Error("Automation event title is required and must be 160 characters or fewer.");
  }

  if (detail.length > 1000) {
    throw new Error("Automation event detail must be 1000 characters or fewer.");
  }

  if (sourceKey.length > 240) {
    throw new Error("Automation event source key must be 240 characters or fewer.");
  }

  return { type, title, detail, sourceKey, jobId };
}

function toAutomationEvent(row) {
  if (!row) return null;

  return {
    id: row.id,
    type: row.type,
    title: row.title,
    detail: row.detail,
    sourceKey: row.source_key || "",
    jobId: row.job_id || null,
    createdAt: row.created_at,
  };
}

function getAutomationEvents(userId) {
  return getDatabase()
    .prepare(
      `SELECT id, type, title, detail, source_key, created_at
       FROM bizzibuddi_automation_events
       WHERE user_id = ?
       ORDER BY created_at DESC
       LIMIT 100`
    )
    .all(userId);
}

function createAutomationEvent(userId, payload) {
  const values = validateAutomationEventPayload(payload);
  const now = new Date().toISOString();
  const event = {
    id: randomUUID(),
    type: values.type,
    title: values.title,
    detail: values.detail,
    source_key: values.sourceKey,
    job_id: values.jobId,
    created_at: now,
  };

  const database = getDatabase();

  if (values.sourceKey) {
    const existing = database
      .prepare(
        `SELECT id, type, title, detail, source_key, created_at
         FROM bizzibuddi_automation_events
         WHERE user_id = ? AND source_key = ?`
      )
      .get(userId, values.sourceKey);

    if (existing) return toAutomationEvent(existing);
  }

  database
    .prepare(
      `INSERT INTO bizzibuddi_automation_events (
        id, user_id, type, title, detail, source_key, job_id, created_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
    )
    .run(
      event.id,
      userId,
      event.type,
      event.title,
      event.detail,
      event.source_key,
      event.job_id,
      event.created_at
    );

  return toAutomationEvent({
    ...event,
  });
}

function getJobTimeline(userId, jobId) {
  const job = getDatabase()
    .prepare("SELECT id FROM bizzibuddi_jobs WHERE id = ? AND user_id = ?")
    .get(jobId, userId);

  if (!job) return null;

  return getDatabase()
    .prepare(
      `SELECT id, type, title, detail, source_key, job_id, created_at
       FROM bizzibuddi_automation_events
       WHERE user_id = ? AND job_id = ?
       ORDER BY created_at DESC
       LIMIT 100`
    )
    .all(userId, jobId)
    .map(toAutomationEvent);
}

function runAutomationChecks(userId) {
  const database = getDatabase();
  const overdueInvoices = database
    .prepare(
      `SELECT
         invoices.id,
         invoices.number,
         invoices.due_date,
         people.name AS person_name,
         invoices.amount,
         COALESCE(
           (SELECT SUM(CASE WHEN payments.payment_type = 'Refund' THEN -payments.amount ELSE payments.amount END)
            FROM bizzibuddi_payments AS payments
            WHERE payments.invoice_id = invoices.id
              AND payments.user_id = invoices.user_id),
           0
         ) AS amount_paid
       FROM bizzibuddi_invoices AS invoices
       LEFT JOIN bizzibuddi_people AS people
         ON people.id = invoices.person_id
        AND people.user_id = invoices.user_id
       WHERE invoices.user_id = ?
         AND invoices.due_date < ?
         AND invoices.status <> 'Paid'`
    )
    .all(userId, todayDate());

  const created = [];

  if (overdueInvoices.length === 0) {
    created.push(
      createAutomationEvent(userId, {
        type: "check-complete",
        title: "Automation check complete",
        detail: "No overdue invoices were found.",
        sourceKey: `check-complete:${todayDate()}`,
      })
    );
  }

  for (const invoice of overdueInvoices) {
    const balance = Math.max(
      0,
      Number(invoice.amount || 0) - Number(invoice.amount_paid || 0)
    );

    if (balance <= 0) continue;

    const event = createAutomationEvent(userId, {
      type: "invoice-overdue",
      title: "Overdue invoice flagged",
      detail: `${invoice.number} for ${invoice.person_name || "a client"} is overdue.`,
      sourceKey: `invoice-overdue:${invoice.id}:${invoice.due_date}`,
    });

    created.push(event);
  }

  return {
    checkedAt: new Date().toISOString(),
    overdueCount: overdueInvoices.length,
    created,
    events: getAutomationEvents(userId).map(toAutomationEvent),
  };
}

function deleteAutomationEvents(userId) {
  const result = getDatabase()
    .prepare(
      `DELETE FROM bizzibuddi_automation_events
       WHERE user_id = ?`
    )
    .run(userId);

  return Number(result.changes || 0);
}

function buildBizziBuddiBusinessInsights(monthlyStatistics, finance, jobs, calendar, production) {
  const recent = monthlyStatistics.slice(-3);
  const previous = monthlyStatistics.slice(-6, -3);

  const sum = (rows, field) => rows.reduce((total, row) => total + (Number(row[field]) || 0), 0);
  const percentageChange = (current, previousValue) => {
    if (previousValue === 0) return current > 0 ? null : 0;
    return Math.round(((current - previousValue) / previousValue) * 100);
  };
  const trend = (change) => {
    if (change === null) return "new";
    if (Math.abs(change) < 5) return "stable";
    return change > 0 ? "up" : "down";
  };
  const trendLabel = (change) => {
    if (change === null) return "New activity";
    if (change === 0) return "No change";
    return `${change > 0 ? "+" : ""}${change}%`;
  };

  const recentInvoiced = sum(recent, "invoiced");
  const previousInvoiced = sum(previous, "invoiced");
  const recentPaid = sum(recent, "paid");
  const previousPaid = sum(previous, "paid");
  const recentPeople = sum(recent, "newPeople");
  const previousPeople = sum(previous, "newPeople");
  const recentJobs = sum(recent, "jobsCreated");
  const previousJobs = sum(previous, "jobsCreated");

  const invoicedChange = percentageChange(recentInvoiced, previousInvoiced);
  const paidChange = percentageChange(recentPaid, previousPaid);
  const peopleChange = percentageChange(recentPeople, previousPeople);
  const jobsChange = percentageChange(recentJobs, previousJobs);

  return [
    {
      key: "invoiced-trend",
      label: "Invoicing trend",
      value: formatBusinessInsightCurrency(recentInvoiced),
      trend: trend(invoicedChange),
      change: trendLabel(invoicedChange),
      detail: "Total invoices issued across the most recent three months.",
    },
    {
      key: "paid-trend",
      label: "Net payments received",
      value: formatBusinessInsightCurrency(recentPaid),
      trend: trend(paidChange),
      change: trendLabel(paidChange),
      detail: "Invoice payments and job-level receipts, less refunds, across the most recent three months.",
    },
    {
      key: "client-activity",
      label: "New client activity",
      value: String(recentPeople),
      trend: trend(peopleChange),
      change: trendLabel(peopleChange),
      detail: "New people added across the most recent three months.",
    },
    {
      key: "job-activity",
      label: "Job activity",
      value: String(recentJobs),
      trend: trend(jobsChange),
      change: trendLabel(jobsChange),
      detail: "Jobs created across the most recent three months.",
    },
    {
      key: "current-workload",
      label: "Current workload",
      value: String(jobs.open),
      trend: "current",
      change: `${calendar.upcoming} upcoming appointments`,
      detail: `${production.active} production record${production.active === 1 ? "" : "s"} currently active.`,
    },
    {
      key: "outstanding-exposure",
      label: "Outstanding balance",
      value: formatBusinessInsightCurrency(finance.outstanding),
      trend: finance.overdueInvoices > 0 ? "attention" : "current",
      change: `${finance.overdueInvoices} overdue invoice${finance.overdueInvoices === 1 ? "" : "s"}`,
      detail: "Current unpaid invoice balance from the account finance records.",
    },
  ];
}

function formatBusinessInsightCurrency(value) {
  return new Intl.NumberFormat("en-AU", {
    style: "currency",
    currency: "AUD",
    maximumFractionDigits: 0,
  }).format(Number(value) || 0);
}

function getMonthlyBizziBuddiStatistics(userId, now = new Date(), period = {}) {
  const people = getPeople(userId).map(toPerson);
  const jobs = getJobs(userId).map(toJob);
  const appointments = getCalendar(userId).map(toCalendarEntry);
  const invoices = getInvoices(userId).map(toInvoice);
  const productionRecords = getProductionRecords(userId);

  const months = [];
  const startText = /^\d{4}-\d{2}-\d{2}$/.test(period.start || "") ? period.start : "";
  const endText = /^\d{4}-\d{2}-\d{2}$/.test(period.end || "") ? period.end : "";
  const cursor = startText
    ? new Date(Number(startText.slice(0, 4)), Number(startText.slice(5, 7)) - 1, 1)
    : new Date(now.getFullYear(), now.getMonth() - 11, 1);
  const lastMonth = endText
    ? new Date(Number(endText.slice(0, 4)), Number(endText.slice(5, 7)) - 1, 1)
    : new Date(now.getFullYear(), now.getMonth(), 1);
  const monthCount = Math.min(360, Math.max(1, (lastMonth.getFullYear() - cursor.getFullYear()) * 12 + lastMonth.getMonth() - cursor.getMonth() + 1));
  for (let index = 0; index < monthCount; index += 1) {
    const year = cursor.getFullYear();
    const month = cursor.getMonth();
    const key = `${year}-${String(month + 1).padStart(2, "0")}`;
    months.push({
      key,
      label: cursor.toLocaleDateString("en-AU", { month: "short", year: "numeric" }),
      newPeople: 0,
      jobsCreated: 0,
      appointments: 0,
      invoiced: 0,
      invoicePaid: 0,
      jobPaymentsReceived: 0,
      jobRefunds: 0,
      netJobPayments: 0,
      paid: 0,
      productionCompleted: 0,
    });
    cursor.setMonth(cursor.getMonth() + 1);
  }

  const byMonth = new Map(months.map((month) => [month.key, month]));
  const withinSelectedDates = (value) => {
    const date = String(value || "").slice(0, 10);
    return Boolean(date && (!startText || date >= startText) && (!endText || date <= endText));
  };
  const monthKey = (value) => {
    const text = String(value || "");
    return /^\d{4}-\d{2}-\d{2}/.test(text) ? text.slice(0, 7) : "";
  };

  for (const person of people) {
    const month = withinSelectedDates(person.createdAt) ? byMonth.get(monthKey(person.createdAt)) : null;
    if (month) month.newPeople += 1;
  }

  for (const job of jobs) {
    const month = withinSelectedDates(job.createdAt) ? byMonth.get(monthKey(job.createdAt)) : null;
    if (month) month.jobsCreated += 1;
  }

  for (const appointment of appointments) {
    const month = withinSelectedDates(appointment.date) ? byMonth.get(monthKey(appointment.date)) : null;
    if (month) month.appointments += 1;
  }

  for (const invoice of invoices) {
    const activityDate = invoice.issueDate || invoice.createdAt;
    const month = withinSelectedDates(activityDate) ? byMonth.get(monthKey(activityDate)) : null;
    if (month) month.invoiced += Number(invoice.amount) || 0;
  }

  const payments = getDatabase()
    .prepare(
      `SELECT amount, payment_type, date
       FROM bizzibuddi_payments
       WHERE user_id = ?
       ORDER BY date ASC, created_at ASC`
    )
    .all(userId);

  for (const payment of payments) {
    const month = withinSelectedDates(payment.date) ? byMonth.get(monthKey(payment.date)) : null;
    if (!month) continue;
    const signedAmount = (payment.payment_type === "Refund" ? -1 : 1) * (Number(payment.amount) || 0);
    month.invoicePaid += signedAmount;
    month.paid += signedAmount;
  }

  const jobPayments = getDatabase()
    .prepare(
      `SELECT amount, payment_type, date
       FROM bizzibuddi_job_payments
       WHERE user_id = ?
       ORDER BY date ASC, created_at ASC`
    )
    .all(userId);

  for (const payment of jobPayments) {
    const month = withinSelectedDates(payment.date) ? byMonth.get(monthKey(payment.date)) : null;
    if (!month) continue;
    const amount = Number(payment.amount) || 0;
    if (payment.payment_type === "Refund") {
      month.jobRefunds += amount;
      month.netJobPayments -= amount;
      month.paid -= amount;
    } else {
      month.jobPaymentsReceived += amount;
      month.netJobPayments += amount;
      month.paid += amount;
    }
  }

  for (const record of productionRecords) {
    if (record.stage !== "Complete") continue;
    const activityDate = record.updatedAt || record.createdAt;
    const month = withinSelectedDates(activityDate) ? byMonth.get(monthKey(activityDate)) : null;
    if (month) month.productionCompleted += 1;
  }

  return months.map((month) => ({
    ...month,
    invoiced: Math.round(month.invoiced * 100) / 100,
    invoicePaid: Math.round(month.invoicePaid * 100) / 100,
    jobPaymentsReceived: Math.round(month.jobPaymentsReceived * 100) / 100,
    jobRefunds: Math.round(month.jobRefunds * 100) / 100,
    netJobPayments: Math.round(month.netJobPayments * 100) / 100,
    paid: Math.round(month.paid * 100) / 100,
  }));
}

function getBizziBuddiReports(userId, period = {}) {
  const people = getPeople(userId).map(toPerson);
  const jobs = getJobs(userId).map(toJob);
  const appointments = getCalendar(userId).map(toCalendarEntry);
  const invoices = getInvoices(userId).map(toInvoice);
  const productionRecords = getProductionRecords(userId);
  const totalInvoiced = invoices.reduce((sum, invoice) => sum + (Number(invoice.amount) || 0), 0);
  const totalPaid = invoices.reduce((sum, invoice) => sum + (Number(invoice.amountPaid) || 0), 0);
  const jobPaymentRows = getDatabase()
    .prepare(
      `SELECT amount, payment_type, date
       FROM bizzibuddi_job_payments
       WHERE user_id = ?`
    )
    .all(userId);
  const jobPaymentsReceived = jobPaymentRows.reduce(
    (sum, payment) => sum + (payment.payment_type === "Refund" ? 0 : Number(payment.amount) || 0),
    0
  );
  const jobRefunds = jobPaymentRows.reduce(
    (sum, payment) => sum + (payment.payment_type === "Refund" ? Number(payment.amount) || 0 : 0),
    0
  );
  const netJobPayments = Math.round((jobPaymentsReceived - jobRefunds) * 100) / 100;
  const totalReceived = Math.round((totalPaid + netJobPayments) * 100) / 100;
  const completedJobs = jobs.filter((job) => job.status === "Complete").length;
  const openJobs = jobs.filter((job) => job.status !== "Complete").length;
  const today = todayDate();
  const now = new Date();
  const currentTime = now.toTimeString().slice(0, 5);
  const upcomingAppointments = appointments.filter((appointment) => {
    if (!appointment.date) return false;
    if (appointment.date > today) return true;
    if (appointment.date < today) return false;
    return String(appointment.time || "23:59") >= currentTime;
  }).length;
  const overdueInvoiceRecords = invoices.filter((invoice) => invoice.status !== "Paid" && invoice.dueDate && invoice.dueDate < today);
  const outstandingInvoiceRecords = invoices.filter((invoice) => invoice.status !== "Paid");
  const paidInvoices = invoices.filter((invoice) => invoice.status === "Paid");
  const overdueAmount = overdueInvoiceRecords.reduce((sum, invoice) => sum + Math.max(0, Number(invoice.balance ?? (invoice.amount - (invoice.amountPaid || 0))) || 0), 0);
  const outstandingInvoiceCount = outstandingInvoiceRecords.length;
  const paidInvoiceCount = paidInvoices.length;
  const averageInvoice = invoices.length ? totalInvoiced / invoices.length : 0;
  const jobStatusGroups = [
    ["New", jobs.filter((job) => job.status === "New").length],
    ["In progress", jobs.filter((job) => job.status === "In progress").length],
    ["Waiting", jobs.filter((job) => job.status === "Waiting").length],
    ["Complete", completedJobs],
  ];
  const productionComplete = productionRecords.filter((record) => record.stage === "Complete").length;
  const productionActive = productionRecords.filter((record) => record.stage && record.stage !== "Complete").length;
  const productionStageGroups = BIZZIBUDDI_PRODUCTION_STAGES.map((stage) => [
    stage,
    productionRecords.filter((record) => record.stage === stage).length,
  ]);
  const jobCompletionRate = jobs.length ? Math.round((completedJobs / jobs.length) * 100) : 0;
  const paymentCollectionRate = totalInvoiced > 0 ? Math.round((Math.min(totalPaid, totalInvoiced) / totalInvoiced) * 100) : 0;
  const productionCompletionRate = productionRecords.length ? Math.round((productionComplete / productionRecords.length) * 100) : 0;

  const jobsReport = {
    total: jobs.length,
    open: openJobs,
    completed: completedJobs,
    statusGroups: jobStatusGroups,
  };

  const calendarReport = {
    total: appointments.length,
    upcoming: upcomingAppointments,
    bookedConfirmed: appointments.filter((item) => !isCancelledAppointmentStatus(item.status)).length,
    cancelled: appointments.filter((item) => item.status === "Cancelled").length,
  };

  const financeReport = {
    totalInvoiced: Math.round(totalInvoiced * 100) / 100,
    totalPaid: Math.round(totalPaid * 100) / 100,
    jobPaymentsReceived: Math.round(jobPaymentsReceived * 100) / 100,
    jobRefunds: Math.round(jobRefunds * 100) / 100,
    netJobPayments,
    totalReceived,
    outstanding: Math.max(0, Math.round((totalInvoiced - totalPaid) * 100) / 100),
    overdueInvoices: overdueInvoiceRecords.length,
    overdueAmount: Math.round(overdueAmount * 100) / 100,
    outstandingInvoiceCount,
    paidInvoiceCount,
    averageInvoice: Math.round(averageInvoice * 100) / 100,
    collectionRate: totalInvoiced > 0 ? Math.round((Math.min(totalPaid, totalInvoiced) / totalInvoiced) * 100) : 0,
  };

  const productionReport = {
    total: productionRecords.length,
    active: productionActive,
    complete: productionComplete,
    stageGroups: productionStageGroups,
  };

  const periodStart = /^\d{4}-\d{2}-\d{2}$/.test(period.start || "") ? period.start : "";
  const periodEnd = /^\d{4}-\d{2}-\d{2}$/.test(period.end || "") ? period.end : "";
  const withinPeriod = (value) => {
    const date = String(value || "").slice(0, 10);
    return Boolean(date && (!periodStart || date >= periodStart) && (!periodEnd || date <= periodEnd));
  };
  const periodPeople = people.filter((person) => withinPeriod(person.createdAt)).length;
  const periodJobs = jobs.filter((job) => withinPeriod(job.createdAt)).length;
  const periodAppointments = appointments.filter((appointment) => withinPeriod(appointment.date)).length;
  const periodInvoices = invoices.filter((invoice) => withinPeriod(invoice.issueDate || invoice.createdAt));
  const periodPayments = getDatabase().prepare(
    "SELECT amount, payment_type, date FROM bizzibuddi_payments WHERE user_id = ?"
  ).all(userId).filter((payment) => withinPeriod(payment.date));
  const periodJobPayments = getDatabase().prepare(
    "SELECT amount, payment_type, date FROM bizzibuddi_job_payments WHERE user_id = ?"
  ).all(userId).filter((payment) => withinPeriod(payment.date));
  const periodJobPaymentsReceived = periodJobPayments.reduce(
    (sum, payment) => sum + (payment.payment_type === "Refund" ? 0 : Number(payment.amount) || 0),
    0
  );
  const periodJobRefunds = periodJobPayments.reduce(
    (sum, payment) => sum + (payment.payment_type === "Refund" ? Number(payment.amount) || 0 : 0),
    0
  );
  const periodNetJobPayments = Math.round((periodJobPaymentsReceived - periodJobRefunds) * 100) / 100;
  const periodTotalPaid = Math.round(periodPayments.reduce(
    (sum, payment) => sum + (payment.payment_type === "Refund" ? -1 : 1) * (Number(payment.amount) || 0),
    0
  ) * 100) / 100;
  const periodProductionCompleted = productionRecords.filter((record) =>
    record.stage === "Complete" && withinPeriod(record.updatedAt || record.createdAt)
  ).length;
  const periodSummary = {
    startDate: periodStart,
    endDate: periodEnd,
    peopleCreated: periodPeople,
    jobsCreated: periodJobs,
    appointments: periodAppointments,
    totalInvoiced: Math.round(periodInvoices.reduce((sum, invoice) => sum + (Number(invoice.amount) || 0), 0) * 100) / 100,
    totalPaid: periodTotalPaid,
    jobPaymentsReceived: Math.round(periodJobPaymentsReceived * 100) / 100,
    jobRefunds: Math.round(periodJobRefunds * 100) / 100,
    netJobPayments: periodNetJobPayments,
    totalReceived: Math.round((periodTotalPaid + periodNetJobPayments) * 100) / 100,
    productionCompleted: periodProductionCompleted,
  };
  const monthlyStatistics = getMonthlyBizziBuddiStatistics(userId, now, { start: periodStart, end: periodEnd });
  const businessInsights = buildBizziBuddiBusinessInsights(
    monthlyStatistics,
    financeReport,
    jobsReport,
    calendarReport,
    productionReport
  );

  return {
    generatedAt: now.toISOString(),
    period: { startDate: periodStart, endDate: periodEnd },
    periodSummary,
    people: { total: people.length },
    jobs: jobsReport,
    calendar: calendarReport,
    finance: financeReport,
    production: productionReport,
    insights: { jobCompletionRate, paymentCollectionRate, productionCompletionRate },
    monthlyStatistics,
    businessInsights,
  };
}

function validateCustomFieldDefinition(payload) {
  const name = String(payload?.name || "").trim().slice(0, 120);
  const fieldKey = String(payload?.fieldKey || payload?.key || name)
    .trim().toLowerCase().replace(/[^a-z0-9]+/g, "_").replace(/^_+|_+$/g, "").slice(0, 80);
  const entityType = String(payload?.entityType || "person").trim().toLowerCase();
  const fieldType = String(payload?.fieldType || payload?.type || "text").trim().toLowerCase();
  const options = Array.isArray(payload?.options) ? payload.options.map((item) => String(item).trim()).filter(Boolean).slice(0, 50) : [];
  const unit = String(payload?.unit || "").trim().slice(0, 30);
  const required = Boolean(payload?.required);

  if (!name) throw new Error("Custom field name is required.");
  if (!fieldKey) throw new Error("Custom field key is required.");
  if (!["person", "job", "appointment", "invoice"].includes(entityType)) throw new Error("Unsupported custom field entity.");
  if (!BIZZI_BUDDI_FIELD_TYPES.includes(fieldType)) throw new Error("Unsupported custom field type.");

  return { name, fieldKey, entityType, fieldType, options, unit, required };
}

function getCustomFieldDefinitions(userId, entityType = "") {
  const rows = getDatabase()
    .prepare(
      `SELECT id, entity_type, name, field_key, field_type, options_json, unit, required, sort_order, active, created_at, updated_at
       FROM bizzibuddi_custom_field_definitions
       WHERE user_id = ? ${entityType ? "AND entity_type = ?" : ""}
       ORDER BY entity_type, sort_order, name`
    )
    .all(...(entityType ? [userId, entityType] : [userId]));

  return rows.map((row) => ({
    id: row.id,
    entityType: row.entity_type,
    name: row.name,
    fieldKey: row.field_key,
    fieldType: row.field_type,
    options: parseJsonArray(row.options_json),
    unit: row.unit || "",
    required: Boolean(row.required),
    sortOrder: Number(row.sort_order || 0),
    active: Boolean(row.active),
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  }));
}

function parseJsonArray(value, fallback = []) {
  try {
    const parsed = JSON.parse(String(value || "[]"));
    return Array.isArray(parsed) ? parsed : fallback;
  } catch {
    return fallback;
  }
}

function replaceCustomFieldDefinitions(userId, fields) {
  const database = getDatabase();
  const normalized = fields.map(validateCustomFieldDefinition);
  const now = new Date().toISOString();

  for (const field of normalized) {
    const existing = database.prepare(
      `SELECT id FROM bizzibuddi_custom_field_definitions
       WHERE user_id = ? AND entity_type = ? AND field_key = ?`
    ).get(userId, field.entityType, field.fieldKey);

    if (existing) {
      database.prepare(
        `UPDATE bizzibuddi_custom_field_definitions
         SET name = ?, field_type = ?, options_json = ?, unit = ?, required = ?, sort_order = ?, active = 1, updated_at = ?
         WHERE id = ? AND user_id = ?`
      ).run(field.name, field.fieldType, JSON.stringify(field.options), field.unit, field.required ? 1 : 0, normalized.indexOf(field), now, existing.id, userId);
    } else {
      database.prepare(
        `INSERT INTO bizzibuddi_custom_field_definitions
         (id, user_id, entity_type, name, field_key, field_type, options_json, unit, required, sort_order, active, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1, ?, ?)`
      ).run(randomUUID(), userId, field.entityType, field.name, field.fieldKey, field.fieldType, JSON.stringify(field.options), field.unit, field.required ? 1 : 0, normalized.indexOf(field), now, now);
    }
  }

  const keepKeys = new Set(normalized.map((field) => field.entityType + ":" + field.fieldKey));
  const existingRows = database.prepare(
    `SELECT id, entity_type, field_key FROM bizzibuddi_custom_field_definitions WHERE user_id = ?`
  ).all(userId);

  for (const row of existingRows) {
    if (!keepKeys.has(row.entity_type + ":" + row.field_key)) {
      database.prepare("UPDATE bizzibuddi_custom_field_definitions SET active = 0, updated_at = ? WHERE id = ? AND user_id = ?").run(now, row.id, userId);
    }
  }
}

function getCustomFieldValues(userId, entityType, entityId) {
  return getDatabase()
    .prepare(
      `SELECT definition_id, value_json
       FROM bizzibuddi_custom_field_values
       WHERE user_id = ? AND entity_type = ? AND entity_id = ?`
    )
    .all(userId, entityType, entityId)
    .reduce((result, row) => {
      try { result[row.definition_id] = JSON.parse(row.value_json); }
      catch { result[row.definition_id] = row.value_json; }
      return result;
    }, {});
}

function saveCustomFieldValues(userId, entityType, entityId, values) {
  const database = getDatabase();
  const definitions = getCustomFieldDefinitions(userId, entityType).filter((field) => field.active);
  const allowed = new Set(definitions.map((field) => field.id));
  const now = new Date().toISOString();

  for (const [definitionId, value] of Object.entries(values && typeof values === "object" ? values : {})) {
    if (!allowed.has(definitionId)) continue;
    database.prepare(
      `INSERT INTO bizzibuddi_custom_field_values
       (id, user_id, definition_id, entity_type, entity_id, value_json, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT(user_id, definition_id, entity_type, entity_id)
       DO UPDATE SET value_json = excluded.value_json, updated_at = excluded.updated_at`
    ).run(randomUUID(), userId, definitionId, entityType, entityId, JSON.stringify(value), now, now);
  }

  return getCustomFieldValues(userId, entityType, entityId);
}

async function resetBizziBuddiBusinessData(userId) {
  const db = getDatabase();

  if (!userId) {
    throw new Error("Authentication required.");
  }

  mkdirSync(BACKUP_DIR, { recursive: true });

  const timestamp = new Date().toISOString().replace(/[:.]/g, "-");
  const backupPath = join(
    BACKUP_DIR,
    `chrysalis-${timestamp}-before-bizzibuddi-reset.db`
  );

  if (!existsSync(DB_PATH)) {
    throw new Error("The BizziBuddi database could not be found.");
  }

  await sqliteBackup(db, backupPath);

  const tables = [
    "bizzibuddi_production_time_entries",
    "bizzibuddi_production",
    "bizzibuddi_production_task_templates",
    "bizzibuddi_payments",
    "bizzibuddi_invoices",
    "bizzibuddi_expenses",
    "bizzibuddi_calendar",
    "bizzibuddi_measurements",
    "bizzibuddi_automation_events",
    "bizzibuddi_jobs",
    "bizzibuddi_custom_field_values",
    "bizzibuddi_custom_field_definitions",
    "bizzibuddi_people",
  ];

  const deleted = {};
  const jobPhotoFiles = db.prepare(
    "SELECT job_id, storage_name FROM bizzibuddi_job_photos WHERE user_id = ?"
  ).all(userId);

  db.exec("BEGIN IMMEDIATE");

  try {
    for (const table of tables) {
      const count = db
        .prepare(`SELECT COUNT(*) AS count FROM ${table} WHERE user_id = ?`)
        .get(userId)?.count || 0;

      db
        .prepare(`DELETE FROM ${table} WHERE user_id = ?`)
        .run(userId);

      deleted[table] = Number(count);
    }

    db.exec("COMMIT");
  } catch (error) {
    db.exec("ROLLBACK");
    throw error;
  }

  for (const photo of jobPhotoFiles) {
    try { unlinkSync(jobPhotoFilePath(userId, photo.job_id, photo.storage_name)); } catch {}
  }

  return {
    backupPath,
    deleted,
  };
}

const BUSINESS_LOGO_MAX_BYTES = 3 * 1024 * 1024;

function businessLogoFilePath(userId) {
  const safeUserId = String(userId || "").replace(/[^a-zA-Z0-9_-]/g, "");
  if (!safeUserId) throw new Error("Invalid account identifier.");
  const directory = join(DATA_DIR, "business-logos");
  if (!existsSync(directory)) mkdirSync(directory, { recursive: true });
  return join(directory, `${safeUserId}.img`);
}

function detectBusinessLogoType(buffer) {
  if (buffer.length >= 8 && buffer.subarray(0, 8).equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]))) return "image/png";
  if (buffer.length >= 3 && buffer[0] === 0xff && buffer[1] === 0xd8 && buffer[2] === 0xff) return "image/jpeg";
  if (buffer.length >= 12 && buffer.toString("ascii", 0, 4) === "RIFF" && buffer.toString("ascii", 8, 12) === "WEBP") return "image/webp";
  return "";
}

async function readBusinessLogoBody(request) {
  const chunks = [];
  let size = 0;
  for await (const chunk of request) {
    size += chunk.length;
    if (size > BUSINESS_LOGO_MAX_BYTES) throw new Error("The logo must be 3 MB or smaller.");
    chunks.push(chunk);
  }
  return Buffer.concat(chunks, size);
}

function sendBusinessLogo(response, buffer, contentType) {
  response.writeHead(200, {
    "Content-Type": contentType,
    "Content-Length": buffer.length,
    "Cache-Control": "private, no-store",
    "X-Content-Type-Options": "nosniff",
    "Content-Security-Policy": "default-src 'none'; sandbox",
  });
  response.end(buffer);
}

const JOB_PHOTO_MAX_BYTES = 10 * 1024 * 1024;
const JOB_PHOTO_CATEGORIES = ["Before", "During", "After"];

function safePhotoPathPart(value) {
  const safe = String(value || "").replace(/[^a-zA-Z0-9_-]/g, "");
  if (!safe) throw new Error("Invalid job photo identifier.");
  return safe;
}

function jobPhotoDirectory(userId, jobId) {
  const directory = join(DATA_DIR, "job-photos", safePhotoPathPart(userId), safePhotoPathPart(jobId));
  if (!existsSync(directory)) mkdirSync(directory, { recursive: true });
  return directory;
}

function jobPhotoFilePath(userId, jobId, storageName) {
  const name = String(storageName || "");
  if (!/^[a-f0-9-]+\.(png|jpg|webp)$/i.test(name)) throw new Error("Invalid job photo file.");
  return join(jobPhotoDirectory(userId, jobId), name);
}

function detectJobPhotoType(buffer) {
  if (buffer.length >= 8 && buffer.subarray(0, 8).equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]))) return { type: "image/png", extension: "png" };
  if (buffer.length >= 3 && buffer[0] === 0xff && buffer[1] === 0xd8 && buffer[2] === 0xff) return { type: "image/jpeg", extension: "jpg" };
  if (buffer.length >= 12 && buffer.toString("ascii", 0, 4) === "RIFF" && buffer.toString("ascii", 8, 12) === "WEBP") return { type: "image/webp", extension: "webp" };
  return null;
}

async function readJobPhotoBody(request) {
  const chunks = [];
  let size = 0;
  for await (const chunk of request) {
    size += chunk.length;
    if (size > JOB_PHOTO_MAX_BYTES) throw new Error("Each job photo must be 10 MB or smaller.");
    chunks.push(chunk);
  }
  if (!size) throw new Error("Choose an image to upload.");
  return Buffer.concat(chunks, size);
}

function getJobPhotoRows(userId, jobId) {
  return getDatabase().prepare(
    `SELECT id, category, caption, content_type, file_size, created_at, updated_at
     FROM bizzibuddi_job_photos
     WHERE user_id = ? AND job_id = ?
     ORDER BY created_at DESC`
  ).all(userId, jobId).map((row) => ({
    id: row.id,
    category: row.category,
    caption: row.caption,
    contentType: row.content_type,
    fileSize: Number(row.file_size || 0),
    createdAt: row.created_at,
    updatedAt: row.updated_at,
    imageUrl: `/api/bizzibuddi/auth/jobs/${encodeURIComponent(jobId)}/photos/${encodeURIComponent(row.id)}/image`,
  }));
}

function sendJobPhoto(response, buffer, contentType) {
  response.writeHead(200, {
    "Content-Type": contentType,
    "Content-Length": buffer.length,
    "Cache-Control": "private, no-store",
    "X-Content-Type-Options": "nosniff",
    "Content-Security-Policy": "default-src 'none'; img-src 'self' data:; sandbox",
  });
  response.end(buffer);
}

export
function normalizeBizziBuddiQuote(payload, existing = null) {
  const source = payload?.quote && typeof payload.quote === "object"
    ? payload.quote
    : payload;
  if (!source || typeof source !== "object" || Array.isArray(source)) {
    throw new Error("A valid quote is required.");
  }
  const quote = { ...source };
  const number = String(quote.number || quote.quoteNumber || "").trim();
  const issueDate = String(quote.issueDate || quote.date || "").trim();
  const requestedValidUntil = String(quote.validUntil || quote.expiryDate || "").trim();
  const expiryMode = ["days", "manual", "none"].includes(String(quote.expiryMode || ""))
    ? String(quote.expiryMode)
    : (requestedValidUntil ? "manual" : "none");
  const rawExpiryDays = Number(quote.expiryDays ?? 14);
  if (!Number.isFinite(rawExpiryDays) || rawExpiryDays < 0 || rawExpiryDays > 3650) {
    throw new Error("Quote expiry must be between 0 and 3650 days.");
  }
  const expiryDays = Math.round(rawExpiryDays);
  let validUntil = requestedValidUntil;
  if (expiryMode === "none") validUntil = "";
  if (expiryMode === "days") {
    const [year, month, day] = issueDate.split("-").map(Number);
    if (/^\d{4}-\d{2}-\d{2}$/.test(issueDate)) {
      validUntil = new Date(Date.UTC(year, month - 1, day + expiryDays)).toISOString().slice(0, 10);
    }
  }
  const status = String(quote.status || "Draft").trim();
  const personId = String(quote.personId || quote.clientId || "").trim();
  const jobId = String(quote.jobId || "").trim();
  const amount = Number(quote.total ?? quote.amount ?? 0);
  if (!number || number.length > 80) throw new Error("Quote number is required and must be 80 characters or fewer.");
  if (!issueDate || !/^\d{4}-\d{2}-\d{2}$/.test(issueDate)) throw new Error("A valid quote issue date is required.");
  if (!Number.isFinite(amount) || amount < 0 || Math.round(amount * 100) !== amount * 100) throw new Error("Quote total must be a valid amount with no more than two decimal places.");
  if (! ["Draft", "Sent", "Accepted", "Declined", "Expired"].includes(status)) throw new Error("Please choose a valid quote status.");
  return { ...quote, id: existing?.id || String(quote.id || randomUUID()), number, issueDate, validUntil, expiryMode, expiryDays, status, personId: personId || null, clientId: personId || null, jobId: jobId || null, total: amount, amount };
}

function getBizziBuddiQuotes(userId, filters = {}) {
  const clauses = ["user_id = ?"];
  const values = [userId];
  if (filters.personId) { clauses.push("person_id = ?"); values.push(filters.personId); }
  if (filters.jobId) { clauses.push("job_id = ?"); values.push(filters.jobId); }
  return getDatabase().prepare(
    `SELECT id, person_id, job_id, data_json, created_at, updated_at
     FROM bizzibuddi_quotes WHERE ${clauses.join(" AND ")}
     ORDER BY issue_date DESC, created_at DESC`
  ).all(...values).map((row) => {
    let data = {};
    try { data = JSON.parse(row.data_json || "{}"); } catch { data = {}; }
    return { ...data, id: row.id, personId: row.person_id, clientId: row.person_id, jobId: row.job_id, createdAt: row.created_at, updatedAt: row.updated_at };
  });
}

function saveBizziBuddiQuote(userId, payload, quoteId = null) {
  const database = getDatabase();
  const existing = quoteId
    ? database.prepare("SELECT id, data_json FROM bizzibuddi_quotes WHERE id = ? AND user_id = ?").get(quoteId, userId)
    : null;
  if (quoteId && !existing) return null;
  const quote = normalizeBizziBuddiQuote(payload, existing);
  let previousQuote = {};
  try { previousQuote = JSON.parse(existing?.data_json || "{}"); } catch { previousQuote = {}; }
  // Every explicit quote save captures the current customer-facing business
  // identity and payment instructions. Quote pricing, terms and line items are
  // still taken exclusively from the submitted quote payload.
  quote.paymentDetails = getWorkspacePaymentDetails(userId);
  quote.businessDetails = getWorkspaceBusinessDetails(userId);
  if (quote.personId && !getPersonForUser(userId, quote.personId)) throw new Error("The selected client could not be found in this account.");
  if (quote.jobId) {
    const job = database.prepare("SELECT id, person_id FROM bizzibuddi_jobs WHERE id = ? AND user_id = ?").get(quote.jobId, userId);
    if (!job) throw new Error("The selected job could not be found in this account.");
    if (quote.personId && job.person_id && job.person_id !== quote.personId) throw new Error("The selected job does not belong to the selected client.");
  }
  const now = new Date().toISOString();
  const json = JSON.stringify(quote);
  const amountCents = Math.round(Number(quote.total || 0) * 100);
  if (existing) {
    database.prepare(`UPDATE bizzibuddi_quotes SET person_id = ?, job_id = ?, number = ?, amount_cents = ?, status = ?, issue_date = ?, valid_until = ?, data_json = ?, updated_at = ? WHERE id = ? AND user_id = ?`)
      .run(quote.personId, quote.jobId, quote.number, amountCents, quote.status, quote.issueDate, quote.validUntil, json, now, quote.id, userId);
  } else {
    database.prepare(`INSERT INTO bizzibuddi_quotes (id, user_id, person_id, job_id, number, amount_cents, status, issue_date, valid_until, data_json, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`)
      .run(quote.id, userId, quote.personId, quote.jobId, quote.number, amountCents, quote.status, quote.issueDate, quote.validUntil, json, now, now);
  }
  return getBizziBuddiQuotes(userId).find((item) => item.id === quote.id) || { ...quote, updatedAt: now };
}

function deleteBizziBuddiQuote(userId, quoteId) {
  return getDatabase().prepare("DELETE FROM bizzibuddi_quotes WHERE id = ? AND user_id = ?").run(quoteId, userId).changes > 0;
}

export async function handleBizziBuddiAuthRequest(
  request,
  response,
  dependencies = {}
) {
  const url = new URL(
    request.url || "/",
    `http://${request.headers.host || "localhost"}`
  );

  if (url.pathname === "/api/bizzibuddi/auth/health" && request.method === "GET") {
    sendJson(response, 200, {
      ok: true,
      service: "bizzibuddi-auth",
    });
    return true;
  }

  if (request.method === "OPTIONS" && url.pathname.startsWith("/api/bizzibuddi/auth/")) {
    if (!isSameOrigin(request)) {
      sendJson(response, 403, {
        ok: false,
        error: "Cross-origin requests are not permitted.",
      });
      return true;
    }

    response.writeHead(204, { "Cache-Control": "no-store" });
    response.end();
    return true;
  }

  if (!url.pathname.startsWith("/api/bizzibuddi/auth/")) return false;

  if (
    request.method !== "POST" &&
    request.method !== "GET" &&
    request.method !== "PUT" &&
    request.method !== "DELETE"
  ) {
    sendJson(response, 405, { ok: false, error: "Method not allowed." });
    return true;
  }

  if (
    ["POST", "PUT", "DELETE"].includes(request.method) &&
    !isSameOrigin(request)
  ) {
    sendJson(response, 403, {
      ok: false,
      error: "Cross-origin requests are not permitted.",
    });
    return true;
  }

  try {
    // Automated backup schedule management
    if (
      url.pathname === "/api/bizzibuddi/auth/backup-schedules" &&
      ["GET", "POST"].includes(request.method)
    ) {
      const user = getSessionUser(request);

      if (!user) {
        sendJson(response, 401, {
          ok: false,
          authenticated: false,
          error: "Authentication required.",
        });
        return true;
      }

      if (request.method === "GET") {
        sendJson(response, 200, {
          ok: true,
          authenticated: true,
          schedules: listBackupSchedules(getDatabase(), user.id),
        });
        return true;
      }

      const payload = await readJsonBody(request);
      const schedule = createBackupSchedule(getDatabase(), user.id, payload);

      sendJson(response, 201, {
        ok: true,
        authenticated: true,
        schedule,
      });
      return true;
    }

    const backupSchedulePause = url.pathname.match(
      /^\/api\/bizzibuddi\/auth\/backup-schedules\/([^/]+)\/pause$/
    );

    if (backupSchedulePause && request.method === "POST") {
      const user = getSessionUser(request);

      if (!user) {
        sendJson(response, 401, {
          ok: false,
          authenticated: false,
          error: "Authentication required.",
        });
        return true;
      }

      const schedule = pauseBackupSchedule(
        getDatabase(),
        user.id,
        decodeURIComponent(backupSchedulePause[1])
      );

      if (!schedule) {
        sendJson(response, 404, {
          ok: false,
          error: "Backup schedule not found.",
        });
        return true;
      }

      sendJson(response, 200, {
        ok: true,
        authenticated: true,
        schedule,
      });
      return true;
    }

    const backupScheduleResume = url.pathname.match(
      /^\/api\/bizzibuddi\/auth\/backup-schedules\/([^/]+)\/resume$/
    );

    if (backupScheduleResume && request.method === "POST") {
      const user = getSessionUser(request);

      if (!user) {
        sendJson(response, 401, {
          ok: false,
          authenticated: false,
          error: "Authentication required.",
        });
        return true;
      }

      const schedule = resumeBackupSchedule(
        getDatabase(),
        user.id,
        decodeURIComponent(backupScheduleResume[1])
      );

      if (!schedule) {
        sendJson(response, 404, {
          ok: false,
          error: "Backup schedule not found.",
        });
        return true;
      }

      sendJson(response, 200, {
        ok: true,
        authenticated: true,
        schedule,
      });
      return true;
    }

    const backupScheduleItem = url.pathname.match(
      /^\/api\/bizzibuddi\/auth\/backup-schedules\/([^/]+)$/
    );

    if (backupScheduleItem && request.method === "PUT") {
      const user = getSessionUser(request);

      if (!user) {
        sendJson(response, 401, {
          ok: false,
          authenticated: false,
          error: "Authentication required.",
        });
        return true;
      }

      const payload = await readJsonBody(request);

      const schedule = updateBackupSchedule(
        getDatabase(),
        user.id,
        decodeURIComponent(backupScheduleItem[1]),
        payload
      );

      if (!schedule) {
        sendJson(response, 404, {
          ok: false,
          error: "Backup schedule not found.",
        });
        return true;
      }

      sendJson(response, 200, {
        ok: true,
        authenticated: true,
        schedule,
      });
      return true;
    }

    if (backupScheduleItem && request.method === "DELETE") {
      const user = getSessionUser(request);

      if (!user) {
        sendJson(response, 401, {
          ok: false,
          authenticated: false,
          error: "Authentication required.",
        });
        return true;
      }

      const removed = removeBackupSchedule(
        getDatabase(),
        user.id,
        decodeURIComponent(backupScheduleItem[1])
      );

      if (!removed) {
        sendJson(response, 404, {
          ok: false,
          error: "Backup schedule not found.",
        });
        return true;
      }

      sendJson(response, 200, {
        ok: true,
        authenticated: true,
      });
      return true;
    }
    if (url.pathname === "/api/bizzibuddi/auth/account-backups" && ["GET", "POST"].includes(request.method)) {
      const user = getSessionUser(request);
      if (!user) {
        sendJson(response, 401, { ok: false, authenticated: false, error: "Authentication required." });
        return true;
      }
      if (request.method === "GET") {
        sendJson(response, 200, { ok: true, authenticated: true, backups: listAccountBackups(BACKUP_DIR, user.id) });
        return true;
      }
      const payload = await readJsonBody(request);
      const name = String(payload?.name || "").trim();
      if (name.length > 80) {
        sendJson(response, 400, { ok: false, error: "Backup name must be 80 characters or fewer." });
        return true;
      }
      const backup = createAccountBackup(getDatabase(), user.id, DATA_DIR, BACKUP_DIR, name, "manual");
      sendJson(response, 201, { ok: true, authenticated: true, backup, backups: listAccountBackups(BACKUP_DIR, user.id) });
      return true;
    }

    const accountBackupRestore = url.pathname.match(/^\/api\/bizzibuddi\/auth\/account-backups\/([^/]+)\/restore$/);
    if (accountBackupRestore && request.method === "POST") {
      const user = getSessionUser(request);
      if (!user) {
        sendJson(response, 401, { ok: false, authenticated: false, error: "Authentication required." });
        return true;
      }
      const backupId = decodeURIComponent(accountBackupRestore[1]);
      const db = getDatabase();
      validateAccountBackup(db, user.id, BACKUP_DIR, backupId);
      const safetyBackup = createAccountBackup(db, user.id, DATA_DIR, BACKUP_DIR,
        "Safety backup before restore", "safety");
      const restored = restoreAccountBackup(db, user.id, BACKUP_DIR, DATA_DIR, backupId);
      sendJson(response, 200, {
        ok: true,
        authenticated: true,
        restored,
        photosRestored: restored.photosRestored,
        logoRestored: restored.logoRestored,
        safetyBackup,
      });
      return true;
    }

        const cloudBackupList =
          url.pathname === "/api/bizzibuddi/auth/cloud-backups";

        if (cloudBackupList && request.method === "GET") {
          const user = getSessionUser(request);

          if (!user) {
            sendJson(response, 401, {
              ok: false,
              authenticated: false,
              error: "Authentication required.",
            });
            return true;
          }

          const listBackupFactory =
            dependencies.createGoogleCloudBackupLister ??
            createGoogleCloudBackupLister;

          const listBackups = listBackupFactory();
          const backups = await listBackups(user.id);

          sendJson(response, 200, {
            ok: true,
            source: "cloud",
            backups,
          });

          return true;
        }
        const cloudBackupValidate = url.pathname.match(
      /^\/api\/bizzibuddi\/auth\/cloud-backups\/([^/]+)\/validate$/
    );

    if (cloudBackupValidate && request.method === "POST") {
      const user = getSessionUser(request);

      if (!user) {
        sendJson(response, 401, {
          ok: false,
          authenticated: false,
          error: "Authentication required.",
        });
        return true;
      }

      const backupId = decodeURIComponent(cloudBackupValidate[1]);
      const temporaryDirectory = mkdtempSync(
        join(tmpdir(), "bizzibuddi-cloud-validate-")
      );

      try {
        const downloadBackupFactory =
          dependencies.createGoogleCloudBackupDownloader ??
          createGoogleCloudBackupDownloader;

        const downloadBackup = downloadBackupFactory({
          destinationDirectory: temporaryDirectory,
        });

        const downloaded = await downloadBackup(user.id, backupId);

        if (!downloaded?.verified) {
          throw new Error("Cloud backup verification did not complete.");
        }

        const validation = validateAccountBackup(
          getDatabase(),
          user.id,
          temporaryDirectory,
          backupId
        );

        sendJson(response, 200, {
          ok: true,
          authenticated: true,
          source: "cloud",
          validated: true,
          validation,
          downloaded: {
            checksum: downloaded.checksum,
            size: downloaded.size,
          },
        });
      } finally {
        rmSync(temporaryDirectory, {
          recursive: true,
          force: true,
        });
      }

      return true;
    }
        const cloudBackupRestore = url.pathname.match(
      /^\/api\/bizzibuddi\/auth\/cloud-backups\/([^/]+)\/restore$/
    );

    if (cloudBackupRestore && request.method === "POST") {
      const user = getSessionUser(request);

      if (!user) {
        sendJson(response, 401, {
          ok: false,
          authenticated: false,
          error: "Authentication required.",
        });
        return true;
      }

      const backupId = decodeURIComponent(cloudBackupRestore[1]);
      const temporaryDirectory = mkdtempSync(
        join(tmpdir(), "bizzibuddi-cloud-restore-")
      );

      try {
        const downloadBackupFactory =
          dependencies.createGoogleCloudBackupDownloader ??
          createGoogleCloudBackupDownloader;

        const downloadBackup = downloadBackupFactory({
          destinationDirectory: temporaryDirectory,
        });

        const downloaded = await downloadBackup(user.id, backupId);
        const db = getDatabase();

        validateAccountBackup(
          db,
          user.id,
          temporaryDirectory,
          backupId
        );

        const safetyBackup = createAccountBackup(
          db,
          user.id,
          DATA_DIR,
          BACKUP_DIR,
          "Safety backup before cloud restore",
          "safety"
        );

        const restored = restoreAccountBackup(
          db,
          user.id,
          temporaryDirectory,
          DATA_DIR,
          backupId
        );

        sendJson(response, 200, {
          ok: true,
          authenticated: true,
          source: "cloud",
          restored,
          photosRestored: restored.photosRestored,
          logoRestored: restored.logoRestored,
          safetyBackup,
          downloaded: {
            checksum: downloaded.checksum,
            size: downloaded.size,
          },
        });
      } finally {
        rmSync(temporaryDirectory, {
          recursive: true,
          force: true,
        });
      }

      return true;
    }

    const accountBackupItem = url.pathname.match(/^\/api\/bizzibuddi\/auth\/account-backups\/([^/]+)$/);
    if (accountBackupItem && request.method === "PUT") {
      const user = getSessionUser(request);
      if (!user) {
        sendJson(response, 401, { ok: false, authenticated: false, error: "Authentication required." });
        return true;
      }
      const payload = await readJsonBody(request);
      renameAccountBackup(BACKUP_DIR, decodeURIComponent(accountBackupItem[1]), user.id, payload?.name);
      sendJson(response, 200, { ok: true, authenticated: true, backups: listAccountBackups(BACKUP_DIR, user.id) });
      return true;
    }

    if (accountBackupItem && request.method === "DELETE") {
      const user = getSessionUser(request);
      if (!user) {
        sendJson(response, 401, { ok: false, authenticated: false, error: "Authentication required." });
        return true;
      }
      deleteAccountBackup(BACKUP_DIR, decodeURIComponent(accountBackupItem[1]), user.id);
      sendJson(response, 200, { ok: true, authenticated: true, deleted: true, backups: listAccountBackups(BACKUP_DIR, user.id) });
      return true;
    }

    if (url.pathname === "/api/bizzibuddi/auth/live-info" && request.method === "POST") {
      const user = getSessionUser(request);
      if (!user) {
        sendJson(response, 401, {
          ok: false,
          authenticated: false,
          error: "Authentication required.",
        });
        return true;
      }

      const payload = await readJsonBody(request);
      const kind = ["weather", "time", "date"].includes(payload?.kind)
        ? payload.kind
        : "";
      const location = String(payload?.location || "").trim().slice(0, 120);
      const question = String(payload?.question || "").trim().slice(0, 2000);

      if (!kind) {
        sendJson(response, 400, {
          ok: false,
          error: "Choose time, date, or weather.",
        });
        return true;
      }

      try {
        const donnaPort = Number(process.env.DONNA_API_PORT || 4184);
        const upstream = await fetch(`http://127.0.0.1:${donnaPort}/api/donna/live-info`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ kind, location, question }),
          signal: AbortSignal.timeout(20000),
        });
        const result = await upstream.json();
        sendJson(response, upstream.status, result);
      } catch (error) {
        console.error("BizziBuddi live information request failed:", error);
        sendJson(response, 502, {
          ok: false,
          error: "Live information is temporarily unavailable. Please try again shortly.",
        });
      }
      return true;
    }

    if (url.pathname === "/api/bizzibuddi/auth/buddi/chat" && request.method === "POST") {
      const user = getSessionUser(request);
      if (!user) {
        sendJson(response, 401, {
          ok: false,
          authenticated: false,
          error: "Authentication required.",
        });
        return true;
      }

      const payload = await readJsonBody(request);
      const message = String(payload?.message || "").trim();
      if (!message || message.length > 4000) {
        sendJson(response, 400, {
          ok: false,
          error: "Please enter a question of no more than 4,000 characters.",
        });
        return true;
      }

      const history = Array.isArray(payload?.history)
        ? payload.history.slice(-8).flatMap((entry) => {
            const question = String(entry?.question || "").trim().slice(0, 2000);
            const answer = String(entry?.answer || "").trim().slice(0, 4000);
            return question && answer
              ? [{ question, answer }]
              : [];
          })
        : [];

      // All business information is retrieved here using the authenticated
      // session user. Never accept business records or context from the browser.
      const nowMs = Date.now();
      const rate = buddiChatAttempts.get(user.id);
      if (rate && nowMs - rate.startedAt < 60_000 && rate.count >= 20) {
        sendJson(response, 429, {
          ok: false,
          error: "You've sent quite a few questions. Please wait a minute and try again.",
        }, { "Retry-After": "60" });
        return true;
      }
      if (!rate || nowMs - rate.startedAt >= 60_000) {
        buddiChatAttempts.set(user.id, { startedAt: nowMs, count: 1 });
      } else {
        rate.count += 1;
      }

      const account = toAccount(user);
      const people = getPeople(user.id).map(toPerson);
      const jobs = getJobs(user.id).map(toJob);
      const invoices = getInvoices(user.id).map(toInvoice);
      const appointments = getCalendar(user.id).map(toCalendarEntry);
      const productionRecords = getProductionRecords(user.id);
      const automationEvents = getAutomationEvents(user.id);
      // Use the business's local Brisbane calendar date for date-sensitive
      // answers. Date-only values are compared as calendar dates, not UTC times.
      const today = getBrisbaneDateKey();
      const outstandingInvoices = invoices.filter((invoice) => invoice.status !== "Paid");
      const overdueInvoices = outstandingInvoices.filter((invoice) => invoice.dueDate && invoice.dueDate < today);
      const productionByJob = new Map(
        productionRecords.map((record) => [record.jobId, record])
      );
      const productionJobs = jobs.map((job) => {
        const productionRecord = productionByJob.get(job.id);
        const stage = productionRecord?.stage || job.productionStage || "Not started";
        const dueDate = job.dueDate || productionRecord?.dueDate || "";
        const isComplete = job.status === "Complete" || stage === "Complete";
        const dateDifference = dueDate
          ? getDateDifferenceInDays(dueDate, today)
          : null;
        const isOverdue = !isComplete && dateDifference !== null && dateDifference > 0;

        return {
          title: job.title,
          client: job.clientName,
          jobStatus: job.status,
          productionStatus: stage,
          dueDate,
          isComplete,
          isOverdue,
          daysOverdue: isOverdue ? dateDifference : 0,
          daysUntilDue: !isComplete && dateDifference !== null && dateDifference < 0
            ? Math.abs(dateDifference)
            : null,
          productionProgress: job.productionProgress,
          taskCount: productionRecord?.tasks?.length || 0,
          completedTaskCount: productionRecord?.tasks?.filter((task) => task.complete).length || 0,
          tasks: (productionRecord?.tasks || []).slice(0, 10).map((task) => ({
            title: task.title,
            complete: Boolean(task.complete),
          })),
        };
      }).sort((left, right) => {
        if (left.isOverdue !== right.isOverdue) return left.isOverdue ? -1 : 1;
        if (left.isOverdue && right.isOverdue) return right.daysOverdue - left.daysOverdue;
        if (!left.dueDate) return 1;
        if (!right.dueDate) return -1;
        return left.dueDate.localeCompare(right.dueDate);
      });

      const businessContext = {
        product: "BizziBuddi",
        businessName: account.business || "Your business",
        membership: account.plan || "Free",
        today,
        people: people.slice(0, 100).map((person) => ({ name: person.name, relationshipType: person.relationshipType })),
        jobs: jobs.slice(0, 100).map((job) => ({
          title: job.title,
          client: job.clientName,
          status: job.status,
          dueDate: job.dueDate,
          price: job.price,
        })),
        calendar: {
          upcomingCount: appointments.filter((item) => item.date >= today && item.status !== "Cancelled").length,
          upcoming: appointments
            .filter((item) => item.date >= today && item.status !== "Cancelled")
            .slice(0, 20)
            .map((item) => ({ title: item.title, date: item.date, time: item.time, person: item.personName, status: item.status })),
        },
        finance: {
          invoiceCount: invoices.length,
          outstandingCount: outstandingInvoices.length,
          outstandingAmount: outstandingInvoices.reduce((sum, invoice) => sum + Math.max(0, Number(invoice.balance) || 0), 0),
          overdueCount: overdueInvoices.length,
          overdue: overdueInvoices.slice(0, 20).map((invoice) => ({
            number: invoice.number, client: invoice.personName, balance: invoice.balance, dueDate: invoice.dueDate,
          })),
          outstanding: outstandingInvoices.slice(0, 100).map((invoice) => ({
            number: invoice.number, client: invoice.personName, amount: invoice.amount,
            amountPaid: invoice.amountPaid, balance: invoice.balance, dueDate: invoice.dueDate, status: invoice.status,
          })),
        },
        production: {
          jobCount: productionJobs.length,
          overdueCount: productionJobs.filter((job) => job.isOverdue).length,
          jobs: productionJobs.slice(0, 100),
        },
        automation: {
          eventCount: automationEvents.length,
          recentEvents: automationEvents.slice(0, 12).map((event) => ({ title: event.title, detail: event.detail, createdAt: event.created_at || event.createdAt })),
        },
        summary: {
          totalPeople: people.length,
          totalJobs: jobs.length,
          openJobs: jobs.filter((job) => job.status !== "Complete").length,
          jobsByStatus: ["New", "In progress", "Waiting", "Complete"].map((status) => ({
            status, count: jobs.filter((job) => job.status === status).length,
          })),
          productionRecords: productionRecords.length,
        },
      };

      let answer;
      try {
        answer = await askBuddiOpenAI({
          message,
          history,
          context: businessContext,
        });
      } catch (error) {
        // Keep provider diagnostics in server logs; never expose API or
        // provider error details to the subscriber.
        console.error("Buddi AI request failed:", error);
        sendJson(response, 502, {
          ok: false,
          error: "Buddi is temporarily unavailable. Please try again shortly.",
        });
        return true;
      }

      sendJson(response, 200, { ok: true, authenticated: true, answer });
      return true;
    }

    if (url.pathname === "/api/bizzibuddi/auth/register" && request.method === "POST") {
      const payload = await readJsonBody(request);
      const account = createAccount(payload);

      sendJson(
        response,
        201,
        { ok: true, authenticated: true, account },
        { "Set-Cookie": createSessionCookie(account.id, request) }
      );
      return true;
    }

    if (url.pathname === "/api/bizzibuddi/auth/login" && request.method === "POST") {
      if (!allowLoginAttempt(request)) {
        sendJson(
          response,
          429,
          {
            ok: false,
            error: "Too many login attempts. Please try again later.",
          },
          { "Retry-After": "900" }
        );
        return true;
      }

      const payload = await readJsonBody(request);
      const identifier = String(payload?.identifier || "");
      const password = String(payload?.password || "");
      const user = getUserByIdentifier(identifier);

      if (!user || user.status !== "active" || !verifyPassword(password, user.password_hash)) {
        sendJson(response, 401, {
          ok: false,
          authenticated: false,
          error: "Invalid email/username or password.",
        });
        return true;
      }

      clearLoginAttempts(request);

      const account = toAccount(user);

      sendJson(
        response,
        200,
        { ok: true, authenticated: true, account },
        { "Set-Cookie": createSessionCookie(user.id, request) }
      );
      return true;
    }


    if (url.pathname === "/api/bizzibuddi/auth/reports" && request.method === "GET") {
      const user = getSessionUser(request);
      if (!user) {
        sendJson(response, 401, { ok: false, authenticated: false, error: "Authentication required." });
        return true;
      }
      sendJson(response, 200, { ok: true, authenticated: true, reports: getBizziBuddiReports(user.id, { start: url.searchParams.get("start"), end: url.searchParams.get("end") }) });
      return true;
    }

    if (url.pathname === "/api/bizzibuddi/auth/production" && request.method === "GET") {
      const user = getSessionUser(request);
      if (!user) {
        sendJson(response, 401, { ok: false, authenticated: false, error: "Authentication required." });
        return true;
      }
      sendJson(response, 200, { ok: true, authenticated: true, records: getProductionRecords(user.id) });
      return true;
    }

    if (url.pathname === "/api/bizzibuddi/auth/production" && request.method === "POST") {
      const user = getSessionUser(request);
      if (!user) {
        sendJson(response, 401, { ok: false, authenticated: false, error: "Authentication required." });
        return true;
      }
      const payload = await readJsonBody(request);
      sendJson(response, 200, { ok: true, authenticated: true, record: saveProductionRecord(user.id, payload) });
      return true;
    }

    if (url.pathname === "/api/bizzibuddi/auth/production/time" && request.method === "GET") {
      const user = getSessionUser(request);
      if (!user) {
        sendJson(response, 401, { ok: false, authenticated: false, error: "Authentication required." });
        return true;
      }
      sendJson(response, 200, {
        ok: true,
        authenticated: true,
        entries: getProductionTimeEntries(user.id),
      });
      return true;
    }

    if (url.pathname === "/api/bizzibuddi/auth/production/time" && request.method === "POST") {
      const user = getSessionUser(request);
      if (!user) {
        sendJson(response, 401, { ok: false, authenticated: false, error: "Authentication required." });
        return true;
      }
      const payload = await readJsonBody(request);
      sendJson(response, 201, {
        ok: true,
        authenticated: true,
        entry: createManualProductionTimeEntry(user.id, payload),
      });
      return true;
    }

    if (url.pathname === "/api/bizzibuddi/auth/production/time/start" && request.method === "POST") {
      const user = getSessionUser(request);
      if (!user) {
        sendJson(response, 401, { ok: false, authenticated: false, error: "Authentication required." });
        return true;
      }
      const payload = await readJsonBody(request);
      sendJson(response, 201, {
        ok: true,
        authenticated: true,
        entry: startProductionTimeEntry(user.id, payload),
      });
      return true;
    }

    if (url.pathname.startsWith("/api/bizzibuddi/auth/production/time/") && request.method === "POST") {
      const entryId = decodeURIComponent(
        url.pathname.slice("/api/bizzibuddi/auth/production/time/".length)
      ).replace(/\/stop$/, "").trim();

      if (!entryId || url.pathname.slice("/api/bizzibuddi/auth/production/time/".length).endsWith("/stop") === false) {
        sendJson(response, 404, { ok: false, error: "Production time entry not found." });
        return true;
      }

      const user = getSessionUser(request);
      if (!user) {
        sendJson(response, 401, { ok: false, authenticated: false, error: "Authentication required." });
        return true;
      }

      const entry = stopProductionTimeEntry(user.id, entryId);
      if (!entry) {
        sendJson(response, 404, { ok: false, error: "Production time entry not found." });
        return true;
      }

      sendJson(response, 200, { ok: true, authenticated: true, entry });
      return true;
    }

    if (url.pathname.startsWith("/api/bizzibuddi/auth/production/time/") &&
        (request.method === "PUT" || request.method === "DELETE")) {
      const entryId = decodeURIComponent(
        url.pathname.slice("/api/bizzibuddi/auth/production/time/".length)
      ).trim();
      if (!entryId || entryId.endsWith("/stop")) {
        sendJson(response, 404, { ok: false, error: "Production time entry not found." });
        return true;
      }
      const user = getSessionUser(request);
      if (!user) {
        sendJson(response, 401, { ok: false, authenticated: false, error: "Authentication required." });
        return true;
      }
      if (request.method === "DELETE") {
        const deleted = deleteProductionTimeEntry(user.id, entryId);
        if (!deleted) {
          sendJson(response, 404, { ok: false, error: "Completed production time entry not found." });
          return true;
        }
        sendJson(response, 200, { ok: true, authenticated: true, id: entryId });
        return true;
      }
      const payload = await readJsonBody(request);
      const entry = updateProductionTimeEntry(user.id, entryId, payload);
      if (!entry) {
        sendJson(response, 404, { ok: false, error: "Completed production time entry not found." });
        return true;
      }
      sendJson(response, 200, { ok: true, authenticated: true, entry });
      return true;
    }

    if (url.pathname === "/api/bizzibuddi/auth/production/templates" && request.method === "GET") {
      const user = getSessionUser(request);
      if (!user) {
        sendJson(response, 401, { ok: false, authenticated: false, error: "Authentication required." });
        return true;
      }
      sendJson(response, 200, {
        ok: true,
        authenticated: true,
        templates: getProductionTaskTemplates(user.id),
      });
      return true;
    }

    if (url.pathname === "/api/bizzibuddi/auth/production/templates" && request.method === "POST") {
      const user = getSessionUser(request);
      if (!user) {
        sendJson(response, 401, { ok: false, authenticated: false, error: "Authentication required." });
        return true;
      }
      const payload = await readJsonBody(request);
      sendJson(response, 201, {
        ok: true,
        authenticated: true,
        template: createProductionTaskTemplate(user.id, payload),
      });
      return true;
    }

    if (url.pathname.startsWith("/api/bizzibuddi/auth/production/templates/")) {
      const templateId = decodeURIComponent(
        url.pathname.slice("/api/bizzibuddi/auth/production/templates/".length)
      ).trim();

      if (!templateId || templateId.includes("/")) {
        sendJson(response, 404, { ok: false, error: "Production task template not found." });
        return true;
      }

      const user = getSessionUser(request);
      if (!user) {
        sendJson(response, 401, { ok: false, authenticated: false, error: "Authentication required." });
        return true;
      }

      if (request.method === "PUT") {
        const payload = await readJsonBody(request);
        const template = updateProductionTaskTemplate(user.id, templateId, payload);
        if (!template) {
          sendJson(response, 404, { ok: false, error: "Production task template not found." });
          return true;
        }
        sendJson(response, 200, { ok: true, authenticated: true, template });
        return true;
      }

      if (request.method === "DELETE") {
        const deleted = deleteProductionTaskTemplate(user.id, templateId);
        if (!deleted) {
          sendJson(response, 404, { ok: false, error: "Production task template not found." });
          return true;
        }
        sendJson(response, 200, {
          ok: true,
          authenticated: true,
          deleted: true,
          templateId,
        });
        return true;
      }
    }

    if (url.pathname.startsWith("/api/bizzibuddi/auth/production/")) {
      const recordId = decodeURIComponent(url.pathname.slice("/api/bizzibuddi/auth/production/".length)).trim();
      if (!recordId || recordId.includes("/")) {
        sendJson(response, 404, { ok: false, error: "Production record not found." });
        return true;
      }
      const user = getSessionUser(request);
      if (!user) {
        sendJson(response, 401, { ok: false, authenticated: false, error: "Authentication required." });
        return true;
      }
      if (request.method === "PUT") {
        const payload = await readJsonBody(request);
        const record = updateProductionRecord(user.id, recordId, payload);
        if (!record) {
          sendJson(response, 404, { ok: false, error: "Production record not found." });
          return true;
        }
        sendJson(response, 200, { ok: true, authenticated: true, record });
        return true;
      }
      if (request.method === "DELETE") {
        const deleted = deleteProductionRecord(user.id, recordId);
        if (!deleted) {
          sendJson(response, 404, { ok: false, error: "Production record not found." });
          return true;
        }
        sendJson(response, 200, { ok: true, authenticated: true, deleted: true, productionId: recordId });
        return true;
      }
    }

    if (url.pathname === "/api/bizzibuddi/auth/automation" && request.method === "GET") {
      const user = getSessionUser(request);
      if (!user) {
        sendJson(response, 401, { ok: false, authenticated: false, error: "Authentication required." });
        return true;
      }

      sendJson(response, 200, {
        ok: true,
        authenticated: true,
        events: getAutomationEvents(user.id).map(toAutomationEvent),
      });
      return true;
    }

    if (url.pathname === "/api/bizzibuddi/auth/automation/events" && request.method === "POST") {
      const user = getSessionUser(request);
      if (!user) {
        sendJson(response, 401, { ok: false, authenticated: false, error: "Authentication required." });
        return true;
      }

      const payload = await readJsonBody(request);
      const event = createAutomationEvent(user.id, payload);

      sendJson(response, 201, {
        ok: true,
        authenticated: true,
        event,
      });
      return true;
    }

    if (url.pathname === "/api/bizzibuddi/auth/automation/checks" && request.method === "POST") {
      const user = getSessionUser(request);
      if (!user) {
        sendJson(response, 401, { ok: false, authenticated: false, error: "Authentication required." });
        return true;
      }

      sendJson(response, 200, {
        ok: true,
        authenticated: true,
        ...runAutomationChecks(user.id),
      });
      return true;
    }

    if (url.pathname === "/api/bizzibuddi/auth/automation/reset" && request.method === "DELETE") {
      const user = getSessionUser(request);
      if (!user) {
        sendJson(response, 401, { ok: false, authenticated: false, error: "Authentication required." });
        return true;
      }

      sendJson(response, 200, {
        ok: true,
        authenticated: true,
        deleted: deleteAutomationEvents(user.id),
      });
      return true;
    }


    if (url.pathname === "/api/bizzibuddi/auth/expenses" && request.method === "GET") {
      const user = getSessionUser(request);
      if (!user) {
        sendJson(response, 401, { ok: false, authenticated: false, error: "Authentication required." });
        return true;
      }

      sendJson(response, 200, {
        ok: true,
        authenticated: true,
        expenses: getExpenses(user.id),
      });
      return true;
    }

    if (url.pathname === "/api/bizzibuddi/auth/expenses" && request.method === "POST") {
      const user = getSessionUser(request);
      if (!user) {
        sendJson(response, 401, { ok: false, authenticated: false, error: "Authentication required." });
        return true;
      }

      const payload = await readJsonBody(request);
      sendJson(response, 201, {
        ok: true,
        authenticated: true,
        expense: createExpense(user.id, payload),
      });
      return true;
    }

    if (url.pathname.startsWith("/api/bizzibuddi/auth/expenses/")) {
      const expenseId = decodeURIComponent(
        url.pathname.slice("/api/bizzibuddi/auth/expenses/".length)
      ).replace(/\/$/, "").trim();

      if (!expenseId || expenseId.includes("/")) {
        sendJson(response, 404, { ok: false, error: "Expense not found." });
        return true;
      }

      const user = getSessionUser(request);
      if (!user) {
        sendJson(response, 401, { ok: false, authenticated: false, error: "Authentication required." });
        return true;
      }

      if (request.method === "PUT") {
        const payload = await readJsonBody(request);
        const expense = updateExpense(user.id, expenseId, payload);
        if (!expense) {
          sendJson(response, 404, { ok: false, error: "Expense not found." });
          return true;
        }

        sendJson(response, 200, {
          ok: true,
          authenticated: true,
          expense,
        });
        return true;
      }

      if (request.method === "DELETE") {
        const expense = deleteExpense(user.id, expenseId);
        if (!expense) {
          sendJson(response, 404, { ok: false, error: "Expense not found." });
          return true;
        }

        sendJson(response, 200, {
          ok: true,
          authenticated: true,
          deleted: true,
          expenseId,
        });
        return true;
      }
    }

    if (url.pathname.startsWith("/api/bizzibuddi/auth/invoices/") &&
        url.pathname.endsWith("/supplementary") &&
        request.method === "POST") {
      const invoiceId = decodeURIComponent(
        url.pathname.slice("/api/bizzibuddi/auth/invoices/".length, -"/supplementary".length)
      ).replace(/\/$/, "").trim();
      if (!invoiceId || invoiceId.includes("/")) {
        sendJson(response, 404, { ok: false, error: "Invoice not found." });
        return true;
      }
      const user = getSessionUser(request);
      if (!user) {
        sendJson(response, 401, { ok: false, authenticated: false, error: "Authentication required." });
        return true;
      }
      const payload = await readJsonBody(request);
      const invoice = createSupplementaryInvoice(user.id, invoiceId, payload);
      if (!invoice) {
        sendJson(response, 404, { ok: false, error: "Invoice not found." });
        return true;
      }
      sendJson(response, 201, { ok: true, authenticated: true, invoice });
      return true;
    }

    if (url.pathname.startsWith("/api/bizzibuddi/auth/invoices/") &&
        !url.pathname.endsWith("/issue") &&
        !url.pathname.endsWith("/payments") &&
        !url.pathname.includes("/payments/") &&
        ["PUT", "DELETE"].includes(request.method)) {
      const invoiceId = decodeURIComponent(url.pathname.slice("/api/bizzibuddi/auth/invoices/".length)).replace(/\/$/, "").trim();
      if (!invoiceId || invoiceId.includes("/")) { sendJson(response, 404, { ok: false, error: "Invoice not found." }); return true; }
      const user = getSessionUser(request);
      if (!user) { sendJson(response, 401, { ok: false, authenticated: false, error: "Authentication required." }); return true; }
      if (request.method === "PUT") {
        const payload = await readJsonBody(request);
        const invoice = updateInvoice(user.id, invoiceId, payload);
        if (!invoice) { sendJson(response, 404, { ok: false, error: "Invoice not found." }); return true; }
        sendJson(response, 200, { ok: true, authenticated: true, invoice });
        return true;
      }
      const deleted = deleteInvoice(user.id, invoiceId);
      if (!deleted) { sendJson(response, 404, { ok: false, error: "Invoice not found." }); return true; }
      sendJson(response, 200, { ok: true, authenticated: true, deleted: true, invoiceId });
      return true;
    }

    if (url.pathname === "/api/bizzibuddi/auth/invoices" && request.method === "GET") {
      const user = getSessionUser(request);
      if (!user) {
        sendJson(response, 401, { ok: false, authenticated: false, error: "Authentication required." });
        return true;
      }
      sendJson(response, 200, {
        ok: true,
        authenticated: true,
        invoices: getInvoices(user.id).map(toInvoice),
      });
      return true;
    }

    if (url.pathname.startsWith("/api/bizzibuddi/auth/invoices/") &&
        url.pathname.endsWith("/issue") &&
        request.method === "POST") {
      const invoiceId = decodeURIComponent(
        url.pathname.slice("/api/bizzibuddi/auth/invoices/".length, -"/issue".length)
      ).replace(/\/$/, "").trim();

      if (!invoiceId || invoiceId.includes("/")) {
        sendJson(response, 404, { ok: false, error: "Invoice not found." });
        return true;
      }

      const user = getSessionUser(request);
      if (!user) {
        sendJson(response, 401, { ok: false, authenticated: false, error: "Authentication required." });
        return true;
      }

      const invoice = issueInvoice(user.id, invoiceId);
      if (!invoice) {
        sendJson(response, 404, { ok: false, error: "Invoice not found." });
        return true;
      }

      sendJson(response, 200, {
        ok: true,
        authenticated: true,
        invoice,
      });
      return true;
    }

    if (url.pathname === "/api/bizzibuddi/auth/invoices" && request.method === "POST") {
      const user = getSessionUser(request);
      if (!user) {
        sendJson(response, 401, { ok: false, authenticated: false, error: "Authentication required." });
        return true;
      }
      const payload = await readJsonBody(request);
      sendJson(response, 201, {
        ok: true,
        authenticated: true,
        invoice: createInvoice(user.id, payload),
      });
      return true;
    }

    if (url.pathname.startsWith("/api/bizzibuddi/auth/payments/") &&
        request.method === "PUT") {
      const paymentId = decodeURIComponent(
        url.pathname.slice("/api/bizzibuddi/auth/payments/".length)
      ).replace(/\/$/, "").trim();

      if (!paymentId || paymentId.includes("/")) {
        sendJson(response, 404, { ok: false, error: "Payment not found." });
        return true;
      }

      const user = getSessionUser(request);
      if (!user) {
        sendJson(response, 401, { ok: false, authenticated: false, error: "Authentication required." });
        return true;
      }

      const payment = getDatabase()
        .prepare(
          `SELECT invoice_id
           FROM bizzibuddi_payments
           WHERE id = ? AND user_id = ?`
        )
        .get(paymentId, user.id);

      if (!payment) {
        sendJson(response, 404, { ok: false, error: "Payment not found." });
        return true;
      }

      const payload = await readJsonBody(request);
      const invoice = updateInvoicePayment(user.id, payment.invoice_id, paymentId, payload);

      if (!invoice) {
        sendJson(response, 404, { ok: false, error: "Payment not found." });
        return true;
      }

      sendJson(response, 200, {
        ok: true,
        authenticated: true,
        invoice,
      });
      return true;
    }

    if (url.pathname.startsWith("/api/bizzibuddi/auth/payments/") &&
        request.method === "DELETE") {
      const paymentId = decodeURIComponent(
        url.pathname.slice("/api/bizzibuddi/auth/payments/".length)
      ).replace(/\/$/, "").trim();

      if (!paymentId || paymentId.includes("/")) {
        sendJson(response, 404, { ok: false, error: "Payment not found." });
        return true;
      }

      const user = getSessionUser(request);
      if (!user) {
        sendJson(response, 401, { ok: false, authenticated: false, error: "Authentication required." });
        return true;
      }

      const invoice = deleteInvoicePayment(user.id, paymentId);

      if (!invoice) {
        sendJson(response, 404, { ok: false, error: "Payment not found." });
        return true;
      }

      sendJson(response, 200, {
        ok: true,
        authenticated: true,
        invoice,
      });
      return true;
    }

    if (url.pathname.startsWith("/api/bizzibuddi/auth/invoices/") &&
        url.pathname.includes("/payments/") &&
        request.method === "DELETE") {
      const paymentsPrefix = "/api/bizzibuddi/auth/invoices/";
      const paymentRoute = url.pathname.slice(paymentsPrefix.length);
      const [rawInvoiceId, paymentsSegment, rawPaymentId, extra] = paymentRoute.split("/");

      const invoiceId = decodeURIComponent(rawInvoiceId || "").trim();
      const paymentId = decodeURIComponent(rawPaymentId || "").trim();

      if (!invoiceId || paymentsSegment !== "payments" || !paymentId || extra || invoiceId.includes("/") || paymentId.includes("/")) {
        sendJson(response, 404, { ok: false, error: "Payment not found." });
        return true;
      }

      const user = getSessionUser(request);
      if (!user) {
        sendJson(response, 401, { ok: false, authenticated: false, error: "Authentication required." });
        return true;
      }

      const invoice = deleteInvoicePayment(user.id, paymentId);

      if (!invoice) {
        sendJson(response, 404, { ok: false, error: "Payment not found." });
        return true;
      }

      sendJson(response, 200, {
        ok: true,
        authenticated: true,
        invoice,
      });
      return true;
    }

    if (url.pathname.startsWith("/api/bizzibuddi/auth/invoices/") &&
        url.pathname.includes("/payments/") &&
        request.method === "PUT") {
      const paymentsPrefix = "/api/bizzibuddi/auth/invoices/";
      const paymentRoute = url.pathname.slice(paymentsPrefix.length);
      const [rawInvoiceId, paymentsSegment, rawPaymentId, extra] = paymentRoute.split("/");

      const invoiceId = decodeURIComponent(rawInvoiceId || "").trim();
      const paymentId = decodeURIComponent(rawPaymentId || "").trim();

      if (!invoiceId || paymentsSegment !== "payments" || !paymentId || extra || invoiceId.includes("/") || paymentId.includes("/")) {
        sendJson(response, 404, { ok: false, error: "Payment not found." });
        return true;
      }

      const user = getSessionUser(request);
      if (!user) {
        sendJson(response, 401, { ok: false, authenticated: false, error: "Authentication required." });
        return true;
      }

      const payload = await readJsonBody(request);
      const invoice = updateInvoicePayment(user.id, invoiceId, paymentId, payload);

      if (!invoice) {
        sendJson(response, 404, { ok: false, error: "Payment not found." });
        return true;
      }

      sendJson(response, 200, {
        ok: true,
        authenticated: true,
        invoice,
      });
      return true;
    }

    if (url.pathname.startsWith("/api/bizzibuddi/auth/invoices/") &&
        url.pathname.endsWith("/payments") &&
        request.method === "GET") {
      const invoiceId = decodeURIComponent(
        url.pathname.slice("/api/bizzibuddi/auth/invoices/".length, -"/payments".length)
      ).replace(/\/$/, "").trim();

      if (!invoiceId || invoiceId.includes("/")) {
        sendJson(response, 404, { ok: false, error: "Invoice not found." });
        return true;
      }

      const user = getSessionUser(request);
      if (!user) {
        sendJson(response, 401, { ok: false, authenticated: false, error: "Authentication required." });
        return true;
      }

      const invoice = getDatabase()
        .prepare(
          `SELECT id
           FROM bizzibuddi_invoices
           WHERE id = ? AND user_id = ?`
        )
        .get(invoiceId, user.id);

      if (!invoice) {
        sendJson(response, 404, { ok: false, error: "Invoice not found." });
        return true;
      }

      sendJson(response, 200, {
        ok: true,
        authenticated: true,
        payments: getInvoicePayments(user.id, invoiceId),
      });
      return true;
    }

    if (url.pathname.startsWith("/api/bizzibuddi/auth/invoices/") &&
        url.pathname.endsWith("/payments") &&
        request.method === "POST") {
      const invoiceId = decodeURIComponent(
        url.pathname.slice("/api/bizzibuddi/auth/invoices/".length, -"/payments".length)
      ).replace(/\/$/, "").trim();

      if (!invoiceId || invoiceId.includes("/")) {
        sendJson(response, 404, { ok: false, error: "Invoice not found." });
        return true;
      }

      const user = getSessionUser(request);
      if (!user) {
        sendJson(response, 401, { ok: false, authenticated: false, error: "Authentication required." });
        return true;
      }

      const payload = await readJsonBody(request);
      const invoice = recordInvoicePayment(user.id, invoiceId, payload);
      if (!invoice) {
        sendJson(response, 404, { ok: false, error: "Invoice not found." });
        return true;
      }

      sendJson(response, 200, {
        ok: true,
        authenticated: true,
        invoice,
      });
      return true;
    }

    if (url.pathname.startsWith("/api/bizzibuddi/auth/payments/") &&
        request.method === "DELETE") {
      const paymentId = decodeURIComponent(
        url.pathname.slice("/api/bizzibuddi/auth/payments/".length)
      ).replace(/\/$/, "").trim();

      if (!paymentId || paymentId.includes("/")) {
        sendJson(response, 404, { ok: false, error: "Payment not found." });
        return true;
      }

      const user = getSessionUser(request);
      if (!user) {
        sendJson(response, 401, { ok: false, authenticated: false, error: "Authentication required." });
        return true;
      }

      const invoice = deleteInvoicePayment(user.id, paymentId);

      if (!invoice) {
        sendJson(response, 404, { ok: false, error: "Payment not found." });
        return true;
      }

      sendJson(response, 200, {
        ok: true,
        authenticated: true,
        deleted: true,
        paymentId,
        invoice,
      });
      return true;
    }

    if (url.pathname === "/api/bizzibuddi/auth/calendar" && request.method === "GET") {
      const user = getSessionUser(request);
      if (!user) {
        sendJson(response, 401, { ok: false, authenticated: false, error: "Authentication required." });
        return true;
      }
      sendJson(response, 200, { ok: true, authenticated: true, calendar: getCalendar(user.id).map(toCalendarEntry) });
      return true;
    }

    if (url.pathname === "/api/bizzibuddi/auth/calendar" && request.method === "POST") {
      const user = getSessionUser(request);
      if (!user) {
        sendJson(response, 401, { ok: false, authenticated: false, error: "Authentication required." });
        return true;
      }
      const payload = await readJsonBody(request);
      sendJson(response, 201, {
        ok: true,
        authenticated: true,
        appointment: createCalendarEntry(user.id, payload),
      });
      return true;
    }

    if (url.pathname.startsWith("/api/bizzibuddi/auth/calendar/")) {
      const entryId = decodeURIComponent(url.pathname.slice("/api/bizzibuddi/auth/calendar/".length)).trim();

      if (!entryId || entryId.includes("/")) {
        sendJson(response, 404, { ok: false, error: "Appointment not found." });
        return true;
      }

      const user = getSessionUser(request);
      if (!user) {
        sendJson(response, 401, { ok: false, authenticated: false, error: "Authentication required." });
        return true;
      }

      if (request.method === "PUT") {
        const payload = await readJsonBody(request);
        const appointment = updateCalendarEntry(user.id, entryId, payload);
        if (!appointment) {
          sendJson(response, 404, { ok: false, error: "Appointment not found." });
          return true;
        }
        sendJson(response, 200, { ok: true, authenticated: true, appointment });
        return true;
      }

      if (request.method === "DELETE") {
        const deleted = deleteCalendarEntry(user.id, entryId);
        if (!deleted) {
          sendJson(response, 404, { ok: false, error: "Appointment not found." });
          return true;
        }
        sendJson(response, 200, { ok: true, authenticated: true, deleted: true, appointmentId: entryId });
        return true;
      }
    }

    if (url.pathname === "/api/bizzibuddi/auth/job-payments" && request.method === "GET") {
      const user = getSessionUser(request);
      if (!user) {
        sendJson(response, 401, { ok: false, authenticated: false, error: "Authentication required." });
        return true;
      }

      sendJson(response, 200, {
        ok: true,
        authenticated: true,
        payments: getJobPayments(user.id),
      });
      return true;
    }

    if (url.pathname.startsWith("/api/bizzibuddi/auth/jobs/") &&
        url.pathname.includes("/payments")) {
      const paymentsPrefix = "/api/bizzibuddi/auth/jobs/";
      const paymentRoute = url.pathname.slice(paymentsPrefix.length).replace(/\/$/, "");
      const [rawJobId, paymentsSegment, rawPaymentId, extra] = paymentRoute.split("/");
      const jobId = decodeURIComponent(rawJobId || "").trim();
      const paymentId = decodeURIComponent(rawPaymentId || "").trim();

      if (!jobId || paymentsSegment !== "payments" || extra || jobId.includes("/") || paymentId.includes("/")) {
        sendJson(response, 404, { ok: false, error: "Job payment not found." });
        return true;
      }

      const user = getSessionUser(request);
      if (!user) {
        sendJson(response, 401, { ok: false, authenticated: false, error: "Authentication required." });
        return true;
      }

      const job = getJobPaymentJob(user.id, jobId);
      if (!job) {
        sendJson(response, 404, { ok: false, error: "Job not found." });
        return true;
      }

      if (!paymentId && request.method === "GET") {
        sendJson(response, 200, {
          ok: true,
          authenticated: true,
          payments: getJobPayments(user.id, jobId),
        });
        return true;
      }

      if (!paymentId && request.method === "POST") {
        const payload = await readJsonBody(request);
        const payment = recordJobPayment(user.id, jobId, payload);
        if (!payment) {
          sendJson(response, 404, { ok: false, error: "Job not found." });
          return true;
        }
        sendJson(response, 201, {
          ok: true,
          authenticated: true,
          payment,
        });
        return true;
      }

      if (paymentId && request.method === "PUT") {
        const payload = await readJsonBody(request);
        const payment = updateJobPayment(user.id, jobId, paymentId, payload);
        if (!payment) {
          sendJson(response, 404, { ok: false, error: "Job payment not found." });
          return true;
        }
        sendJson(response, 200, {
          ok: true,
          authenticated: true,
          payment,
        });
        return true;
      }

      if (paymentId && request.method === "DELETE") {
        const payment = deleteJobPayment(user.id, jobId, paymentId);
        if (!payment) {
          sendJson(response, 404, { ok: false, error: "Job payment not found." });
          return true;
        }
        sendJson(response, 200, {
          ok: true,
          authenticated: true,
          deleted: true,
          paymentId,
          jobId,
        });
        return true;
      }
    }

    if (url.pathname === "/api/bizzibuddi/auth/jobs" && request.method === "GET") {
      const user = getSessionUser(request);

      if (!user) {
        sendJson(response, 401, {
          ok: false,
          authenticated: false,
          error: "Authentication required.",
        });
        return true;
      }

      sendJson(response, 200, {
        ok: true,
        authenticated: true,
        jobs: getJobs(user.id).map(toJob),
      });
      return true;
    }

    if (url.pathname === "/api/bizzibuddi/auth/jobs" && request.method === "POST") {
      const user = getSessionUser(request);

      if (!user) {
        sendJson(response, 401, {
          ok: false,
          authenticated: false,
          error: "Authentication required.",
        });
        return true;
      }

      const payload = await readJsonBody(request);
      sendJson(response, 201, {
        ok: true,
        authenticated: true,
        job: createJob(user.id, payload),
      });
      return true;
    }


    const jobPhotoRoute = url.pathname.match(/^\/api\/bizzibuddi\/auth\/jobs\/([^/]+)\/photos(?:\/([^/]+)(?:\/(image))?)?$/);
    if (jobPhotoRoute && ["GET", "POST", "PUT", "DELETE"].includes(request.method)) {
      const jobId = decodeURIComponent(jobPhotoRoute[1] || "").trim();
      const photoId = decodeURIComponent(jobPhotoRoute[2] || "").trim();
      const imageAction = jobPhotoRoute[3] === "image";
      const user = getSessionUser(request);
      if (!user) {
        sendJson(response, 401, { ok: false, authenticated: false, error: "Authentication required." });
        return true;
      }
      const job = getDatabase().prepare(
        "SELECT id FROM bizzibuddi_jobs WHERE id = ? AND user_id = ?"
      ).get(jobId, user.id);
      if (!job) {
        sendJson(response, 404, { ok: false, error: "Job not found." });
        return true;
      }

      if (!photoId && request.method === "GET") {
        sendJson(response, 200, { ok: true, authenticated: true, photos: getJobPhotoRows(user.id, jobId) });
        return true;
      }

      if (!photoId && request.method === "POST") {
        const category = String(url.searchParams.get("category") || "During").trim();
        const caption = String(url.searchParams.get("caption") || "").trim().slice(0, 500);
        if (!JOB_PHOTO_CATEGORIES.includes(category)) throw new Error("Choose Before, During or After for the photo category.");
        const buffer = await readJobPhotoBody(request);
        const detected = detectJobPhotoType(buffer);
        if (!detected) throw new Error("Upload a PNG, JPEG or WebP image.");
        const id = randomUUID();
        const storageName = randomUUID() + "." + detected.extension;
        const directory = jobPhotoDirectory(user.id, jobId);
        const destination = jobPhotoFilePath(user.id, jobId, storageName);
        const temporary = join(directory, "." + storageName + ".tmp");
        try {
          writeFileSync(temporary, buffer, { flag: "wx", mode: 0o600 });
          renameSync(temporary, destination);
          const now = new Date().toISOString();
          getDatabase().prepare(
            `INSERT INTO bizzibuddi_job_photos
             (id, user_id, job_id, category, caption, storage_name, content_type, file_size, created_at, updated_at)
             VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
          ).run(id, user.id, jobId, category, caption, storageName, detected.type, buffer.length, now, now);
        } catch (error) {
          try { unlinkSync(temporary); } catch {}
          try { unlinkSync(destination); } catch {}
          throw error;
        }
        sendJson(response, 201, { ok: true, authenticated: true, photos: getJobPhotoRows(user.id, jobId) });
        return true;
      }

      if (!photoId || (imageAction && request.method !== "GET") || (!imageAction && request.method === "GET")) {
        sendJson(response, 404, { ok: false, error: "Job photo not found." });
        return true;
      }
      const photo = getDatabase().prepare(
        `SELECT id, storage_name, content_type
         FROM bizzibuddi_job_photos
         WHERE id = ? AND job_id = ? AND user_id = ?`
      ).get(photoId, jobId, user.id);
      if (!photo) {
        sendJson(response, 404, { ok: false, error: "Job photo not found." });
        return true;
      }
      if (imageAction) {
        const filePath = jobPhotoFilePath(user.id, jobId, photo.storage_name);
        if (!existsSync(filePath)) {
          sendJson(response, 404, { ok: false, error: "The stored job photo could not be found." });
          return true;
        }
        sendJobPhoto(response, readFileSync(filePath), photo.content_type);
        return true;
      }
      if (request.method === "PUT") {
        const payload = await readJsonBody(request);
        const category = String(payload?.category || "").trim();
        const caption = String(payload?.caption ?? "").trim();
        if (!JOB_PHOTO_CATEGORIES.includes(category)) throw new Error("Choose Before, During or After for the photo category.");
        if (caption.length > 500) throw new Error("Photo captions must be 500 characters or fewer.");
        getDatabase().prepare(
          "UPDATE bizzibuddi_job_photos SET category = ?, caption = ?, updated_at = ? WHERE id = ? AND job_id = ? AND user_id = ?"
        ).run(category, caption, new Date().toISOString(), photoId, jobId, user.id);
        sendJson(response, 200, { ok: true, authenticated: true, photos: getJobPhotoRows(user.id, jobId) });
        return true;
      }
      if (request.method === "DELETE") {
        getDatabase().prepare(
          "DELETE FROM bizzibuddi_job_photos WHERE id = ? AND job_id = ? AND user_id = ?"
        ).run(photoId, jobId, user.id);
        try { unlinkSync(jobPhotoFilePath(user.id, jobId, photo.storage_name)); } catch {}
        sendJson(response, 200, { ok: true, authenticated: true, deleted: true, photos: getJobPhotoRows(user.id, jobId) });
        return true;
      }
    }

    if (url.pathname.startsWith("/api/bizzibuddi/auth/jobs/") && request.method === "GET") {
      const user = getSessionUser(request);
      if (!user) {
        sendJson(response, 401, { ok: false, authenticated: false, error: "Authentication required." });
        return true;
      }

      const jobId = decodeURIComponent(
        url.pathname.slice("/api/bizzibuddi/auth/jobs/".length)
      ).trim();

      if (!jobId || jobId.includes("/")) {
        sendJson(response, 404, { ok: false, error: "Job not found." });
        return true;
      }

      const timeline = getJobTimeline(user.id, jobId);

      if (!timeline) {
        sendJson(response, 404, { ok: false, error: "Job not found." });
        return true;
      }

      sendJson(response, 200, {
        ok: true,
        authenticated: true,
        timeline,
      });
      return true;
    }

    if (url.pathname.startsWith("/api/bizzibuddi/auth/jobs/")) {
      const jobId = decodeURIComponent(
        url.pathname.slice("/api/bizzibuddi/auth/jobs/".length)
      ).trim();

      if (!jobId || jobId.includes("/")) {
        sendJson(response, 404, { ok: false, error: "Job not found." });
        return true;
      }

      const user = getSessionUser(request);

      if (!user) {
        sendJson(response, 401, {
          ok: false,
          authenticated: false,
          error: "Authentication required.",
        });
        return true;
      }

      if (request.method === "PUT") {
        const payload = await readJsonBody(request);
        const job = updateJob(user.id, jobId, payload);

        if (!job) {
          sendJson(response, 404, {
            ok: false,
            error: "Job not found.",
          });
          return true;
        }

        sendJson(response, 200, {
          ok: true,
          authenticated: true,
          job,
        });
        return true;
      }

      if (request.method === "DELETE") {
        const deleted = deleteJob(user.id, jobId);

        if (!deleted) {
          sendJson(response, 404, {
            ok: false,
            error: "Job not found.",
          });
          return true;
        }

        sendJson(response, 200, {
          ok: true,
          authenticated: true,
          deleted: true,
          jobId,
        });
        return true;
      }
    }

    if (url.pathname === "/api/bizzibuddi/auth/people" && request.method === "GET") {
      const user = getSessionUser(request);

      if (!user) {
        sendJson(response, 401, {
          ok: false,
          authenticated: false,
          error: "Authentication required.",
        });
        return true;
      }

      sendJson(response, 200, {
        ok: true,
        authenticated: true,
        people: getPeople(user.id).map(toPerson),
      });
      return true;
    }

    if (url.pathname === "/api/bizzibuddi/auth/people" && request.method === "POST") {
      const user = getSessionUser(request);

      if (!user) {
        sendJson(response, 401, {
          ok: false,
          authenticated: false,
          error: "Authentication required.",
        });
        return true;
      }

      const payload = await readJsonBody(request);
      sendJson(response, 201, {
        ok: true,
        authenticated: true,
        person: createPerson(user.id, payload),
      });
      return true;
    }

    if (url.pathname.match(/^\/api\/bizzibuddi\/auth\/people\/[^/]+$/)) {
      const match = url.pathname.match(/^\/api\/bizzibuddi\/auth\/people\/([^/]+)$/);
      const personId = decodeURIComponent(match[1]).trim();

      if (!personId || personId.includes("/")) {
        sendJson(response, 404, { ok: false, error: "Person not found." });
        return true;
      }

      const user = getSessionUser(request);

      if (!user) {
        sendJson(response, 401, {
          ok: false,
          authenticated: false,
          error: "Authentication required.",
        });
        return true;
      }

      if (request.method === "PUT") {
        const payload = await readJsonBody(request);
        const person = updatePerson(user.id, personId, payload);

        if (!person) {
          sendJson(response, 404, {
            ok: false,
            error: "Person not found.",
          });
          return true;
        }

        sendJson(response, 200, {
          ok: true,
          authenticated: true,
          person,
        });
        return true;
      }

      if (request.method === "DELETE") {
        const deleted = deletePerson(user.id, personId);

        if (!deleted) {
          sendJson(response, 404, {
            ok: false,
            error: "Person not found.",
          });
          return true;
        }

        sendJson(response, 200, {
          ok: true,
          authenticated: true,
          deleted: true,
          personId,
        });
        return true;
      }
    }

    if (url.pathname.match(/^\/api\/bizzibuddi\/auth\/people\/[^/]+\/measurements$/)) {
      const match = url.pathname.match(/^\/api\/bizzibuddi\/auth\/people\/([^/]+)\/measurements$/);
      const personId = decodeURIComponent(match[1]).trim();
      const user = getSessionUser(request);

      if (!user) {
        sendJson(response, 401, { ok: false, authenticated: false, error: "Authentication required." });
        return true;
      }

      if (request.method === "GET") {
        const measurements = getMeasurements(user.id, personId);
        if (measurements === null) {
          sendJson(response, 404, { ok: false, error: "Person not found." });
          return true;
        }
        sendJson(response, 200, { ok: true, authenticated: true, measurements });
        return true;
      }

      if (request.method === "POST") {
        const payload = await readJsonBody(request);
        const measurement = createMeasurement(user.id, personId, payload);
        if (!measurement) {
          sendJson(response, 404, { ok: false, error: "Person not found." });
          return true;
        }
        sendJson(response, 201, { ok: true, authenticated: true, measurement });
        return true;
      }
    }

    if (url.pathname === "/api/bizzibuddi/auth/business-logo" && ["GET", "PUT", "DELETE"].includes(request.method)) {
      const user = getSessionUser(request);
      if (!user) {
        sendJson(response, 401, { ok: false, authenticated: false, error: "Authentication required." });
        return true;
      }

      const logoPath = businessLogoFilePath(user.id);
      if (request.method === "GET") {
        if (!existsSync(logoPath)) {
          sendJson(response, 404, { ok: false, error: "No business logo has been uploaded." });
          return true;
        }
        const image = readFileSync(logoPath);
        const contentType = detectBusinessLogoType(image);
        if (!contentType) {
          unlinkSync(logoPath);
          sendJson(response, 404, { ok: false, error: "The stored business logo is invalid." });
          return true;
        }
        sendBusinessLogo(response, image, contentType);
        return true;
      }

      if (request.method === "DELETE") {
        if (existsSync(logoPath)) unlinkSync(logoPath);
        sendJson(response, 200, { ok: true, removed: true });
        return true;
      }

      const image = await readBusinessLogoBody(request);
      const contentType = detectBusinessLogoType(image);
      if (!contentType) {
        sendJson(response, 400, { ok: false, error: "Please upload a valid PNG, JPG or WebP image." });
        return true;
      }
      const temporaryPath = `${logoPath}.${randomUUID()}.tmp`;
      try {
        writeFileSync(temporaryPath, image, { flag: "wx" });
        renameSync(temporaryPath, logoPath);
      } catch (error) {
        if (existsSync(temporaryPath)) unlinkSync(temporaryPath);
        throw error;
      }
      sendJson(response, 200, { ok: true, uploaded: true });
      return true;
    }

    if (url.pathname === "/api/bizzibuddi/auth/business-profile" && (request.method === "GET" || request.method === "PUT")) {
      const user = getSessionUser(request);
      if (!user) {
        sendJson(response, 401, { ok: false, authenticated: false, error: "Authentication required." });
        return true;
      }

      if (request.method === "GET") {
        const account = toAccount(user);
        sendJson(response, 200, {
          ok: true,
          authenticated: true,
          profile: {
            business: account.business,
            businessPhone: account.businessPhone,
            businessEmail: account.businessEmail,
            businessAddress: account.businessAddress,
            businessWebsite: account.businessWebsite,
            paymentBankAccountName: account.paymentBankAccountName,
            paymentBankBsb: account.paymentBankBsb,
            paymentBankAccountNumber: account.paymentBankAccountNumber,
            paymentPayId: account.paymentPayId,
            paymentInstructions: account.paymentInstructions,
            acceptedPaymentMethods: account.acceptedPaymentMethods,
            businessType: account.businessType,
            terminology: account.terminology,
            defaultHourlyRate: account.defaultHourlyRate,
            defaultChargeOutHourlyRate: account.defaultChargeOutHourlyRate,
            taxRegistered: account.taxRegistered,
            taxLabel: account.taxLabel,
            taxRate: account.taxRate,
            taxRegistrationNumber: account.taxRegistrationNumber,
            accentColor: account.accentColor,
            appearanceMode: account.appearanceMode,
            statusColours: account.statusColours,
            industries: Object.entries(BIZZI_BUDDI_INDUSTRY_TEMPLATES).map(([key, template]) => ({
              key, name: template.name, description: template.description,
            })),
          },
        });
        return true;
      }

      const payload = await readJsonBody(request);
      const account = updateAccount(user.id, payload);
      sendJson(response, 200, { ok: true, authenticated: true, account });
      return true;
    }

    if (url.pathname === "/api/bizzibuddi/auth/documents/refresh-business-profile" && request.method === "POST") {
      const user = getSessionUser(request);
      if (!user) {
        sendJson(response, 401, { ok: false, authenticated: false, error: "Authentication required." });
        return true;
      }
      const result = refreshDocumentBusinessDetails(user.id);
      sendJson(response, 200, { ok: true, authenticated: true, result });
      return true;
    }

    if (url.pathname === "/api/bizzibuddi/auth/custom-fields" && request.method === "GET") {
      const user = getSessionUser(request);
      if (!user) {
        sendJson(response, 401, { ok: false, authenticated: false, error: "Authentication required." });
        return true;
      }
      const entityType = String(url.searchParams.get("entity") || "").trim().toLowerCase();
      sendJson(response, 200, {
        ok: true,
        authenticated: true,
        fieldTypes: BIZZI_BUDDI_FIELD_TYPES,
        fields: getCustomFieldDefinitions(user.id, entityType),
      });
      return true;
    }

    if (url.pathname === "/api/bizzibuddi/auth/custom-fields" && request.method === "PUT") {
      const user = getSessionUser(request);
      if (!user) {
        sendJson(response, 401, { ok: false, authenticated: false, error: "Authentication required." });
        return true;
      }
      const payload = await readJsonBody(request);
      if (!Array.isArray(payload?.fields)) {
        sendJson(response, 400, { ok: false, error: "Custom fields must be supplied as an array." });
        return true;
      }
      replaceCustomFieldDefinitions(user.id, payload.fields);
      sendJson(response, 200, { ok: true, authenticated: true, fields: getCustomFieldDefinitions(user.id) });
      return true;
    }

    if (url.pathname.match(/^\/api\/bizzibuddi\/auth\/custom-fields\/values\/[^/]+\/[^/]+$/) && (request.method === "GET" || request.method === "PUT")) {
      const match = url.pathname.match(/^\/api\/bizzibuddi\/auth\/custom-fields\/values\/([^/]+)\/([^/]+)$/);
      const entityType = decodeURIComponent(match[1]).trim().toLowerCase();
      const entityId = decodeURIComponent(match[2]).trim();
      const user = getSessionUser(request);
      if (!user) {
        sendJson(response, 401, { ok: false, authenticated: false, error: "Authentication required." });
        return true;
      }
      if (!["person", "job", "appointment", "invoice"].includes(entityType) || !entityId) {
        sendJson(response, 400, { ok: false, error: "Invalid custom-field target." });
        return true;
      }
      if (request.method === "GET") {
        sendJson(response, 200, { ok: true, authenticated: true, values: getCustomFieldValues(user.id, entityType, entityId) });
        return true;
      }
      const payload = await readJsonBody(request);
      sendJson(response, 200, { ok: true, authenticated: true, values: saveCustomFieldValues(user.id, entityType, entityId, payload?.values) });
      return true;
    }

    if (url.pathname === "/api/bizzibuddi/auth/reset" && request.method === "DELETE") {
      const user = getSessionUser(request);

      if (!user) {
        sendJson(response, 401, {
          ok: false,
          authenticated: false,
          error: "Authentication required.",
        });
        return true;
      }

      const payload = await readJsonBody(request);

      if (String(payload?.confirmation || "").trim() !== "START FRESH") {
        sendJson(response, 400, {
          ok: false,
          error: 'Confirmation required. Type "START FRESH" to permanently clear this BizziBuddi business data.',
        });
        return true;
      }

      const result = await resetBizziBuddiBusinessData(user.id);

      sendJson(response, 200, {
        ok: true,
        authenticated: true,
        reset: true,
        backupPath: result.backupPath,
        deleted: result.deleted,
      });
      return true;
    }

    if (url.pathname === "/api/bizzibuddi/auth/me" && request.method === "GET") {
      const user = getSessionUser(request);

      if (!user) {
        sendJson(response, 401, {
          ok: false,
          authenticated: false,
        });
        return true;
      }

      sendJson(response, 200, {
        ok: true,
        authenticated: true,
        account: toAccount(user),
      });
      return true;
    }

    if (url.pathname === "/api/bizzibuddi/auth/account" && request.method === "PUT") {
      const user = getSessionUser(request);

      if (!user) {
        sendJson(response, 401, {
          ok: false,
          authenticated: false,
          error: "Authentication required.",
        });
        return true;
      }

      const payload = await readJsonBody(request);
      sendJson(response, 200, {
        ok: true,
        authenticated: true,
        account: updateAccount(user.id, payload),
      });
      return true;
    }

    if (url.pathname === "/api/bizzibuddi/auth/logout" && request.method === "POST") {
      revokeSession(request);

      sendJson(
        response,
        200,
        { ok: true },
        { "Set-Cookie": createLogoutCookie(request) }
      );
      return true;
    }

    if (url.pathname === "/api/bizzibuddi/auth/quotes" && ["GET", "POST"].includes(request.method)) {
      const user = getSessionUser(request);
      if (!user) { sendJson(response, 401, { ok: false, authenticated: false, error: "Authentication required." }); return true; }
      if (request.method === "GET") {
        sendJson(response, 200, { ok: true, authenticated: true, quotes: getBizziBuddiQuotes(user.id, { personId: url.searchParams.get("clientId") || url.searchParams.get("personId"), jobId: url.searchParams.get("jobId") }) });
        return true;
      }
      const payload = await readJsonBody(request);
      const quote = saveBizziBuddiQuote(user.id, payload);
      sendJson(response, 201, { ok: true, authenticated: true, quote });
      return true;
    }

    if (url.pathname.startsWith("/api/bizzibuddi/auth/quotes/")) {
      const user = getSessionUser(request);
      if (!user) { sendJson(response, 401, { ok: false, authenticated: false, error: "Authentication required." }); return true; }
      const quoteId = decodeURIComponent(url.pathname.slice("/api/bizzibuddi/auth/quotes/".length)).trim();
      if (!quoteId || quoteId.includes("/")) { sendJson(response, 404, { ok: false, error: "Quote not found." }); return true; }
      if (request.method === "PUT") {
        const payload = await readJsonBody(request);
        const quote = saveBizziBuddiQuote(user.id, payload, quoteId);
        if (!quote) { sendJson(response, 404, { ok: false, error: "Quote not found." }); return true; }
        sendJson(response, 200, { ok: true, authenticated: true, quote });
        return true;
      }
      if (request.method === "DELETE") {
        if (!deleteBizziBuddiQuote(user.id, quoteId)) { sendJson(response, 404, { ok: false, error: "Quote not found." }); return true; }
        sendJson(response, 200, { ok: true, authenticated: true, deleted: true });
        return true;
      }
      sendJson(response, 405, { ok: false, error: "Method not allowed." });
      return true;
    }

    sendJson(response, 404, { ok: false, error: "Not found." });
    return true;
  } catch (error) {
    console.error("BizziBuddi authentication request failed:", error);
    const status = url.pathname.startsWith(
      "/api/bizzibuddi/auth/backup-schedules"
    )
      ? (
          /SQLITE|database|constraint|locked|I\/O|no such table|FOREIGN KEY|UNIQUE constraint/i.test(
            error instanceof Error ? error.message : ""
          )
            ? 500
            : 400
        )
      : /already exists|Username|email address|full name|Password|Business name|Invoice amount|Expense|Job price|invoice|payment|Payment|refund|Refund|Template|template task|production template|START FRESH|confirmation|business data|logo must be|job photo|job photos|photo category|photo captions|PNG, JPEG|10 MB|image to upload/.test(
          error instanceof Error ? error.message : ""
        )
        ? 400
        : 500;

    sendJson(response, status, {
      ok: false,
      error: error instanceof Error ? error.message : "Authentication request failed.",
    });
    return true;
  }
}

export function startBizziBuddiBackupScheduler() {
  const cloudSettings = [
    process.env.GCS_BUCKET,
    process.env.GCS_SERVICE_ACCOUNT_JSON_BASE64,
    process.env.BIZZIBUDDI_BACKUP_ENCRYPTION_KEY_BASE64,
  ];

  const configuredSettings = cloudSettings.filter(
    (value) => String(value || "").trim()
  ).length;

  if (configuredSettings === 0) {
    if (process.env.NODE_ENV === "production") {
      throw new Error(
        "Google Cloud backup configuration is required in production."
      );
    }

    console.warn(
      "[backup-scheduler] Cloud backup configuration is absent. Scheduled backups are disabled in this environment."
    );

    return;
  }

  const uploadBackup = createGoogleCloudBackupUploader({
    backupDirectory: BACKUP_DIR,
  });

  const deleteCloudBackup = createGoogleCloudBackupDeleter();

  startBackupScheduler(getDatabase(), {
    dbPath: DB_PATH,
    dataDirectory: DATA_DIR,
    backupDirectory: BACKUP_DIR,
    uploadBackup,
    deleteCloudBackup,
  });

  console.log(
    "[backup-scheduler] Encrypted Google Cloud backups are enabled."
  );
}

export async function stopBizziBuddiBackupScheduler() {
  await stopBackupScheduler();
}

export function closeBizziBuddiAuthDatabase() {
  if (!database) return;
  database.close();
  database = null;
}