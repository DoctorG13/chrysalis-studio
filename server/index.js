import { createServer } from "node:http";
import { cpSync, existsSync, mkdirSync, readdirSync, readFileSync, rmSync, statSync, unlinkSync, writeFileSync } from "node:fs";
import { basename, join, resolve } from "node:path";
import { createHash } from "node:crypto";
import { DatabaseSync, backup as sqliteBackup } from "node:sqlite";

const APP_VERSION = "0.0.0";
const MIN_NODE_MAJOR = 24;
const MIN_NODE_MINOR = 15;
const DEFAULT_PORT = 4174;
const MAX_REQUEST_BYTES = 2 * 1024 * 1024;

const DATA_DIR = resolve(
  process.env.CHRYSALIS_DATA_DIR || join(process.cwd(), "data")
);
const DB_PATH = join(DATA_DIR, "chrysalis.db");
const BACKUP_DIR = join(DATA_DIR, "backups");
const BACKUP_METADATA_PATH = join(BACKUP_DIR, "backup-metadata.json");

const MIGRATIONS = [
  {
    version: 1,
    name: "initial-business-data",
    sql: `
      CREATE TABLE IF NOT EXISTS app_metadata (
        key TEXT PRIMARY KEY,
        value TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS clients (
        id TEXT PRIMARY KEY,
        first_name TEXT NOT NULL DEFAULT '',
        last_name TEXT NOT NULL DEFAULT '',
        phone TEXT NOT NULL DEFAULT '',
        email TEXT NOT NULL DEFAULT '',
        notes TEXT NOT NULL DEFAULT '',
        status TEXT NOT NULL DEFAULT 'Active',
        created_at TEXT NOT NULL,
        modified_at TEXT NOT NULL,
        measurements_json TEXT NOT NULL DEFAULT '{}',
        preferences_json TEXT NOT NULL DEFAULT '{}',
        tags_json TEXT NOT NULL DEFAULT '[]',
        reminders_json TEXT NOT NULL DEFAULT '[]',
        custom_fields_json TEXT NOT NULL DEFAULT '{}',
        data_json TEXT NOT NULL DEFAULT '{}'
      );

      CREATE TABLE IF NOT EXISTS jobs (
        id TEXT PRIMARY KEY,
        client_id TEXT NOT NULL,
        reference TEXT NOT NULL DEFAULT '',
        name TEXT NOT NULL DEFAULT '',
        due_date TEXT,
        priority TEXT NOT NULL DEFAULT 'Normal',
        status TEXT NOT NULL DEFAULT 'Quote',
        description TEXT NOT NULL DEFAULT '',
        price REAL NOT NULL DEFAULT 0,
        deposit REAL NOT NULL DEFAULT 0,
        garment_type TEXT NOT NULL DEFAULT '',
        created_at TEXT NOT NULL,
        modified_at TEXT NOT NULL,
        data_json TEXT NOT NULL DEFAULT '{}',
        FOREIGN KEY (client_id) REFERENCES clients(id) ON DELETE CASCADE
      );

      CREATE TABLE IF NOT EXISTS appointments (
        id TEXT PRIMARY KEY,
        client_id TEXT NOT NULL,
        job_id TEXT,
        type TEXT NOT NULL DEFAULT 'Consultation',
        date TEXT NOT NULL DEFAULT '',
        time TEXT NOT NULL DEFAULT '',
        duration INTEGER NOT NULL DEFAULT 60,
        location TEXT NOT NULL DEFAULT '',
        status TEXT NOT NULL DEFAULT 'Scheduled',
        notes TEXT NOT NULL DEFAULT '',
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL,
        data_json TEXT NOT NULL DEFAULT '{}',
        FOREIGN KEY (client_id) REFERENCES clients(id) ON DELETE CASCADE,
        FOREIGN KEY (job_id) REFERENCES jobs(id) ON DELETE CASCADE
      );

      CREATE TABLE IF NOT EXISTS payments (
        id TEXT PRIMARY KEY,
        client_id TEXT NOT NULL,
        job_id TEXT,
        amount REAL NOT NULL DEFAULT 0,
        date TEXT NOT NULL DEFAULT '',
        method TEXT NOT NULL DEFAULT '',
        description TEXT NOT NULL DEFAULT 'Payment',
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL,
        data_json TEXT NOT NULL DEFAULT '{}',
        FOREIGN KEY (client_id) REFERENCES clients(id) ON DELETE CASCADE,
        FOREIGN KEY (job_id) REFERENCES jobs(id) ON DELETE CASCADE
      );

      CREATE TABLE IF NOT EXISTS fittings (
        id TEXT PRIMARY KEY,
        client_id TEXT NOT NULL,
        job_id TEXT,
        title TEXT NOT NULL DEFAULT '',
        date TEXT NOT NULL DEFAULT '',
        time TEXT NOT NULL DEFAULT '',
        status TEXT NOT NULL DEFAULT 'Scheduled',
        notes TEXT NOT NULL DEFAULT '',
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL,
        data_json TEXT NOT NULL DEFAULT '{}',
        FOREIGN KEY (client_id) REFERENCES clients(id) ON DELETE CASCADE,
        FOREIGN KEY (job_id) REFERENCES jobs(id) ON DELETE CASCADE
      );

      CREATE TABLE IF NOT EXISTS assets (
        id TEXT PRIMARY KEY,
        client_id TEXT NOT NULL,
        job_id TEXT,
        kind TEXT NOT NULL DEFAULT 'photo',
        caption TEXT NOT NULL DEFAULT '',
        date TEXT NOT NULL DEFAULT '',
        url TEXT NOT NULL DEFAULT '',
        file_path TEXT NOT NULL DEFAULT '',
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL,
        data_json TEXT NOT NULL DEFAULT '{}',
        FOREIGN KEY (client_id) REFERENCES clients(id) ON DELETE CASCADE,
        FOREIGN KEY (job_id) REFERENCES jobs(id) ON DELETE CASCADE
      );

      CREATE TABLE IF NOT EXISTS measurements (
        id TEXT PRIMARY KEY,
        client_id TEXT NOT NULL,
        job_id TEXT,
        data_json TEXT NOT NULL DEFAULT '{}',
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL,
        FOREIGN KEY (client_id) REFERENCES clients(id) ON DELETE CASCADE,
        FOREIGN KEY (job_id) REFERENCES jobs(id) ON DELETE CASCADE
      );

      CREATE TABLE IF NOT EXISTS timeline_events (
        id TEXT PRIMARY KEY,
        client_id TEXT NOT NULL,
        job_id TEXT,
        type TEXT NOT NULL DEFAULT 'note',
        title TEXT NOT NULL DEFAULT '',
        description TEXT NOT NULL DEFAULT '',
        date TEXT NOT NULL,
        data_json TEXT NOT NULL DEFAULT '{}',
        FOREIGN KEY (client_id) REFERENCES clients(id) ON DELETE CASCADE,
        FOREIGN KEY (job_id) REFERENCES jobs(id) ON DELETE CASCADE
      );

      CREATE TABLE IF NOT EXISTS invoices (
        id TEXT PRIMARY KEY,
        client_id TEXT NOT NULL,
        job_id TEXT,
        number TEXT NOT NULL DEFAULT '',
        amount REAL NOT NULL DEFAULT 0,
        status TEXT NOT NULL DEFAULT 'Draft',
        issue_date TEXT NOT NULL DEFAULT '',
        due_date TEXT NOT NULL DEFAULT '',
        data_json TEXT NOT NULL DEFAULT '{}',
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL,
        FOREIGN KEY (client_id) REFERENCES clients(id) ON DELETE CASCADE,
        FOREIGN KEY (job_id) REFERENCES jobs(id) ON DELETE CASCADE
      );

      CREATE INDEX IF NOT EXISTS idx_jobs_client_id ON jobs(client_id);
      CREATE INDEX IF NOT EXISTS idx_jobs_due_date ON jobs(due_date);
      CREATE INDEX IF NOT EXISTS idx_appointments_client_id ON appointments(client_id);
      CREATE INDEX IF NOT EXISTS idx_appointments_job_id ON appointments(job_id);
      CREATE INDEX IF NOT EXISTS idx_appointments_date ON appointments(date);
      CREATE INDEX IF NOT EXISTS idx_payments_job_id ON payments(job_id);
      CREATE INDEX IF NOT EXISTS idx_fittings_job_id ON fittings(job_id);
      CREATE INDEX IF NOT EXISTS idx_assets_job_id ON assets(job_id);
      CREATE INDEX IF NOT EXISTS idx_measurements_client_id ON measurements(client_id);
      CREATE INDEX IF NOT EXISTS idx_timeline_client_id ON timeline_events(client_id);
      CREATE INDEX IF NOT EXISTS idx_timeline_job_id ON timeline_events(job_id);
      CREATE INDEX IF NOT EXISTS idx_invoices_job_id ON invoices(job_id);

      INSERT OR REPLACE INTO app_metadata (key, value)
        VALUES ('schema_name', 'chrysalis-business-data');
    `,
  },
  {
    version: 2,
    name: "application-settings",
    sql: `
      CREATE TABLE IF NOT EXISTS settings (
        key TEXT PRIMARY KEY,
        value TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );
    `,
  },
  {
    version: 3,
    name: "quotes-client-delete-safe",
    sql: `
      CREATE TABLE quotes_new (
        id TEXT PRIMARY KEY,
        client_id TEXT,
        job_id TEXT,
        number TEXT NOT NULL,
        amount REAL NOT NULL DEFAULT 0,
        status TEXT NOT NULL DEFAULT 'Draft',
        issue_date TEXT NOT NULL,
        valid_until TEXT,
        data_json TEXT NOT NULL,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL,
        FOREIGN KEY (client_id)
          REFERENCES clients(id)
          ON DELETE SET NULL,
        FOREIGN KEY (job_id)
          REFERENCES jobs(id)
          ON DELETE SET NULL
      );

      INSERT INTO quotes_new (
        id,
        client_id,
        job_id,
        number,
        amount,
        status,
        issue_date,
        valid_until,
        data_json,
        created_at,
        updated_at
      )
      SELECT
        id,
        client_id,
        job_id,
        number,
        amount,
        status,
        issue_date,
        valid_until,
        data_json,
        created_at,
        updated_at
      FROM quotes;

      DROP TABLE quotes;

      ALTER TABLE quotes_new RENAME TO quotes;

      CREATE INDEX IF NOT EXISTS idx_quotes_client_id
        ON quotes(client_id);

      CREATE INDEX IF NOT EXISTS idx_quotes_job_id
        ON quotes(job_id);

      CREATE INDEX IF NOT EXISTS idx_quotes_issue_date
        ON quotes(issue_date);

      CREATE INDEX IF NOT EXISTS idx_quotes_number
        ON quotes(number);
    `,
  },
  {
    version: 4,
    name: "account-foundation",
    sql: `
      CREATE TABLE IF NOT EXISTS users (
        id TEXT PRIMARY KEY,
        email TEXT NOT NULL COLLATE NOCASE UNIQUE,
        display_name TEXT NOT NULL DEFAULT '',
        password_hash TEXT,
        status TEXT NOT NULL DEFAULT 'active',
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS workspaces (
        id TEXT PRIMARY KEY,
        name TEXT NOT NULL,
        slug TEXT NOT NULL COLLATE NOCASE UNIQUE,
        owner_user_id TEXT NOT NULL,
        subscription_plan TEXT NOT NULL DEFAULT 'free',
        subscription_status TEXT NOT NULL DEFAULT 'inactive',
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL,
        FOREIGN KEY (owner_user_id) REFERENCES users(id) ON DELETE RESTRICT
      );

      CREATE TABLE IF NOT EXISTS workspace_memberships (
        workspace_id TEXT NOT NULL,
        user_id TEXT NOT NULL,
        role TEXT NOT NULL DEFAULT 'member',
        status TEXT NOT NULL DEFAULT 'active',
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL,
        PRIMARY KEY (workspace_id, user_id),
        FOREIGN KEY (workspace_id) REFERENCES workspaces(id) ON DELETE CASCADE,
        FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
      );

      CREATE INDEX IF NOT EXISTS idx_users_status
        ON users(status);

      CREATE INDEX IF NOT EXISTS idx_workspaces_owner_user_id
        ON workspaces(owner_user_id);

      CREATE INDEX IF NOT EXISTS idx_workspaces_subscription
        ON workspaces(subscription_plan, subscription_status);

      CREATE INDEX IF NOT EXISTS idx_workspace_memberships_user_id
        ON workspace_memberships(user_id);

      CREATE INDEX IF NOT EXISTS idx_workspace_memberships_status
        ON workspace_memberships(status);
    `,
  },
  {
    version: 5,
    name: "bizzibuddi-account-usernames",
    sql: `
      ALTER TABLE users ADD COLUMN username TEXT COLLATE NOCASE;

      CREATE UNIQUE INDEX IF NOT EXISTS idx_users_username
        ON users(username)
        WHERE username IS NOT NULL AND username <> '';
    `,
  },
  {
    version: 6,
    name: "bizzibuddi-account-sessions",
    sql: `
      CREATE TABLE IF NOT EXISTS bizzibuddi_sessions (
        token_hash TEXT PRIMARY KEY,
        user_id TEXT NOT NULL,
        expires_at TEXT NOT NULL,
        created_at TEXT NOT NULL,
        FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
      );

      CREATE INDEX IF NOT EXISTS idx_bizzibuddi_sessions_user_id
        ON bizzibuddi_sessions(user_id);

      CREATE INDEX IF NOT EXISTS idx_bizzibuddi_sessions_expires_at
        ON bizzibuddi_sessions(expires_at);
    `,
  },
  {
    version: 7,
    name: "bizzibuddi-people",
    sql: `
      CREATE TABLE IF NOT EXISTS bizzibuddi_people (
        id TEXT PRIMARY KEY,
        user_id TEXT NOT NULL,
        name TEXT NOT NULL,
        email TEXT NOT NULL DEFAULT '',
        phone TEXT NOT NULL DEFAULT '',
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL,
        FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
      );

      CREATE INDEX IF NOT EXISTS idx_bizzibuddi_people_user_id
        ON bizzibuddi_people(user_id);

      CREATE INDEX IF NOT EXISTS idx_bizzibuddi_people_created_at
        ON bizzibuddi_people(created_at);
    `,
  },
  {
    version: 8,
    name: "bizzibuddi-jobs",
    sql: `
      CREATE TABLE IF NOT EXISTS bizzibuddi_jobs (
        id TEXT PRIMARY KEY,
        user_id TEXT NOT NULL,
        person_id TEXT,
        title TEXT NOT NULL,
        status TEXT NOT NULL DEFAULT 'New',
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL,
        FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE,
        FOREIGN KEY (person_id) REFERENCES bizzibuddi_people(id) ON DELETE SET NULL
      );

      CREATE INDEX IF NOT EXISTS idx_bizzibuddi_jobs_user_id
        ON bizzibuddi_jobs(user_id);

      CREATE INDEX IF NOT EXISTS idx_bizzibuddi_jobs_person_id
        ON bizzibuddi_jobs(person_id);

      CREATE INDEX IF NOT EXISTS idx_bizzibuddi_jobs_status
        ON bizzibuddi_jobs(status);

      CREATE INDEX IF NOT EXISTS idx_bizzibuddi_jobs_created_at
        ON bizzibuddi_jobs(created_at);
    `,
  },
  {
    version: 9,
    name: "bizzibuddi-calendar",
    sql: `
      CREATE TABLE IF NOT EXISTS bizzibuddi_calendar (
        id TEXT PRIMARY KEY,
        user_id TEXT NOT NULL,
        person_id TEXT,
        job_id TEXT,
        title TEXT NOT NULL,
        date TEXT NOT NULL,
        time TEXT NOT NULL,
        duration INTEGER NOT NULL DEFAULT 60,
        buffer INTEGER NOT NULL DEFAULT 0,
        status TEXT NOT NULL DEFAULT 'Booked',
        notes TEXT NOT NULL DEFAULT '',
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL,
        FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE,
        FOREIGN KEY (person_id) REFERENCES bizzibuddi_people(id) ON DELETE SET NULL,
        FOREIGN KEY (job_id) REFERENCES bizzibuddi_jobs(id) ON DELETE SET NULL
      );

      CREATE INDEX IF NOT EXISTS idx_bizzibuddi_calendar_user_id
        ON bizzibuddi_calendar(user_id);

      CREATE INDEX IF NOT EXISTS idx_bizzibuddi_calendar_person_id
        ON bizzibuddi_calendar(person_id);

      CREATE INDEX IF NOT EXISTS idx_bizzibuddi_calendar_job_id
        ON bizzibuddi_calendar(job_id);

      CREATE INDEX IF NOT EXISTS idx_bizzibuddi_calendar_date_time
        ON bizzibuddi_calendar(date, time);

      CREATE INDEX IF NOT EXISTS idx_bizzibuddi_calendar_status
        ON bizzibuddi_calendar(status);
    `,
  },
  {
    version: 10,
    name: "bizzibuddi-finance",
    sql: `
      CREATE TABLE IF NOT EXISTS bizzibuddi_invoices (
        id TEXT PRIMARY KEY,
        user_id TEXT NOT NULL,
        person_id TEXT,
        number TEXT NOT NULL,
        amount REAL NOT NULL DEFAULT 0,
        status TEXT NOT NULL DEFAULT 'Issued',
        issue_date TEXT NOT NULL,
        due_date TEXT NOT NULL,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL,
        FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE,
        FOREIGN KEY (person_id) REFERENCES bizzibuddi_people(id) ON DELETE SET NULL
      );

      CREATE TABLE IF NOT EXISTS bizzibuddi_payments (
        id TEXT PRIMARY KEY,
        user_id TEXT NOT NULL,
        invoice_id TEXT NOT NULL,
        amount REAL NOT NULL DEFAULT 0,
        date TEXT NOT NULL,
        method TEXT NOT NULL DEFAULT '',
        description TEXT NOT NULL DEFAULT 'Payment',
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL,
        FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE,
        FOREIGN KEY (invoice_id) REFERENCES bizzibuddi_invoices(id) ON DELETE CASCADE
      );

      CREATE INDEX IF NOT EXISTS idx_bizzibuddi_invoices_user_id ON bizzibuddi_invoices(user_id);
      CREATE INDEX IF NOT EXISTS idx_bizzibuddi_invoices_person_id ON bizzibuddi_invoices(person_id);
      CREATE INDEX IF NOT EXISTS idx_bizzibuddi_invoices_due_date ON bizzibuddi_invoices(due_date);
      CREATE INDEX IF NOT EXISTS idx_bizzibuddi_invoices_status ON bizzibuddi_invoices(status);
      CREATE INDEX IF NOT EXISTS idx_bizzibuddi_invoices_number ON bizzibuddi_invoices(number);
      CREATE INDEX IF NOT EXISTS idx_bizzibuddi_payments_user_id ON bizzibuddi_payments(user_id);
      CREATE INDEX IF NOT EXISTS idx_bizzibuddi_payments_invoice_id ON bizzibuddi_payments(invoice_id);
      CREATE INDEX IF NOT EXISTS idx_bizzibuddi_payments_date ON bizzibuddi_payments(date);
    `,
  },  {
    version: 11,
    name: "bizzibuddi-automation",
    sql: `
      CREATE TABLE IF NOT EXISTS bizzibuddi_automation_events (
        id TEXT PRIMARY KEY,
        user_id TEXT NOT NULL,
        type TEXT NOT NULL,
        title TEXT NOT NULL,
        detail TEXT NOT NULL DEFAULT '',
        source_key TEXT NOT NULL DEFAULT '',
        created_at TEXT NOT NULL,
        FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE,
        UNIQUE (user_id, source_key)
      );

      CREATE INDEX IF NOT EXISTS idx_bizzibuddi_automation_events_user_id
        ON bizzibuddi_automation_events(user_id);
      CREATE INDEX IF NOT EXISTS idx_bizzibuddi_automation_events_created_at
        ON bizzibuddi_automation_events(created_at);
      CREATE INDEX IF NOT EXISTS idx_bizzibuddi_automation_events_type
        ON bizzibuddi_automation_events(type);
    `,
  },
  {
    version: 13,
    name: "bizzibuddi-job-timeline",
    sql: `
      ALTER TABLE bizzibuddi_automation_events ADD COLUMN job_id TEXT;

      CREATE INDEX IF NOT EXISTS idx_bizzibuddi_automation_events_job_id
        ON bizzibuddi_automation_events(job_id);
    `,
  },
  {
    version: 12,
    name: "bizzibuddi-production",
    sql: `
      CREATE TABLE IF NOT EXISTS bizzibuddi_production (
        id TEXT PRIMARY KEY,
        user_id TEXT NOT NULL,
        job_id TEXT NOT NULL,
        job_title TEXT NOT NULL DEFAULT '',
        stage TEXT NOT NULL DEFAULT 'Not started',
        due_date TEXT NOT NULL DEFAULT '',
        notes TEXT NOT NULL DEFAULT '',
        tasks_json TEXT NOT NULL DEFAULT '[]',
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL,
        FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE,
        FOREIGN KEY (job_id) REFERENCES bizzibuddi_jobs(id) ON DELETE CASCADE,
        UNIQUE (user_id, job_id)
      );

      CREATE INDEX IF NOT EXISTS idx_bizzibuddi_production_user_id ON bizzibuddi_production(user_id);
      CREATE INDEX IF NOT EXISTS idx_bizzibuddi_production_job_id ON bizzibuddi_production(job_id);
      CREATE INDEX IF NOT EXISTS idx_bizzibuddi_production_stage ON bizzibuddi_production(stage);
      CREATE INDEX IF NOT EXISTS idx_bizzibuddi_production_due_date ON bizzibuddi_production(due_date);
      CREATE INDEX IF NOT EXISTS idx_bizzibuddi_production_updated_at ON bizzibuddi_production(updated_at);
    `,
  },
  {
    version: 14,
    name: "bizzibuddi-measurements",
    sql: `
      CREATE TABLE IF NOT EXISTS bizzibuddi_measurements (
        id TEXT PRIMARY KEY,
        user_id TEXT NOT NULL,
        person_id TEXT NOT NULL,
        label TEXT NOT NULL DEFAULT 'Measurement set',
        data_json TEXT NOT NULL DEFAULT '{}',
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL,
        FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE,
        FOREIGN KEY (person_id) REFERENCES bizzibuddi_people(id) ON DELETE CASCADE
      );

      CREATE INDEX IF NOT EXISTS idx_bizzibuddi_measurements_user_id
        ON bizzibuddi_measurements(user_id);
      CREATE INDEX IF NOT EXISTS idx_bizzibuddi_measurements_person_id
        ON bizzibuddi_measurements(person_id);
      CREATE INDEX IF NOT EXISTS idx_bizzibuddi_measurements_created_at
        ON bizzibuddi_measurements(created_at);
    `,
  },
  {
    version: 15,
    name: "bizzibuddi-production-task-templates",
    sql: `
      CREATE TABLE IF NOT EXISTS bizzibuddi_production_task_templates (
        id TEXT PRIMARY KEY,
        user_id TEXT NOT NULL,
        name TEXT NOT NULL,
        description TEXT NOT NULL DEFAULT '',
        tasks_json TEXT NOT NULL DEFAULT '[]',
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL,
        FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
      );

      CREATE INDEX IF NOT EXISTS idx_bizzibuddi_production_templates_user_id
        ON bizzibuddi_production_task_templates(user_id);

      CREATE INDEX IF NOT EXISTS idx_bizzibuddi_production_templates_updated_at
        ON bizzibuddi_production_task_templates(updated_at);
    `,
  },
  {
    version: 17,
    name: "bizzibuddi-job-dates-and-pricing",
    sql: `
      ALTER TABLE bizzibuddi_jobs ADD COLUMN due_date TEXT NOT NULL DEFAULT '';
      ALTER TABLE bizzibuddi_jobs ADD COLUMN price REAL NOT NULL DEFAULT 0;
    `,
  },
  {
    version: 18,
    name: "bizzibuddi-invoice-descriptions",
    sql: `
      ALTER TABLE bizzibuddi_invoices ADD COLUMN description TEXT NOT NULL DEFAULT '';
    `,
  },
  {
    version: 16,
    name: "bizzibuddi-production-time-tracking",
    sql: `
      CREATE TABLE IF NOT EXISTS bizzibuddi_production_time_entries (
        id TEXT PRIMARY KEY,
        user_id TEXT NOT NULL,
        job_id TEXT NOT NULL,
        job_title TEXT NOT NULL DEFAULT '',
        started_at TEXT NOT NULL,
        stopped_at TEXT,
        duration_seconds INTEGER NOT NULL DEFAULT 0,
        notes TEXT NOT NULL DEFAULT '',
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL,
        FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE,
        FOREIGN KEY (job_id) REFERENCES bizzibuddi_jobs(id) ON DELETE CASCADE
      );

      CREATE INDEX IF NOT EXISTS idx_bizzibuddi_production_time_user_id
        ON bizzibuddi_production_time_entries(user_id);

      CREATE INDEX IF NOT EXISTS idx_bizzibuddi_production_time_job_id
        ON bizzibuddi_production_time_entries(job_id);

      CREATE INDEX IF NOT EXISTS idx_bizzibuddi_production_time_started_at
        ON bizzibuddi_production_time_entries(started_at);

      CREATE UNIQUE INDEX IF NOT EXISTS idx_bizzibuddi_production_time_one_active
        ON bizzibuddi_production_time_entries(user_id)
        WHERE stopped_at IS NULL;
    `,
  },
  {
    version: 19,
    name: "bizzibuddi-expenses",
    sql: `
      CREATE TABLE IF NOT EXISTS bizzibuddi_expenses (
        id TEXT PRIMARY KEY,
        user_id TEXT NOT NULL,
        amount REAL NOT NULL DEFAULT 0,
        date TEXT NOT NULL,
        category TEXT NOT NULL DEFAULT 'Other',
        method TEXT NOT NULL DEFAULT 'Other',
        description TEXT NOT NULL DEFAULT '',
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL,
        FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
      );

      CREATE INDEX IF NOT EXISTS idx_bizzibuddi_expenses_user_id
        ON bizzibuddi_expenses(user_id);

      CREATE INDEX IF NOT EXISTS idx_bizzibuddi_expenses_date
        ON bizzibuddi_expenses(date);

      CREATE INDEX IF NOT EXISTS idx_bizzibuddi_expenses_category
        ON bizzibuddi_expenses(category);
    `,
  },
  {
    version: 21,
    name: "bizzibuddi-acceptance-data-fields",
    sql: `
      ALTER TABLE bizzibuddi_people ADD COLUMN client_since TEXT NOT NULL DEFAULT '';
      ALTER TABLE bizzibuddi_jobs ADD COLUMN description TEXT NOT NULL DEFAULT '';
    `,
  },
  {
    version: 20,
    name: "bizzibuddi-business-configuration",
    sql: `
      ALTER TABLE workspaces ADD COLUMN business_type TEXT NOT NULL DEFAULT 'general';
      ALTER TABLE workspaces ADD COLUMN terminology_json TEXT NOT NULL DEFAULT '{}';

      CREATE TABLE IF NOT EXISTS bizzibuddi_custom_field_definitions (
        id TEXT PRIMARY KEY,
        user_id TEXT NOT NULL,
        entity_type TEXT NOT NULL,
        name TEXT NOT NULL,
        field_key TEXT NOT NULL,
        field_type TEXT NOT NULL DEFAULT 'text',
        options_json TEXT NOT NULL DEFAULT '[]',
        unit TEXT NOT NULL DEFAULT '',
        required INTEGER NOT NULL DEFAULT 0,
        sort_order INTEGER NOT NULL DEFAULT 0,
        active INTEGER NOT NULL DEFAULT 1,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL,
        FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE,
        UNIQUE (user_id, entity_type, field_key)
      );

      CREATE INDEX IF NOT EXISTS idx_bizzibuddi_custom_fields_user
        ON bizzibuddi_custom_field_definitions(user_id, entity_type);

      CREATE TABLE IF NOT EXISTS bizzibuddi_custom_field_values (
        id TEXT PRIMARY KEY,
        user_id TEXT NOT NULL,
        definition_id TEXT NOT NULL,
        entity_type TEXT NOT NULL,
        entity_id TEXT NOT NULL,
        value_json TEXT NOT NULL DEFAULT 'null',
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL,
        FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE,
        FOREIGN KEY (definition_id) REFERENCES bizzibuddi_custom_field_definitions(id) ON DELETE CASCADE,
        UNIQUE (user_id, definition_id, entity_type, entity_id)
      );

      CREATE INDEX IF NOT EXISTS idx_bizzibuddi_custom_values_entity
        ON bizzibuddi_custom_field_values(user_id, entity_type, entity_id);
    `,
  },
  {
    version: 22,
    name: "invoice-payment-allocation",
    sql: `
      ALTER TABLE payments
        ADD COLUMN invoice_id TEXT REFERENCES invoices(id) ON DELETE RESTRICT;

      CREATE INDEX IF NOT EXISTS idx_payments_invoice_id
        ON payments(invoice_id);
    `,
  },
  {
    version: 23,
    name: "bizzibuddi-people-relationship-type",
    sql: `
      ALTER TABLE bizzibuddi_people
        ADD COLUMN relationship_type TEXT NOT NULL DEFAULT 'client';

      CREATE INDEX IF NOT EXISTS idx_bizzibuddi_people_relationship_type
        ON bizzibuddi_people(user_id, relationship_type);
    `,
  },
  {
    version: 24,
    name: "bizzibuddi-invoice-details",
    sql: `
      ALTER TABLE bizzibuddi_invoices ADD COLUMN job_id TEXT;
      ALTER TABLE bizzibuddi_invoices ADD COLUMN notes TEXT NOT NULL DEFAULT '';
      CREATE INDEX IF NOT EXISTS idx_bizzibuddi_invoices_job_id
        ON bizzibuddi_invoices(job_id);
    `,
  },
  {
    version: 25,
    name: "bizzibuddi-invoice-payment-types",
    sql: `
      ALTER TABLE bizzibuddi_payments
        ADD COLUMN payment_type TEXT NOT NULL DEFAULT 'Payment';

      CREATE INDEX IF NOT EXISTS idx_bizzibuddi_payments_type
        ON bizzibuddi_payments(payment_type);
    `,
  },
  {
    version: 26,
    name: "bizzibuddi-job-payments",
    sql: `
      CREATE TABLE IF NOT EXISTS bizzibuddi_job_payments (
        id TEXT PRIMARY KEY,
        user_id TEXT NOT NULL,
        job_id TEXT NOT NULL,
        amount REAL NOT NULL DEFAULT 0,
        payment_type TEXT NOT NULL DEFAULT 'Payment',
        date TEXT NOT NULL,
        method TEXT NOT NULL DEFAULT 'Other',
        description TEXT NOT NULL DEFAULT '',
        data_json TEXT NOT NULL DEFAULT '{}',
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL,
        FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE,
        FOREIGN KEY (job_id) REFERENCES bizzibuddi_jobs(id) ON DELETE RESTRICT
      );

      CREATE INDEX IF NOT EXISTS idx_bizzibuddi_job_payments_user_date
        ON bizzibuddi_job_payments(user_id, date);

      CREATE INDEX IF NOT EXISTS idx_bizzibuddi_job_payments_job_date
        ON bizzibuddi_job_payments(job_id, date);

      CREATE INDEX IF NOT EXISTS idx_bizzibuddi_job_payments_user_job
        ON bizzibuddi_job_payments(user_id, job_id);
    `,
  },
  {
    version: 27,
    name: "bizzibuddi-workspace-contact-details",
    sql: `
      ALTER TABLE workspaces ADD COLUMN business_phone TEXT NOT NULL DEFAULT '';
      ALTER TABLE workspaces ADD COLUMN business_email TEXT NOT NULL DEFAULT '';
      ALTER TABLE workspaces ADD COLUMN business_address TEXT NOT NULL DEFAULT '';
      ALTER TABLE workspaces ADD COLUMN business_website TEXT NOT NULL DEFAULT '';
    `,
  },
  {
    version: 28,
    name: "bizzibuddi-production-labour-costing",
    sql: `
      ALTER TABLE workspaces ADD COLUMN default_hourly_rate_cents INTEGER;
      ALTER TABLE bizzibuddi_jobs ADD COLUMN hourly_rate_cents INTEGER;
      ALTER TABLE bizzibuddi_production_time_entries ADD COLUMN hourly_rate_cents INTEGER;
      ALTER TABLE bizzibuddi_production_time_entries ADD COLUMN currency_code TEXT NOT NULL DEFAULT 'AUD';
    `,
  },
  {
    version: 29,
    name: "bizzibuddi-charge-out-and-tax-settings",
    sql: `
      ALTER TABLE workspaces ADD COLUMN default_charge_out_hourly_rate_cents INTEGER;
      ALTER TABLE workspaces ADD COLUMN tax_registered INTEGER NOT NULL DEFAULT 0;
      ALTER TABLE workspaces ADD COLUMN tax_label TEXT NOT NULL DEFAULT 'GST';
      ALTER TABLE workspaces ADD COLUMN tax_rate_basis_points INTEGER NOT NULL DEFAULT 0;
      ALTER TABLE workspaces ADD COLUMN tax_registration_number TEXT NOT NULL DEFAULT '';
      ALTER TABLE bizzibuddi_jobs ADD COLUMN charge_out_hourly_rate_cents INTEGER;
    `,
  },
  {
    version: 30,
    name: "bizzibuddi-account-scoped-quotes",
    sql: `
      CREATE TABLE IF NOT EXISTS bizzibuddi_quotes (
        id TEXT PRIMARY KEY,
        user_id TEXT NOT NULL,
        person_id TEXT,
        job_id TEXT,
        number TEXT NOT NULL,
        amount_cents INTEGER NOT NULL DEFAULT 0,
        status TEXT NOT NULL DEFAULT 'Draft',
        issue_date TEXT NOT NULL,
        valid_until TEXT NOT NULL DEFAULT '',
        data_json TEXT NOT NULL,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL,
        FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
      );
      CREATE INDEX IF NOT EXISTS idx_bizzibuddi_quotes_user_date
        ON bizzibuddi_quotes(user_id, issue_date DESC);
      CREATE INDEX IF NOT EXISTS idx_bizzibuddi_quotes_user_number
        ON bizzibuddi_quotes(user_id, number);
      CREATE INDEX IF NOT EXISTS idx_bizzibuddi_quotes_user_person
        ON bizzibuddi_quotes(user_id, person_id);
      CREATE INDEX IF NOT EXISTS idx_bizzibuddi_quotes_user_job
        ON bizzibuddi_quotes(user_id, job_id);
    `,
  },
  {
    version: 31,
    name: "bizzibuddi-invoice-line-items-and-supplements",
    sql: `
      ALTER TABLE bizzibuddi_invoices ADD COLUMN subtotal_cents INTEGER;
      ALTER TABLE bizzibuddi_invoices ADD COLUMN tax_label TEXT NOT NULL DEFAULT '';
      ALTER TABLE bizzibuddi_invoices ADD COLUMN tax_rate_basis_points INTEGER NOT NULL DEFAULT 0;
      ALTER TABLE bizzibuddi_invoices ADD COLUMN tax_amount_cents INTEGER NOT NULL DEFAULT 0;
      ALTER TABLE bizzibuddi_invoices ADD COLUMN parent_invoice_id TEXT
        REFERENCES bizzibuddi_invoices(id) ON DELETE RESTRICT;

      CREATE INDEX IF NOT EXISTS idx_bizzibuddi_invoices_parent
        ON bizzibuddi_invoices(user_id, parent_invoice_id);

      CREATE TABLE IF NOT EXISTS bizzibuddi_invoice_line_items (
        id TEXT PRIMARY KEY,
        user_id TEXT NOT NULL,
        invoice_id TEXT NOT NULL,
        sort_order INTEGER NOT NULL DEFAULT 0,
        description TEXT NOT NULL,
        quantity REAL NOT NULL DEFAULT 1,
        rate_cents INTEGER NOT NULL DEFAULT 0,
        line_total_cents INTEGER NOT NULL DEFAULT 0,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL,
        FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE,
        FOREIGN KEY (invoice_id) REFERENCES bizzibuddi_invoices(id) ON DELETE CASCADE
      );

      CREATE INDEX IF NOT EXISTS idx_bizzibuddi_invoice_items_invoice
        ON bizzibuddi_invoice_line_items(user_id, invoice_id, sort_order);
    `,
  },
  {
    version: 32,
    name: "bizzibuddi-document-payment-details",
    sql: `
      ALTER TABLE workspaces ADD COLUMN payment_bank_account_name TEXT NOT NULL DEFAULT '';
      ALTER TABLE workspaces ADD COLUMN payment_bank_bsb TEXT NOT NULL DEFAULT '';
      ALTER TABLE workspaces ADD COLUMN payment_bank_account_number TEXT NOT NULL DEFAULT '';
      ALTER TABLE workspaces ADD COLUMN payment_payid TEXT NOT NULL DEFAULT '';
      ALTER TABLE workspaces ADD COLUMN payment_instructions TEXT NOT NULL DEFAULT '';

      ALTER TABLE bizzibuddi_invoices ADD COLUMN payment_details_json TEXT NOT NULL DEFAULT '{}';
    `,
  },
  {
    version: 33,
    name: "bizzibuddi-payment-methods-and-invoice-terms",
    sql: `
      ALTER TABLE workspaces ADD COLUMN payment_methods_json TEXT NOT NULL DEFAULT '["Bank transfer"]';
      ALTER TABLE bizzibuddi_invoices ADD COLUMN payment_terms_mode TEXT NOT NULL DEFAULT 'days';
      ALTER TABLE bizzibuddi_invoices ADD COLUMN payment_terms_days INTEGER NOT NULL DEFAULT 7;
    `,
  },
  {
    version: 34,
    name: "bizzibuddi-invoice-print-column-preferences",
    sql: `
      ALTER TABLE bizzibuddi_invoices ADD COLUMN show_quantity INTEGER NOT NULL DEFAULT 0;
      ALTER TABLE bizzibuddi_invoices ADD COLUMN show_rate INTEGER NOT NULL DEFAULT 0;
    `,
  },
  {
    version: 35,
    name: "bizzibuddi-invoice-business-identity-snapshots",
    sql: `
      ALTER TABLE bizzibuddi_invoices ADD COLUMN business_details_json TEXT NOT NULL DEFAULT '{}';
    `,
  },
  {
    version: 36,
    name: "bizzibuddi-document-business-profile-history",
    sql: `
      CREATE TABLE IF NOT EXISTS bizzibuddi_document_profile_history (
        id TEXT PRIMARY KEY,
        user_id TEXT NOT NULL,
        document_type TEXT NOT NULL CHECK (document_type IN ('invoice', 'quote')),
        document_id TEXT NOT NULL,
        document_number TEXT NOT NULL DEFAULT '',
        document_status TEXT NOT NULL DEFAULT '',
        previous_business_details_json TEXT NOT NULL DEFAULT '{}',
        previous_payment_details_json TEXT NOT NULL DEFAULT '{}',
        captured_at TEXT NOT NULL,
        FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
      );
      CREATE INDEX IF NOT EXISTS idx_bizzibuddi_document_profile_history_user_document
        ON bizzibuddi_document_profile_history(user_id, document_type, document_id, captured_at);
    `,
  },

  {
    version: 37,
    name: "bizzibuddi-job-photos",
    sql: `
      CREATE TABLE IF NOT EXISTS bizzibuddi_job_photos (
        id TEXT PRIMARY KEY,
        user_id TEXT NOT NULL,
        job_id TEXT NOT NULL,
        category TEXT NOT NULL CHECK (category IN ('Before', 'During', 'After')),
        caption TEXT NOT NULL DEFAULT '',
        storage_name TEXT NOT NULL UNIQUE,
        content_type TEXT NOT NULL,
        file_size INTEGER NOT NULL,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL,
        FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE,
        FOREIGN KEY (job_id) REFERENCES bizzibuddi_jobs(id) ON DELETE CASCADE
      );
      CREATE INDEX IF NOT EXISTS idx_bizzibuddi_job_photos_user_job
        ON bizzibuddi_job_photos(user_id, job_id, category, created_at);
    `,
  },
  {
    version: 38,
    name: "bizzibuddi-invoice-recorded-labour-links",
    sql: `
      ALTER TABLE bizzibuddi_invoice_line_items ADD COLUMN time_entry_id TEXT;
      ALTER TABLE bizzibuddi_invoice_line_items ADD COLUMN source_type TEXT;
      CREATE UNIQUE INDEX IF NOT EXISTS idx_bizzibuddi_invoice_time_entry_once
        ON bizzibuddi_invoice_line_items(user_id, time_entry_id)
        WHERE time_entry_id IS NOT NULL;
    `,
  },
  {
    version: 39,
    name: "bizzibuddi-workspace-appearance-preferences",
    sql: `
      ALTER TABLE workspaces ADD COLUMN accent_color TEXT NOT NULL DEFAULT '#2563EB';
      ALTER TABLE workspaces ADD COLUMN appearance_mode TEXT NOT NULL DEFAULT 'dark';
    `,
  },
  {
    version: 40,
    name: "bizzibuddi-workspace-status-colour-preferences",
    sql: `
      ALTER TABLE workspaces ADD COLUMN status_colours_json TEXT NOT NULL DEFAULT '{}';
    `,
  },
  {
    version: 41,
    name: "bizzibuddi-automated-backup-scheduling",
    sql: `
      CREATE TABLE IF NOT EXISTS bizzibuddi_backup_schedules (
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

      CREATE TABLE IF NOT EXISTS bizzibuddi_backup_executions (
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

      CREATE TABLE IF NOT EXISTS bizzibuddi_backup_scheduler_lease (
        id INTEGER PRIMARY KEY CHECK (id = 1),
        owner_token TEXT,
        expires_at TEXT,
        updated_at TEXT NOT NULL
            );
    `,
  },
  {
    version: 42,
    name: "bizzibuddi-backup-retention-tracking",
    sql: `
      ALTER TABLE bizzibuddi_backup_executions
        ADD COLUMN retention_status TEXT NOT NULL DEFAULT 'active'
          CHECK (retention_status IN (
            'active',
            'cloud_deleted',
            'deleted',
            'failed'
          ));

      ALTER TABLE bizzibuddi_backup_executions
        ADD COLUMN retention_attempted_at TEXT;

      ALTER TABLE bizzibuddi_backup_executions
        ADD COLUMN retention_error TEXT;

      ALTER TABLE bizzibuddi_backup_executions
        ADD COLUMN backup_deleted_at TEXT;

      CREATE INDEX IF NOT EXISTS idx_bizzibuddi_backup_executions_retention
        ON bizzibuddi_backup_executions(
          user_id,
          retention_status,
          completed_at
        );
        `,
  },
  {
    version: 43,
    name: "bizzibuddi-backup-execution-retention-days",
    sql: `
      ALTER TABLE bizzibuddi_backup_executions
        ADD COLUMN retention_days INTEGER;

      UPDATE bizzibuddi_backup_executions
      SET retention_days = (
        SELECT retention_days
        FROM bizzibuddi_backup_schedules
        WHERE bizzibuddi_backup_schedules.id =
          bizzibuddi_backup_executions.schedule_id
          AND bizzibuddi_backup_schedules.user_id =
          bizzibuddi_backup_executions.user_id
      );
    `,
  },
  {
    version: 44,
    name: "bizzibuddi-backup-schedule-soft-delete",
    sql: `
      ALTER TABLE bizzibuddi_backup_schedules
        ADD COLUMN deleted_at TEXT;

      CREATE INDEX IF NOT EXISTS idx_bizzibuddi_backup_schedules_active
        ON bizzibuddi_backup_schedules(
          user_id,
          enabled,
          status,
          next_run_at
        )
        WHERE deleted_at IS NULL;
    `,
  },
];

function assertSupportedNode() {
  const major = Number(process.versions.node.split(".")[0]);
  const minor = Number(process.versions.node.split(".")[1]);

  if (
    major < MIN_NODE_MAJOR ||
    (major === MIN_NODE_MAJOR && minor < MIN_NODE_MINOR)
  ) {
    throw new Error(
      `Chrysalis requires Node.js ${MIN_NODE_MAJOR}.${MIN_NODE_MINOR}.0 or newer. ` +
        `Current version: ${process.versions.node}.`
    );
  }
}

function ensureDataDirectories() {
  mkdirSync(DATA_DIR, { recursive: true });
  mkdirSync(BACKUP_DIR, { recursive: true });
}

function openDatabase() {
  ensureDataDirectories();

  const database = new DatabaseSync(DB_PATH, {
    timeout: 5000,
    enableForeignKeyConstraints: true,
  });

  database.exec(`
    PRAGMA foreign_keys = ON;
    PRAGMA journal_mode = WAL;
    PRAGMA synchronous = NORMAL;
  `);

  return database;
}

function ensureMigrationTable(database) {
  database.exec(`
    CREATE TABLE IF NOT EXISTS schema_migrations (
      version INTEGER PRIMARY KEY,
      name TEXT NOT NULL,
      checksum TEXT NOT NULL,
      applied_at TEXT NOT NULL
    );
  `);
}

function checksumForMigration(migration) {
  return createHash("sha256")
    .update(`${migration.version}:${migration.name}:${migration.sql}`)
    .digest("hex");
}

function photoBackupPath(databaseBackupPath) {
  return join(BACKUP_DIR, `${basename(databaseBackupPath, ".db")}.job-photos`);
}

function backupJobPhotos(databaseBackupPath) {
  const source = join(DATA_DIR, "job-photos");
  const destination = photoBackupPath(databaseBackupPath);

  rmSync(destination, { recursive: true, force: true });

  if (existsSync(source)) {
    cpSync(source, destination, { recursive: true, force: true });
  } else {
    mkdirSync(destination, { recursive: true });
  }
}

function restoreJobPhotos(databaseBackupPath) {
  const source = photoBackupPath(databaseBackupPath);
  if (!existsSync(source)) return false;

  const destination = join(DATA_DIR, "job-photos");
  rmSync(destination, { recursive: true, force: true });
  mkdirSync(DATA_DIR, { recursive: true });
  cpSync(source, destination, { recursive: true, force: true });
  return true;
}

async function backupDatabase(database, reason = "manual", name = "", backupType = "manual") {
  ensureDataDirectories();

  if (!existsSync(DB_PATH)) return null;

  const safeReason = String(reason)
    .replace(/[^a-z0-9_-]+/gi, "-")
    .replace(/^-+|-+$/g, "") || "backup";

  const timestamp = new Date().toISOString().replace(/[:.]/g, "-");
  const destination = join(
    BACKUP_DIR,
    `chrysalis-${timestamp}-${safeReason}.db`
  );

  await sqliteBackup(database, destination);
  backupJobPhotos(destination);

  const metadata = readBackupMetadata();
  const versions = Object.values(metadata)
    .map((entry) => Number(entry?.version))
    .filter((version) => Number.isInteger(version) && version > 0);
  const nextVersion =
    versions.length > 0
      ? Math.max(...versions) + 1
      : readdirSync(BACKUP_DIR, { withFileTypes: true }).filter(
          (entry) =>
            entry.isFile() &&
            entry.name.startsWith("chrysalis-") &&
            entry.name.endsWith(".db")
        ).length;

  const cleanedName = String(name || "").trim();

  metadata[basename(destination)] = {
    ...(metadata[basename(destination)] || {}),
    version: nextVersion,
    ...(cleanedName ? { name: cleanedName } : {}),
    backupType,
  };
  writeBackupMetadata(metadata);

  return destination;
}

function readBackupMetadata() {
  ensureDataDirectories();

  if (!existsSync(BACKUP_METADATA_PATH)) {
    return {};
  }

  try {
    const parsed = JSON.parse(
      readFileSync(BACKUP_METADATA_PATH, "utf8")
    );

    return parsed && typeof parsed === "object" ? parsed : {};
  } catch (error) {
    console.error("Unable to read backup metadata.", error);
    return {};
  }
}

function writeBackupMetadata(metadata) {
  ensureDataDirectories();
  writeFileSync(
    BACKUP_METADATA_PATH,
    JSON.stringify(metadata, null, 2),
    "utf8"
  );
}

function getBackupHistory() {
  ensureDataDirectories();
  const metadata = readBackupMetadata();

  const backups = readdirSync(BACKUP_DIR, { withFileTypes: true })
    .filter(
      (entry) =>
        entry.isFile() &&
        entry.name.startsWith("chrysalis-") &&
        entry.name.endsWith(".db")
    )
    .map((entry) => {
      const fullPath = join(BACKUP_DIR, entry.name);
      const stats = statSync(fullPath);
      const saved = metadata[entry.name] || {};

      return {
        id: entry.name,
        createdAt: stats.birthtime.toISOString(),
        modifiedAt: stats.mtime.toISOString(),
        size: stats.size,
        name: typeof saved.name === "string" ? saved.name : "",
        backupType: saved.backupType === "safety" ? "safety" : "manual",
        versionNumber: Number.isInteger(Number(saved.version))
          ? Number(saved.version)
          : null,
      };
    })
    .sort(
      (a, b) =>
        new Date(b.createdAt || b.modifiedAt).getTime() -
        new Date(a.createdAt || a.modifiedAt).getTime()
    );

  const missingVersions = backups.some(
    (backup) => !Number.isInteger(backup.versionNumber) || backup.versionNumber <= 0
  );

  if (missingVersions) {
    const existingVersions = backups
      .map((backup) => backup.versionNumber)
      .filter((version) => Number.isInteger(version) && version > 0);

    if (existingVersions.length === 0) {
      backups.forEach((backup, index) => {
        backup.versionNumber = backups.length - index;
      });
    } else {
      let nextVersion = Math.max(...existingVersions) + 1;
      backups.forEach((backup) => {
        if (!Number.isInteger(backup.versionNumber) || backup.versionNumber <= 0) {
          backup.versionNumber = nextVersion;
          nextVersion += 1;
        }
      });
    }

    for (const backup of backups) {
      metadata[backup.id] = {
        ...(metadata[backup.id] || {}),
        version: backup.versionNumber,
      };
    }

    writeBackupMetadata(metadata);
  }

  return backups.map((backup) => ({
    ...backup,
    version: `Version ${String(backup.versionNumber).padStart(3, "0")}`,
    label:
      backup.name ||
      `Version ${String(backup.versionNumber).padStart(3, "0")}`,
  }));
}

function renameBackup(id, name) {
  const filename = basename(String(id || ""));
  getBackupById(filename);

  const cleanedName = String(name || "").trim();

  if (cleanedName.length > 80) {
    throw new Error("Backup name must be 80 characters or fewer.");
  }

  const metadata = readBackupMetadata();

  if (cleanedName) {
    metadata[filename] = {
      ...(metadata[filename] || {}),
      name: cleanedName,
    };
  } else {
    delete metadata[filename];
  }

  writeBackupMetadata(metadata);

  return getBackupHistory().find((backup) => backup.id === filename);
}

function deleteBackup(id) {
  const filename = basename(String(id || ""));
  const backupPath = getBackupById(filename);

  unlinkSync(backupPath);
  rmSync(photoBackupPath(backupPath), { recursive: true, force: true });

  const metadata = readBackupMetadata();
  delete metadata[filename];
  writeBackupMetadata(metadata);

  return getBackupHistory();
}

function getBackupById(id) {
  const filename = basename(String(id || ""));

  if (
    !filename ||
    filename !== String(id || "") ||
    !filename.startsWith("chrysalis-") ||
    !filename.endsWith(".db")
  ) {
    const error = new Error("Invalid backup version.");
    error.statusCode = 400;
    throw error;
  }

  const fullPath = join(BACKUP_DIR, filename);

  if (!existsSync(fullPath)) {
    const error = new Error("That backup version could not be found.");
    error.statusCode = 404;
    throw error;
  }

  return fullPath;
}

function restoreDatabase(database, backupPath) {
  const source = new DatabaseSync(backupPath, {
    timeout: 5000,
    readOnly: true,
    enableForeignKeyConstraints: false,
  });

  try {
    const tables = source
      .prepare(
        `SELECT name FROM sqlite_master
         WHERE type = 'table'
           AND name NOT LIKE 'sqlite_%'
         ORDER BY name`
      )
      .all()
      .map((row) => row.name);

    database.exec("PRAGMA foreign_keys = OFF;");
    database.exec("BEGIN IMMEDIATE");

    try {
      for (const table of tables) {
        const safeTable = `"${String(table).replace(/"/g, '""')}"`;
        database.exec(`DELETE FROM ${safeTable}`);
      }

      for (const table of tables) {
        const safeTable = `"${String(table).replace(/"/g, '""')}"`;

        const columns = source
          .prepare(`PRAGMA table_info(${safeTable})`)
          .all()
          .map((column) => column.name);

        if (!columns.length) continue;

        const safeColumns = columns
          .map(
            (column) =>
              `"${String(column).replace(/"/g, '""')}"`
          )
          .join(", ");

        const placeholders = columns
          .map(() => "?")
          .join(", ");

        const rows = source
          .prepare(`SELECT ${safeColumns} FROM ${safeTable}`)
          .all();

        const statement = database.prepare(
          `INSERT INTO ${safeTable} (${safeColumns})
           VALUES (${placeholders})`
        );

        for (const row of rows) {
          statement.run(
            ...columns.map((column) => row[column])
          );
        }
      }

      database.exec("COMMIT");
    } catch (error) {
      database.exec("ROLLBACK");
      throw error;
    } finally {
      database.exec("PRAGMA foreign_keys = ON;");
    }
  } finally {
    source.close();
  }
}

async function runMigrations(database) {
  ensureMigrationTable(database);

  const appliedRows = database
    .prepare(
      "SELECT version, name, checksum FROM schema_migrations ORDER BY version"
    )
    .all();

  const applied = new Map(appliedRows.map((row) => [row.version, row]));

  for (const migration of MIGRATIONS) {
    const expectedChecksum = checksumForMigration(migration);
    const existing = applied.get(migration.version);

    if (existing) {
      if (existing.checksum !== expectedChecksum) {
        throw new Error(
          `Migration ${migration.version} (${migration.name}) has changed after it was applied. ` +
            "Create a new migration instead of modifying an existing one."
        );
      }
      continue;
    }

    if (existsSync(DB_PATH)) {
      await backupDatabase(database, `before-migration-${migration.version}`);
    }

    const appliedAt = new Date().toISOString();
    database.exec("BEGIN IMMEDIATE");

    try {
      // Migration 3 rebuilds the quotes table to change its foreign-key
      // deletion behaviour. Fresh databases have no legacy quotes table to
      // rebuild, so create the empty legacy-compatible source table first.
      // Existing databases with quotes are left untouched, preserving data.
      // Keep this bootstrap outside MIGRATIONS so migration 3's checksum
      // remains unchanged for existing installations.
      if (migration.version === 3) {
        const quotesTable = database
          .prepare(
            "SELECT name FROM sqlite_master WHERE type = 'table' AND name = ?"
          )
          .get("quotes");

        if (!quotesTable) {
          database.exec(`
            CREATE TABLE quotes (
              id TEXT PRIMARY KEY,
              client_id TEXT,
              job_id TEXT,
              number TEXT NOT NULL,
              amount REAL NOT NULL DEFAULT 0,
              status TEXT NOT NULL DEFAULT 'Draft',
              issue_date TEXT NOT NULL,
              valid_until TEXT,
              data_json TEXT NOT NULL,
              created_at TEXT NOT NULL,
              updated_at TEXT NOT NULL,
              FOREIGN KEY (client_id)
                REFERENCES clients(id)
                ON DELETE RESTRICT,
              FOREIGN KEY (job_id)
                REFERENCES jobs(id)
                ON DELETE SET NULL
            );
          `);
        }
      }

      database.exec(migration.sql);
      database
        .prepare(
          `INSERT INTO schema_migrations
             (version, name, checksum, applied_at)
           VALUES (?, ?, ?, ?)`
        )
        .run(migration.version, migration.name, expectedChecksum, appliedAt);
      database.exec("COMMIT");
    } catch (error) {
      database.exec("ROLLBACK");
      throw error;
    }
  }

  return getDatabaseInfo(database);
}

function getDatabaseInfo(database) {
  ensureMigrationTable(database);

  const migrations = database
    .prepare(
      "SELECT version, name, applied_at AS appliedAt FROM schema_migrations ORDER BY version"
    )
    .all();

  const tableNames = database
    .prepare(
      `SELECT name FROM sqlite_master
       WHERE type = 'table' AND name NOT LIKE 'sqlite_%'
       ORDER BY name`
    )
    .all()
    .map((row) => row.name);

  const counts = {};

  for (const table of tableNames) {
    if (table === "schema_migrations") continue;
    counts[table] = database
      .prepare(`SELECT COUNT(*) AS count FROM "${table}"`)
      .get().count;
  }

  const currentMigration = migrations.at(-1) || null;

  return {
    applicationVersion: APP_VERSION,
    nodeVersion: process.versions.node,
    databasePath: DB_PATH,
    backupDirectory: BACKUP_DIR,
    schemaVersion: currentMigration?.version || 0,
    migrations,
    tableCounts: counts,
  };
}

function sendJson(response, statusCode, payload) {
  const body = JSON.stringify(payload, null, 2);

  response.writeHead(statusCode, {
    "Content-Type": "application/json; charset=utf-8",
    "Content-Length": Buffer.byteLength(body),
    "Cache-Control": "no-store",
    "Access-Control-Allow-Origin": "*",
    "Access-Control-Allow-Methods": "GET,POST,PUT,DELETE,OPTIONS",
    "Access-Control-Allow-Headers": "Content-Type",
  });

  response.end(body);
}

function readJsonBody(request) {
  return new Promise((resolveBody, reject) => {
    let body = "";
    let size = 0;

    request.setEncoding("utf8");

    request.on("data", (chunk) => {
      size += Buffer.byteLength(chunk);

      if (size > MAX_REQUEST_BYTES) {
        reject(new Error("Request body is too large."));
        request.destroy();
        return;
      }

      body += chunk;
    });

    request.on("end", () => {
      if (!body.trim()) {
        resolveBody({});
        return;
      }

      try {
        resolveBody(JSON.parse(body));
      } catch {
        reject(new Error("Request body must contain valid JSON."));
      }
    });

    request.on("error", reject);
  });
}

function parseJson(value, fallback) {
  try {
    return JSON.parse(value);
  } catch {
    return fallback;
  }
}

function clientFromRow(row) {
  const stored = parseJson(row.data_json, {});

  return {
    ...stored,
    id: row.id,
    firstName: row.first_name,
    lastName: row.last_name,
    phone: row.phone,
    email: row.email,
    notes: row.notes,
    status: row.status,
    created: row.created_at,
    modified: row.modified_at,
    measurements: parseJson(row.measurements_json, stored.measurements || {}),
    preferences: parseJson(row.preferences_json, stored.preferences || {}),
    tags: parseJson(row.tags_json, stored.tags || []),
    reminders: parseJson(row.reminders_json, stored.reminders || []),
    customFields: parseJson(row.custom_fields_json, stored.customFields || {}),
    jobs: Array.isArray(stored.jobs) ? stored.jobs : [],
    appointments: Array.isArray(stored.appointments) ? stored.appointments : [],
    payments: Array.isArray(stored.payments) ? stored.payments : [],
    invoices: Array.isArray(stored.invoices) ? stored.invoices : [],
    timeline: Array.isArray(stored.timeline) ? stored.timeline : [],
    photos: Array.isArray(stored.photos) ? stored.photos : [],
    documents: Array.isArray(stored.documents) ? stored.documents : [],
  };
}

function normalizeClient(input, existing = null) {
  const now = new Date().toISOString();
  const client = {
    ...(existing || {}),
    ...(input || {}),
  };

  const id = String(client.id || crypto.randomUUID());
  const created = existing?.created || client.created || now;

  return {
    ...client,
    id,
    firstName: String(client.firstName || ""),
    lastName: String(client.lastName || ""),
    phone: String(client.phone || ""),
    email: String(client.email || ""),
    notes: String(client.notes || ""),
    status: String(client.status || "Active"),
    created,
    modified: now,
    measurements: client.measurements || {},
    preferences: client.preferences || {},
    tags: Array.isArray(client.tags) ? client.tags : [],
    reminders: Array.isArray(client.reminders) ? client.reminders : [],
    customFields: client.customFields || {},
    jobs: Array.isArray(client.jobs) ? client.jobs : [],
    appointments: Array.isArray(client.appointments) ? client.appointments : [],
    payments: Array.isArray(client.payments) ? client.payments : [],
    invoices: Array.isArray(client.invoices) ? client.invoices : [],
    timeline: Array.isArray(client.timeline) ? client.timeline : [],
    photos: Array.isArray(client.photos) ? client.photos : [],
    documents: Array.isArray(client.documents) ? client.documents : [],
  };
}

function saveClient(database, input, existing = null) {
  const client = normalizeClient(input, existing);

  database
    .prepare(
      `INSERT INTO clients (
        id, first_name, last_name, phone, email, notes, status,
        created_at, modified_at, measurements_json, preferences_json,
        tags_json, reminders_json, custom_fields_json, data_json
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT(id) DO UPDATE SET
        first_name = excluded.first_name,
        last_name = excluded.last_name,
        phone = excluded.phone,
        email = excluded.email,
        notes = excluded.notes,
        status = excluded.status,
        modified_at = excluded.modified_at,
        measurements_json = excluded.measurements_json,
        preferences_json = excluded.preferences_json,
        tags_json = excluded.tags_json,
        reminders_json = excluded.reminders_json,
        custom_fields_json = excluded.custom_fields_json,
        data_json = excluded.data_json`
    )
    .run(
      client.id,
      client.firstName,
      client.lastName,
      client.phone,
      client.email,
      client.notes,
      client.status,
      client.created,
      client.modified,
      JSON.stringify(client.measurements),
      JSON.stringify(client.preferences),
      JSON.stringify(client.tags),
      JSON.stringify(client.reminders),
      JSON.stringify(client.customFields),
      JSON.stringify(client)
    );

  return client;
}

function getAllClients(database) {
  return database
    .prepare("SELECT * FROM clients ORDER BY last_name COLLATE NOCASE, first_name COLLATE NOCASE")
    .all()
    .map(clientFromRow);
}

function getClient(database, id) {
  const row = database.prepare("SELECT * FROM clients WHERE id = ?").get(id);
  return row ? clientFromRow(row) : null;
}

const DEFAULT_SETTINGS = {
  business: {
    businessName: "Chrysalis Studio",
    ownerName: "Donna",
    address: "",
    phone: "",
    email: "",
    website: "",
    abn: "",
  },

  financial: {
    gstRate: 10,
    depositPercent: 25,
    paymentTerms: 14,
    currency: "AUD",
  },
  quotesInvoices: {
    quoteValidityDays: 30,
    invoicePrefix: "INV",
    quotePrefix: "QUO",
    paymentInstructions: "",
    terms: "",
  },
  jobs: {
    referencePrefix: "CHR",
    defaultStatus: "Quote",
    defaultPriority: "Normal",
    workflowStages:
      "Quote, Cutting, Sewing, Fitting, Finishing, Completed, Collected",
  },
  calendar: {
    workingDays:
      "Monday, Tuesday, Wednesday, Thursday, Friday",
    openingTime: "09:00",
    closingTime: "17:00",
    defaultAppointmentDuration: 60,
  },
  production: {
    garmentCategories:
      "Wedding Dress, Formal Dress, Alteration, Other",
    productionStages:
      "Quote, Cutting, Sewing, Fitting, Finishing, Completed",
    measurementUnit: "cm",
  },
};

function cloneDefaultSettings() {
  return JSON.parse(JSON.stringify(DEFAULT_SETTINGS));
}

function getSettings(database) {
  const settings = cloneDefaultSettings();
  const rows = database
    .prepare("SELECT key, value FROM settings ORDER BY key")
    .all();

  for (const row of rows) {
    try {
      const stored = JSON.parse(row.value);
      if (stored && typeof stored === "object" && !Array.isArray(stored)) {
        settings[row.key] = {
          ...(settings[row.key] || {}),
          ...stored,
        };
      }
    } catch {
      // Keep the built-in defaults if a stored value is malformed.
    }
  }

  return settings;
}

function saveSettings(database, input) {
  const current = cloneDefaultSettings();
  const incoming = input && typeof input === "object" ? input : {};
  const settings = {};

  for (const key of Object.keys(current)) {
    settings[key] = {
      ...current[key],
      ...(incoming[key] && typeof incoming[key] === "object"
        ? incoming[key]
        : {}),
    };
  }

  const updatedAt = new Date().toISOString();
  const statement = database.prepare(
    `INSERT INTO settings (key, value, updated_at)
     VALUES (?, ?, ?)
     ON CONFLICT(key) DO UPDATE SET
       value = excluded.value,
       updated_at = excluded.updated_at`
  );

  database.exec("BEGIN IMMEDIATE");

  try {
    for (const [key, value] of Object.entries(settings)) {
      statement.run(key, JSON.stringify(value), updatedAt);
    }

    database.exec("COMMIT");
  } catch (error) {
    database.exec("ROLLBACK");
    throw error;
  }

  return getSettings(database);
}

function resetSettings(database) {
  database.exec("DELETE FROM settings");
  return getSettings(database);
}

function createApiServer(database) {
  return createServer(async (request, response) => {
    if (request.method === "OPTIONS") {
      response.writeHead(204, {
        "Access-Control-Allow-Origin": "*",
        "Access-Control-Allow-Methods": "GET,POST,PUT,DELETE,OPTIONS",
        "Access-Control-Allow-Headers": "Content-Type",
      });
      response.end();
      return;
    }

    const url = new URL(
      request.url || "/",
      `http://${request.headers.host || "localhost"}`
    );

    try {
      if (request.method === "GET" && url.pathname === "/api/health") {
        sendJson(response, 200, { ok: true, ...getDatabaseInfo(database) });
        return;
      }

      if (request.method === "GET" && url.pathname === "/api/database/info") {
        sendJson(response, 200, getDatabaseInfo(database));
        return;
      }

      if (request.method === "POST" && url.pathname === "/api/database/migrate") {
        const info = await runMigrations(database);
        sendJson(response, 200, { ok: true, ...info });
        return;
      }

      if (request.method === "POST" && url.pathname === "/api/database/backup") {
        const payload = await readJsonBody(request);
        const requestedName =
          typeof payload?.name === "string"
            ? payload.name.trim()
            : "";

        if (requestedName.length > 80) {
          throw new Error("Backup name must be 80 characters or fewer.");
        }

        const path = await backupDatabase(
          database,
          "manual",
          requestedName
        );

        if (!path || !existsSync(path)) {
          throw new Error("The database backup could not be created.");
        }

        const backups = getBackupHistory();
        const createdBackup = backups.find(
          (backup) => backup.id === basename(path)
        );

        if (!createdBackup) {
          throw new Error(
            "The backup was created but could not be added to backup history."
          );
        }

        sendJson(response, 200, {
          ok: true,
          path,
          backup: createdBackup,
          backups,
        });
        return;
      }

      if (
        request.method === "GET" &&
        url.pathname === "/api/database/backups"
      ) {
        sendJson(response, 200, {
          ok: true,
          backups: getBackupHistory(),
        });
        return;
      }

      if (
        request.method === "PUT" &&
        url.pathname.startsWith("/api/database/backups/")
      ) {
        const id = decodeURIComponent(
          url.pathname.slice("/api/database/backups/".length)
        );
        const payload = await readJsonBody(request);
        const backup = renameBackup(id, payload?.name);

        sendJson(response, 200, {
          ok: true,
          backup,
          backups: getBackupHistory(),
        });
        return;
      }

      if (
        request.method === "DELETE" &&
        url.pathname.startsWith("/api/database/backups/")
      ) {
        const id = decodeURIComponent(
          url.pathname.slice("/api/database/backups/".length)
        );

        const backups = deleteBackup(id);

        sendJson(response, 200, {
          ok: true,
          backups,
        });
        return;
      }

      if (
        request.method === "POST" &&
        url.pathname.startsWith("/api/database/restore/")
      ) {
        const id = decodeURIComponent(
          url.pathname.slice("/api/database/restore/".length)
        );

        const backupPath = getBackupById(id);
        const selectedBackup = getBackupHistory().find(
          (backup) => backup.id === id
        );

        if (!selectedBackup) {
          const error = new Error("That backup version could not be found.");
          error.statusCode = 404;
          throw error;
        }
        if (!existsSync(photoBackupPath(backupPath))) {
          throw new Error(
            "This backup has no job-photo archive and cannot be restored safely. The current workspace has not been changed."
          );
        }
        const safetyBackupName = `Safety backup — before restoring “${selectedBackup.name || selectedBackup.label}”`;
        await backupDatabase(
          database,
          `before-restore-${selectedBackup.label.toLowerCase().replace(/[^a-z0-9]+/g, "-")}`,
          safetyBackupName,
          "safety"
        );

        restoreDatabase(database, backupPath);
        const photosRestored = restoreJobPhotos(backupPath);

        sendJson(response, 200, {
          ok: true,
          restored: selectedBackup,
          photosRestored,
          settings: getSettings(database),
        });
        return;
      }

      if (request.method === "GET" && url.pathname === "/api/settings") {
        sendJson(response, 200, {
          ok: true,
          settings: getSettings(database),
        });
        return;
      }

      if (request.method === "PUT" && url.pathname === "/api/settings") {
        const payload = await readJsonBody(request);
        const settings = saveSettings(database, payload.settings || payload);

        sendJson(response, 200, {
          ok: true,
          settings,
        });
        return;
      }

      if (
        request.method === "POST" &&
        url.pathname === "/api/settings/reset"
      ) {
        const settings = resetSettings(database);

        sendJson(response, 200, {
          ok: true,
          settings,
        });
        return;
      }

      if (request.method === "GET" && url.pathname === "/api/clients") {
        sendJson(response, 200, { ok: true, clients: getAllClients(database) });
        return;
      }

      if (request.method === "GET" && url.pathname.startsWith("/api/clients/")) {
        const id = decodeURIComponent(url.pathname.slice("/api/clients/".length));
        const client = getClient(database, id);

        if (!client) {
          sendJson(response, 404, { ok: false, error: "Client not found." });
          return;
        }

        sendJson(response, 200, { ok: true, client });
        return;
      }

      if (request.method === "POST" && url.pathname === "/api/clients") {
        const payload = await readJsonBody(request);
        const input = payload.client || payload;
        const client = normalizeClient(input);

        if (getClient(database, client.id)) {
          sendJson(response, 409, { ok: false, error: "A client with this ID already exists." });
          return;
        }

        saveClient(database, client);
        sendJson(response, 201, { ok: true, client });
        return;
      }

      if (request.method === "PUT" && url.pathname.startsWith("/api/clients/")) {
        const id = decodeURIComponent(url.pathname.slice("/api/clients/".length));
        const existing = getClient(database, id);

        if (!existing) {
          sendJson(response, 404, { ok: false, error: "Client not found." });
          return;
        }

        const payload = await readJsonBody(request);
        const input = payload.client || payload;
        const client = saveClient(database, { ...input, id }, existing);

        sendJson(response, 200, { ok: true, client });
        return;
      }

      if (request.method === "DELETE" && url.pathname.startsWith("/api/clients/")) {
        const id = decodeURIComponent(url.pathname.slice("/api/clients/".length));
        const existing = getClient(database, id);

        if (!existing) {
          sendJson(response, 404, { ok: false, error: "Client not found." });
          return;
        }

        const clientName =
          `${existing.firstName || ""} ${existing.lastName || ""}`.trim() || id;

        const backupPath = await backupDatabase(
          database,
          `before-client-delete-${clientName}`,
          `Before deleting ${clientName}`
        );

        if (!backupPath || !existsSync(backupPath)) {
          throw new Error(
            "The safety backup could not be created. The client was not deleted."
          );
        }

        database.prepare("DELETE FROM clients WHERE id = ?").run(id);

        sendJson(response, 200, {
          ok: true,
          id,
          backupPath,
          message:
            `Client ${clientName} deleted successfully. ` +
            "A safety backup was created before deletion.",
        });

        return;
      }

      sendJson(response, 404, { ok: false, error: "Not found" });
    } catch (error) {
      console.error(error);
      sendJson(response, Number.isInteger(error?.statusCode) ? error.statusCode : 500, {
        ok: false,
        error: error instanceof Error ? error.message : String(error),
      });
    }
  });
}

async function main() {
  assertSupportedNode();

  const command = process.argv[2] || "server";
  const database = openDatabase();

  try {
    if (command === "db:init" || command === "db:migrate") {
      const info = await runMigrations(database);
      console.log(JSON.stringify(info, null, 2));
      return;
    }

    if (command === "db:info") {
      console.log(JSON.stringify(getDatabaseInfo(database), null, 2));
      return;
    }

    if (command === "db:backup") {
      const path = await backupDatabase(database, "manual");
      console.log(path || "No database exists yet.");
      return;
    }

    if (command !== "server") {
      throw new Error(`Unknown database command: ${command}`);
    }

    await runMigrations(database);

    const port = Number(process.env.CHRYSALIS_API_PORT || DEFAULT_PORT);
    const server = createApiServer(database);

    server.listen(port, "127.0.0.1", () => {
      console.log(`Chrysalis API listening on http://127.0.0.1:${port}`);
      console.log(`Database: ${DB_PATH}`);
    });

    const shutdown = () => {
      server.close(() => {
        database.close();
        process.exit(0);
      });
    };

    process.on("SIGINT", shutdown);
    process.on("SIGTERM", shutdown);
  } finally {
    if (command !== "server") database.close();
  }
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});


