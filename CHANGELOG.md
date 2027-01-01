# Unreleased
### Changed
- Reorganised Backups & Recovery with a protection overview, separate Automatic Backups and Cloud Backups & Recovery sections.
- Clarified local workspace backups as Local Backups & Restore, keeping existing backup, restore and Start fresh actions unchanged.

### Testing
- Production build passed.
- Git diff whitespace check passed.

### Fixed
- Fixed weather location extraction when weekly forecast requests include wording such as "Brisbane for the next seven days".
- Added regression coverage for forecast-period phrases containing "the next seven days" and "the next 7 days".

### Testing
- Weather intent and location-cleaning tests passed (18 tests).
- Local seven-day weather forecast verified with all seven daily entries.
- Conversational weather follow-up verified using "What about Saturday?".

### Added
- Added scheduler execution logging for due schedules, skipped executions, start delays, completion times and durations.
- Added logging of verified cloud backup uploads, including the remote object name.
- Added failure logging with schedule, account and retry-attempt details.
- Added throttled idle and retention summaries to improve scheduler visibility without excessive log output.
- Displayed cloud backup creation dates using the browser's local timezone and identified the timezone alongside each date.

### Testing
- Backup scheduler tests passed, including recurring and once-off schedules, account isolation, retries, interrupted execution recovery, integrity checks and cloud upload success and failure.
- Production release checks passed.
- Production build passed.
- Git diff whitespace checks passed.

### Added
- Added an account-scoped Cloud Backups section to Backup Management.
- Displayed cloud backup creation dates, encrypted file sizes and metadata verification status.
- Added non-destructive backup validation with progress and clear validation results.
- Added a refresh action for the cloud backup list.

### Testing
- Cloud backup encryption, download, verification and account-scoped listing tests passed (21 checks).
- Cloud backup API tests passed, including authentication and account isolation.
- Production build passed.
- Git diff whitespace checks passed.

### Fixed
- Restored the Once-Off option when creating and editing automated backup schedules.
- Added a date and time picker for Once-Off backups, using the selected schedule timezone.
- Ensured Once-Off schedules submit their selected date and time without changing recurring schedule behaviour.

### Testing
- Backup schedule validation tests passed.
- Backup schedule database tests passed.
- Backup schedule API tests passed, including Once-Off creation, editing and removal.
- Backup scheduler tests passed.
- Production build passed.

## Calendar filter and visual improvements

### Changed
- Changed the calendar's default filter from Upcoming to All so past and future appointments are visible on opening.
- Reordered calendar filters to All, Today, Upcoming and Past.
- Improved filter button contrast and active-state visibility.
- Softened the appearance of past appointments in month, week and day views while keeping them selectable.
- Used the browser's local date when identifying past appointments.
- Removed the unused Agenda view option, retaining Month, Week and Day.

### Testing
- Production build passed.
- Appointment status tests passed (8/8).
- Git diff whitespace checks passed.
## Calendar appointment authentication

### Fixed
- Updated the production gateway to accept BizziBuddi session authentication for the appointments API.
- Preserved existing backup authentication and route protections.

### Testing
- Production build passed.
- Appointment status tests passed (8/8).
- Authenticated HTTP request to /api/appointments returned HTTP 200 using a valid BizziBuddi session.


### BizziBuddi Automated Backup Management - Form Settings Fix

- Set the default backup timezone to `Australia/Brisbane` instead of relying on browser-detected timezone settings.
- Expanded the timezone selector to include supported IANA timezones.
- Preserved the selected schedule settings after creating or editing a backup schedule.
- Corrected the return to Create mode so it no longer resets the user's selected values.
- Retained support for monthly schedules on days 1–31.

**Testing:** Passed. Production build, backup schedule tests, database tests and API tests. Browser testing confirmed default values, schedule creation, editing without duplicate records, and preservation of selected settings.

# Unreleased — Backup Management screen

### Added
- Added an Automated backups section to BizziBuddi Settings with account-scoped schedule listing and creation.
- Added daily, weekly and monthly schedules with configurable run time, timezone, retention period and minimum restore points.
- Added schedule editing and pause/resume controls using the existing authenticated backup schedule API.
- Displayed each schedule's status, next run and last run in its configured timezone.
- Kept manual backup creation, restore, rename and delete workflows unchanged.
- Added confirmation-based removal of backup schedules, preserving existing backups and execution history.

### Notes
- Detailed execution history and remote restore-point browsing are not yet exposed by the account API and are intentionally not represented as available UI features.
- Schedule removal uses account-scoped soft deletion. Existing backup files and execution history are retained, while future scheduled runs are stopped. Completed schedules can also be removed.

### Testing
- Existing backup schedule database, API, scheduler, cloud backup and account backup test suites remain the required regression checks.
- Backup schedule database, API, scheduler and migration tests passed. Production release checks, workflow contract checks and production build passed.
- Browser acceptance testing confirmed schedule removal, with the removed schedule retained in the database and existing backup data preserved.

# Unreleased — Automated encrypted cloud backups

### Added
- Added configurable account-level backup schedules with support for creating, updating, pausing and resuming scheduled backups.
- Added automated encrypted Google Cloud backup uploads using account-scoped backup data.
- Added cloud backup restoration with integrity and account-ownership validation, automatic pre-restore safety backups and temporary-file cleanup.
- Added scheduled backup execution tracking and a shared scheduler lease to prevent duplicate execution across server processes.
- Added configurable retention periods and minimum restore-point protection for scheduled backups.

### Improved
- Delete expired cloud backups before their local copies, preserving local backups when cloud deletion fails.
- Keep manual and safety backups protected from automatic retention cleanup.
- Preserve backup execution history and recover safely from interrupted retention cleanup.
- Integrate backup scheduler startup and graceful shutdown into development and production server processes.

### Testing
- Added isolated tests for backup schedules, scheduler execution, cloud backup operations, cloud restore API, retention and database migrations.
- Backup scheduler, retention, cloud backup, schedule API and cloud restore tests passed.
- Production release checks, workflow contract checks and production build passed.

# Unreleased — Account Backup Restore Reliability

### Fixed
- Made account backups compatible with databases where the optional legacy archive and migration metadata tables do not exist.
- Preserved existing legacy records when restoring older backups that omit optional legacy table data.
- Excluded local data directories from Vite's file watcher to prevent Windows file handles from blocking account photo-folder replacement during restore.

### Testing
- Account backup runtime tests passed, including optional legacy table coverage and cross-account protection.
- Production build passed.
- Manually verified account restore, automatic pre-restore safety backup and restoration of job photos.
# Unreleased — Restore account backup API integration

### Fixed
- Restored the authenticated account-scoped backup API handlers required by the Settings backup screen.
- Added the account backup storage module used for create, list, rename, delete and restore operations.
- Kept backup records scoped to the signed-in account and preserved workspace identity, credentials, sessions and subscription state during restore.
- Kept the production gateway's direct BizziBuddi-auth route handling; no legacy whole-database restore route is substituted.

### Fixed
- Stage restored job photos and business logos before changing live files, then swap them as part of the database restore transaction with rollback on failure.
- Validate backup ownership, workspace identity, table schemas, photo records and file payloads before creating the pre-restore safety backup.
- Include workspace status-colour preferences in account backups.
- Keep backup photo files matched to their account-owned database records.

### Added
- Include account-owned legacy archive records and migration metadata in backup, validation and restore; runtime coverage verifies both tables round-trip without affecting another account.
- Added `npm run test:account-backups` for isolated SQLite account backup, restore, photo, logo, cross-account protection and simulated commit-failure rollback coverage.

### Validation
- Source-level workflow assertions updated.
- Runtime test, production build and browser acceptance tests must pass before merge or deployment.

# Unreleased — Workspace navigation correction

### Fixed
- Removed the redundant Calendar / Appointments quick-navigation panel and floating Ask Buddi launcher, preserving access through the approved workspace navigation.

# Unreleased - Appointment status standardisation

### Added
- Added shared appointment status definitions used by the Chrysalis and BizziBuddi calendar systems.
- Added the six agreed selectable statuses: New Job, Work In Progress, Fitting, Pick Up, Delivery and Tasks.
- Added automated tests covering status order, normalisation, legacy status recognition and scheduling behaviour.

### Improved
- Standardised appointment status selection across both calendar systems.
- Changed scheduling conflict checks so all non-cancelled appointments reserve their scheduled time.
- Retained existing legacy appointment statuses when editing historical records without making them selectable for new appointments.
- Kept Cancelled as a system-only status.
- Updated the calendar report label to Active appointments.

### Testing
- Appointment status tests passed (8/8).
- Production release checks passed.
- Workflow contract tests passed.
- Production build passed.
- No database migration or existing appointment data rewrite performed.

---

### Added
- Added business-level configurable colours for calendar appointments and fittings.
- Added a collapsible calendar colour key with a saved visibility preference.
- Added workspace database persistence for appointment colour preferences through the authenticated business-profile API.

# Unreleased — BizziBuddi seven-day weather forecast regression

### Fixed
- Recognise natural weekly forecast requests including "next week", "week ahead", "this week", "seven days", "7 days", and weekly/7-day phrasing.
- Keep weekly forecast intent when the user follows up with a short period-only question during an existing weather conversation.
- Prevent forecast-period wording from being mistaken for part of the requested city or town.
- Use one shared weekly-intent matcher in the Buddi request router and Donna weather service so both sides agree when to return the seven-day forecast.
- Preserve concise current-weather answers and focused single-day/weekend responses when a weekly forecast is not requested.

### Testing
- Added the test:bizzibuddi-weather script to cover weekly wording variants, negative cases, location parsing and frontend/server integration contracts.
- Open-Meteo continues to request seven forecast days.

# Unreleased — Calendar appointment job deep-link fix

### Fixed
- Resolve the canonical linked job ID from the selected calendar appointment before opening the Jobs workspace.
- Scroll directly to the matching job card after the Jobs workspace renders, using a stable job-card target.

# Unreleased — Calendar navigation and appointment job shortcut

### Improved
- Removed the redundant Calendar submenu; the Calendar navigation item now opens the calendar directly on desktop and mobile.
- Added a Job shortcut to selected calendar appointments when they are linked to an existing job, opening that specific job in the Jobs workspace.
- Renamed the selected appointment action from Edit to Edit Appointment while preserving Delete and Close actions.

# Unreleased — Job Finance Workspace

### Added
- Added Payments, Quotes and Invoices tabs to each individual job workspace.
- Embedded the existing Finance workflows in a job-scoped view, reusing the existing invoice, quote, payment, refund and persistence handlers.
- Restricted job finance lists to records linked to the selected job and its client; new invoices, quotes and job payments inherit the selected job/client.
- Added direct Job Actions shortcuts for adding a payment, creating an invoice and creating a quote without leaving the job workspace.

### Improved
- Kept business-wide Finance reporting, expenses, cashflow and revenue views separate from the job-scoped workspace.
- Preserved recorded production labour import and editable invoice line totals.
- Removed a repeated production-readiness badge when it duplicates the production stage.

### Testing
- TypeScript JSX transpilation/parser check passed with zero diagnostics.
- Source assertions passed for finance callback propagation, job-scoped invoice/payment/quote filtering, selected-job defaults, recorded-labour preservation and unchanged global Finance default mode.
- `npm run release:check` passed.
- `npm run test:workflow` passed.
- `npm run build` passed.
- Browser acceptance testing completed.

### Job finance visual polish
- Condensed the Job Payments panel, summary cards, payment rows and activity spacing while retaining all payment form and record actions.
- Normalised common mis-encoded separators and dash characters in payment activity descriptions at render time.
- Hid Cashflow Intelligence in job-scoped Finance while keeping it available in the business-wide Finance view.
- No database or API changes.

### Follow-up validation
- Static source checks passed for the condensed layout, job-scoped Cashflow Intelligence visibility, activity-text normalisation and retained payment submit/edit/remove handlers.
- Run the full local release checks and browser acceptance test against this polished replacement before committing or deploying.

# Unreleased — Production Templates During Job Creation

### Added
- Added an optional production-template selector to the New Job form.
- When a template is selected, automatically creates its production record and incomplete task list with the new job.
- Preserved the existing job-creation flow when no template is selected.

### Improved
- Opening Production from a job now scrolls to that job's Work item section.

### Testing
- Browser acceptance testing passed for template selection, automatic task creation, initial stage, task progress updates and persistence after refresh.
- Confirmed jobs created without a template do not receive template tasks.
- Confirmed existing job-level time-tracking controls and manual time-entry form remain available.
- Production navigation scroll behaviour passed manual testing.
- `npm run build` passed; the existing large-bundle warning remains non-blocking.

# Unreleased — Recorded Labour on Invoices

### Added
- Added an action to import completed time entries from the linked job into a Draft invoice as a recorded-labour line.
- Kept recorded hours and the charge-out hourly rate visible as the basis for the calculated labour value.
- Added a customer-facing line-total override for recorded labour, without changing the recorded quantity or hourly rate.
- Persisted overridden invoice line totals through the existing invoice line-item storage and restored the override when reopening an invoice.
- Updated invoice totals, balances and print preview/output to use the overridden line total.
- Prevented duplicate recorded-labour lines on the same invoice.

**Testing:** Production build and browser acceptance testing passed, including importing recorded labour, overriding the line total, saving and reopening the invoice, and verifying the printed invoice total. Regression test execution remains pending.

﻿# Unreleased — Job Photos

### Added
- Added a Photos tab to each individual BizziBuddi job workspace, alongside Overview and Time & Labour.
- Added support for multiple private job photos, grouped by Before, During and After stages.
- Added thumbnail previews and full-size photo viewing.
- Reworked the gallery into compact Before, During and After stage columns with small full-image thumbnails, captions displayed as text, and edit fields shown only on demand.
- Added editable photo captions and stage categories, using the shared BizziBuddi in-app confirmation dialog before photo deletion (no browser-native confirmation).
- Added authenticated photo upload, viewing, editing and deletion endpoints. Image files are stored under the configured `CHRYSALIS_DATA_DIR` rather than in the database.
- Added database migration 37 for account- and job-scoped photo metadata. Existing migrations remain unchanged.
- Added PNG, JPEG and WebP validation and a 10 MB per-photo upload limit.
- Removing a job also removes its associated photo files after the database deletion succeeds.

**Testing:** Implementation committed to the `feature/job-photos` branch. Isolated migration, backend/API tests, production build and browser acceptance testing remain pending.

# Unreleased — document edit/save consistency repair

- Invoice edit forms now retain the existing job association and notes when saving line-item changes, and merge the original invoice record into the update payload to avoid unintentionally dropping fields not exposed in the editor.
- Saving an existing quote now captures the current business identity and payment details for its next printed version, instead of preserving stale snapshots indefinitely. Quote pricing, terms and line items remain driven by the submitted quote.
- Validation: backend syntax checks, workflow contract checks, production release checks and Vite build passed. Browser-based print and end-to-end acceptance testing remain outstanding.

## Unreleased — Business Profile document refresh

- Replaced the browser confirmation with a branded BizziBuddi dialog and in-app result notification.
- Added database migration 36, creating `bizzibuddi_document_profile_history` to retain each document's previous business and payment-detail snapshots before a refresh.
- Confirmed refresh now updates the saved business and payment details on **all** existing invoices and quotes, regardless of Draft, Issued, Sent, Accepted, Paid or other status.
- Invoice amounts, line items, tax calculations, invoice numbers, payment records, payment activity and balances are not modified by the refresh.
- Quote amounts, line items, totals, terms, quote numbers and statuses are not modified by the refresh.
- The original business and payment-detail snapshots are archived per document in the history table before replacement.
- After a successful refresh, the frontend reloads the invoice list so updated details are reflected in the current application state. Quotes reload when the Finance view loads.

### Validation

- `node --check` passed for the updated authentication service and server entry point.
- Migration 36 SQL was checked independently against SQLite.
- Migrations 28–36 were successfully applied to an isolated SQLite test database. Workflow checks, production release checks and Vite build passed. Browser-based acceptance testing remains outstanding.

## Finance document print preferences
- Added independent, unchecked-by-default options to show quantity and rate on quotes and invoices.
- Saved quote preferences with quote data and invoice preferences in dedicated database columns.
- Print/PDF output now follows each document's saved preferences; description and amount remain visible by default.
- Added database migration 34 for invoice print preferences.
- Removed the separate "Print with Qty & Rate" actions; document print uses its saved settings.

## BizziBuddi Finance — Payment Details and Document Terms

### Added
- Connected Business Profile bank account details, PayID, accepted payment methods and payment instructions to persistent workspace storage.
- Added migration 33 for accepted payment methods and invoice payment-term settings; existing migrations 1–32 remain unchanged.
- Snapshotted payment details onto newly created invoices and quotes so later Business Profile edits do not alter existing documents.
- Added quote expiry options for a number of days, a specific date or no expiry.
- Added invoice payment-term options for a number of days, a specific due date or no due date.
- Added payment details to quote and invoice print/PDF output.
- Preserved the existing production labour import workflow in Finance.

### Notes
- Invoice payment-term dates are calculated from the invoice issue date.
- Manual due dates remain manually specified; no-due-date invoices are stored with an empty due date.
- Existing invoice and quote records retain their previously stored payment details; newly created documents use the current Business Profile.

## BizziBuddi — Release 3: Business Profile, Branding and Workflow Improvements

### Added
- Added editable business contact details in Settings → Business Profile.
- Added business logo upload, preview, replacement and removal.
- Added customer business logo and business details to invoice printing.
- Added customer business branding to the workspace while preserving BizziBuddi's own product identity.

### Improved
- Renamed Account navigation to Settings and separated Business Profile and Membership.
- Improved client and job creation, editing and deletion workflows.
- Added consistent confirmation and success notifications.
- Positioned edit forms directly beneath the relevant client or job.
- Improved client contact validation, requiring at least one phone number or email address.

### Testing
- Production build passed.
- Release checks passed.
- Workflow contract tests passed.
- Local client/job workflow and business logo functionality manually tested.

**Deployment:** Pending.

## BizziBuddi — Release 2: Global Search

### Added
- Added global workspace search across clients, jobs, calendar appointments and fittings, invoices, and expenses.
- Added direct navigation from search results to the relevant workspace records.
- Added Ctrl+K / Cmd+K keyboard shortcut to open search.

### Testing
- Local production build passed.
- Initial local search testing completed.

**Deployment:** Pending.

---
## BizziBuddi â€” Release 1: Navigation and Calendar Corrections

### Improved
- Removed the redundant NEXT ACTION banner from the Today dashboard.
- Refined Calendar navigation and appointment selection.
- Display appointment details only after selecting a calendar item.
- Removed the garment production schedule from the Calendar page.
- Standardised the Work navigation label to Jobs.

### Testing
- Production build passed.
- All six local Release 1 acceptance checks passed.

**Deployment:** Pending.

---
## BizziBuddi â€” Calendar Navigation and Today Dashboard

### Added
- Added Calendar as a primary item in the main workspace navigation.
- Added Calendar-specific navigation for Calendar, Appointments and Add appointment.
- Added a direct Calendar link from the Today dashboard.

### Improved
- Updated Calendar navigation so its flyout displays the relevant Calendar options.
- Improved Today dashboard date and deadline visibility, including appointments, invoices and production deadlines.
- Reduced duplicated invoice alerts and refined Today dashboard layout.
- Moved the Create a Job action to the top of the Jobs page.

### Testing
- Production build completed successfully.
- Calendar navigation and Today dashboard changes manually tested.

**Deployment:** Pending.

## Financial Precision â€” Invoice and Quote APIs

### Improved
- Reconcile standalone invoice totals, payments, refunds and balances using integer cents.
- Reject invoice amounts and payment records with more than two decimal places instead of rounding them during reconciliation.
- Calculate quote line-item subtotals in cents and reject line items that cannot resolve to an exact cent value.
- Derive quote totals from subtotal plus GST and validate supplied subtotal, total and deposit values for consistency.

### Testing
- Added focused invoice and quote monetary calculation tests covering precision rejection, reconciliation, mismatched totals and deposit limits.

**Deployment:** Pending.

---
## BizziBuddi â€” Subscriber Buddi AI Integration

### Added
- Added an authenticated server-side AI chat endpoint for subscriber Buddi.
- Supplied account-specific business information as context for Buddi responses.
- Added support for recent conversation history.
- Connected Buddi to the OpenAI API using configurable model settings.

### Improved
- Added rate limiting to subscriber AI requests.
- Added friendly error handling that keeps provider diagnostics in server logs rather than exposing them to subscribers.
- Preserved account authentication and existing business data safeguards.

### Testing
- JavaScript syntax checks passed for the AI service and authentication server.
- Production build passed following the subscriber interface changes.
- Production AI response verification pending deployment.

**Deployment:** Pending.

---
## BizziBuddi â€” Weather Response and Voice Polish

### Improved
- Keep current weather conditions concise and omit the seven-day forecast unless explicitly requested.
- Provide focused responses for rain likelihood, tomorrow, named-day and weekend forecast questions.
- Remove repeated location references from individual forecast headings and rain-probability responses while retaining the location in the main weather heading.
- Spell out month names in forecast dates so browser speech synthesis can read them naturally.
- Correct temperature formatting, including the current and apparent temperature separator and forecast temperature ranges.

### Testing
- Local JavaScript syntax check passed for `server/donna-server.js`.
- Local browser acceptance testing confirmed current weather, rain likelihood, tomorrow and seven-day forecast responses.
- Confirmed temperature formatting and spoken forecast wording after the final refinements.

**Deployment:** Not yet deployed.

---

## BizziBuddi â€” Subscriber Buddi Voice Interface

### Added
- Added browser-based Australian English voice input for subscriber Buddi.
- Added spoken responses using browser speech synthesis.
- Added microphone and speaker controls with voice-status feedback.
- Preserved text chat as an alternative when voice features are unavailable.

### Testing
- Production build passed.
- Local browser acceptance testing confirmed voice input and spoken responses are working.

**Deployment:** Not yet deployed.

---
## BizziBuddi Public Demo â€” Final Acceptance Improvements

### Improved

- Refreshed Harbour & Thread sample data with eight people, jobs, appointments, invoices and production records.
- Made sample dates and activity timestamps relative to the current date.
- Corrected production-stage consistency, including the Bridesmaid dress moving to Measurements.
- Sorted Calendar appointments chronologically by date and time.
- Sorted Automation activity newest first and formatted timestamps for Australian display.
- Added Finance summary cards and individual Payment Activity records, including invoice references, descriptions, dates, methods and amounts.
- Added interactive Ask Buddi Business Snapshot cards and Suggested Questions, with contextual answers, close controls and navigation to relevant demo modules.
- Updated the demo session key so existing temporary demo data is refreshed.

### Testing

- Passed production build.
- Passed browser acceptance tests for Calendar ordering, Production stages, Automation ordering and Australian timestamps, Finance totals and individual payment activity, and Ask Buddi interactions.
- Confirmed demo data remains isolated from real BizziBuddi accounts.

**Deployment:** Pending final release checks and explicit approval.

---
## BizziBuddi Finance â€” Invoice Refund Recording

### Added
- Added an explicit Payment received / Refund issued transaction choice to invoice payment entry.
- Made refund recording available on fully paid invoices.
- Display refund transactions as deductions and show the net amount paid on the invoice.
- Added migration 25 to identify invoice payment and refund records while preserving all existing records as payments.

### Fixed
- Reconcile invoice balances, statuses and reporting using payments less refunds.
- Prevent removal of a payment when active refunds would exceed the remaining receipts.
- Identify refunds clearly in the transaction-removal confirmation.
- Validate refunds against the net amount received so refunds cannot exceed receipts.
- Preserve refund transaction type when editing and removing invoice transactions.

### Testing
- Passed Node syntax checks and production build after the final refund-safety correction.
- Passed isolated API acceptance tests covering payment and refund recording, partial and full refunds, refund limits, editing and removal, payment-edit and deletion safeguards, reconciliation, and audit-history persistence.
- Passed manual Finance UI acceptance tests covering refund recording, paid-invoice refunds, editing, removal confirmations, transaction history, and over-refund validation.
- Added atomic database write transactions to payment recording and editing so balance and refund limits are checked against the latest saved transaction history.

---

## BizziBuddi â€” Production Task Removal Confirmation

### Improved

- Added an explicit confirmation before removing a production task.
- Show the task title in the confirmation so the user can verify which task is being removed.
- Cancelling leaves the task list unchanged; confirming continues through the existing persistent save flow.

### Testing

- Build and browser acceptance testing passed.

---

## Finance â€” Invoice descriptions, job links and notes

### Added

- Add a saved invoice description, optional related-job link and optional notes.
- Filter related jobs to the selected client and validate the relationship on the server.
- Persist the details in the account database and display them on invoice records.
- Add a backward-compatible migration; existing invoices retain their current data.

**Testing:** Pending Railway migration, build and production acceptance testing.

---

## Finance â€” Inline invoice creation

### Improved

- Replace the **Create an invoice** button with the invoice form in the same position when clicked.
- Display the form directly beneath the Finance heading, before financial summaries and invoice records.
- Restore the button when the form is cancelled.
- Preserve existing validation, draft saving and issue invoice actions.

**Testing:** Pending Railway build and production browser verification.

---

## Finance â€” Invoice action build correction

### Fixed

- Correct the invoice form's conditional rendering so the new top-of-section action compiles without changing the existing create, cancel or save behaviour.

**Testing:** Railway build and production browser verification pending.

---

## Finance â€” Create invoice action placement

### Improved

- Move the primary **Create an invoice** action directly beneath the Finance heading and description, before the financial summary and invoice list.
- Keep the existing invoice form, validation and save actions unchanged.

**Testing:** Pending production deployment and browser acceptance verification.

---

## Calendar â€” Add appointment action placement

### Improved

- Move the primary **Add appointment** action directly beneath the Calendar heading and description, making it visible before users scroll through the calendar content.
- Remove the duplicate action from the sticky calendar navigation.
- Preserve the existing appointment form, submission flow and scroll-to-form behaviour.

**Testing:** Pending production deployment and browser acceptance verification.

---

## BizziBuddi â€” People submenu refresh restoration

### Fixed

- Restore the People navigation section and its default **All People** submenu selection when an authenticated session is restored on the People route.
- Apply the same restoration when browser history returns to the People route.
- Preserve existing People records and Client/Contact classifications.

**Testing:** Pending production deployment and browser acceptance verification.

---

## BizziBuddi â€” People, Clients and Contacts

### Added
- Added a persistent Client/Contact relationship type to each People record.
- Added All People, Clients and Contacts views under the People navigation.
- Added a Client/Contact selector when creating or editing a person, allowing a contact to become a client without creating a duplicate record.
- Added database migration v23 with a Client default so existing People records remain available in the Clients view.
- Kept the full directory and existing person/job/appointment relationships intact.

**Testing:** Pending production build, migration verification and deployed browser acceptance testing.

---

## BizziBuddi Workspace â€” People Navigation

### Improved
- Give People its own top-level workspace destination so clients and contacts are immediately discoverable.
- Keep Work focused on Jobs, Calendar and Production.
- Remove People from the Work submenu to avoid duplicate or confusing navigation.
- Preserve existing page routes, deep links, account-specific terminology and mobile navigation breakpoints.

### Testing
- Source-level navigation paths reviewed, including direct People routes and browser history.
- Production build and Railway browser verification remain pending.

---

## BizziBuddi People â€” Default Client Since Date

### Improved
- Default the Client since date to the user's local current date when adding a new person.
- Preserve the saved Client since date when editing an existing person, including leaving an intentionally blank historical date unchanged.
- Keep the date editable so users can enter an earlier relationship start date when needed.

### Testing
- Source-level review confirms the default uses local calendar date parts rather than UTC conversion.
- Existing edit values remain unchanged.
- Production build and Railway browser verification remain pending.

---

## BizziBuddi â€” Public Root Landing Page

### Fixed
- Serve the BizziBuddi public landing page at the domain root (`/`) instead of falling through to the legacy Chrysalis Studio staff authentication gate.
- Preserve the existing BizziBuddi account route at `/bizzibuddi/account` and the landing, terms, and privacy routes under `/bizzibuddi`.

### Testing
- Confirmed the root route previously fell through to the Chrysalis authentication gate.
- Updated the route selection so the public domain root renders the existing BizziBuddi landing page.
- Railway redeployment and browser verification remain required.

---

## BizziBuddi â€” Fresh Database Quotes Migration Fix

### Fixed
- Create an empty legacy-compatible `quotes` source table immediately before migration 3 when a fresh database does not yet contain one.
- Preserve existing quote tables and records; the bootstrap only runs when the table is absent.
- Keep the existing migration SQL and checksum unchanged so databases that have already applied migration 3 remain compatible.

### Testing
- Verified the failure path: migration 3 copied from `quotes` before any migration had created that table.
- Added a guarded pre-migration bootstrap for fresh databases.
- Fresh Railway migration and health verification remain required.

---

## BizziBuddi â€” Railway Production Database Startup Ordering

### Fixed
- Start the database service first and wait for its health check, ensuring schema migrations finish before dependent backend services open SQLite.
- Run the job-reference integrity check only after the database service confirms the schema is ready.
- Prevent concurrent first-startup processes from opening a newly created but not-yet-migrated database.

### Testing
- Reviewed Railway deployment logs identifying concurrent SQLite startup and the missing `jobs` table.
- Startup sequence corrected in the production entry point and service supervisor.
- Railway redeployment and health verification remain required.

---

## BizziBuddi Finance â€” Invoice Payment Allocation and Refund Reconciliation

## BizziBuddi Finance - Invoice Payment Allocation and Refund Reconciliation

### Added
- Added explicit invoice allocation to Finance payments, while retaining unallocated job-level payments.
- Added migration 22 with a nullable `payments.invoice_id` relationship and lookup index; existing payments remain unchanged and unallocated.
- Validated that an allocated invoice belongs to the same client and job as the payment.
- Prevented payment allocation to draft invoices until they are issued.

### Fixed
- Reconcile each invoice using only payments allocated to that invoice.
- Treat Refund payment records as negative amounts when calculating invoice paid totals and balances.
- Apply the same refund-aware net calculation to job-level Finance revenue totals.
- Ensure editing or deleting an allocated payment is reflected in the next invoice reconciliation.
- Preserve existing payment activity and historical records.

### Testing
- Isolated API acceptance test passed for migration compatibility, invoice allocation, unallocated payments, refunds, cross-job validation, payment edits and deletions.
- Node syntax checks passed for the migration and both payment/invoice services.
- FinancePage JSX parse check passed.
- Production build and full local release checks remain required before deployment.

---
## BizziBuddi â€” Production Task Persistence and Readiness Fix

### Fixed
- Persist production task creation, completion, and removal.
- Prevent completed task lists from incorrectly changing a job's status to Ready.
- Improve Production section navigation and work-item access.

### Testing
- Production build passed with Vite 8.1.0.
- Acceptance tests passed for task creation, completion, and removal after browser refresh.
- Production navigation, stage and due-date display, and readiness behaviour passed manual acceptance testing.

## BizziBuddi Finance - Invoice Deletion Rejection Message

### Fixed

- Display the server's invoice deletion rejection message inside the confirmation dialog when deletion is refused.
- Add accessible alert semantics so the reason for the rejection is announced to assistive technologies.
- Preserve existing protections against deleting invoices with recorded payments or payment activity history.

### Testing

- Production build passed.
- Lint completed with zero errors and 86 warnings.
- Workflow contract checks passed.
- Production release checks passed.

---

## BizziBuddi Finance â€” Clear Invoice Deletion Warning

### Fixed

- Make the invoice deletion confirmation explicitly warn that invoices with recorded payments or payment activity cannot be deleted.
- Explain that BizziBuddi preserves the invoice and payment records when payment history exists, before the user proceeds.

### Testing

- Confirmation copy updated; local build, workflow checks, and the payment-history deletion acceptance test must be rerun before release.

---

## BizziBuddi Finance â€” Invoice API Payment-History Protection

### Fixed

- Added the payment-history guard to the invoice API actually used by Finance, rather than relying on the separate BizziBuddi account service.
- Check the live payment total, persisted paid amount, linked-job payments and retained timeline events inside a SQLite write transaction, including after a payment record is removed.
- Keep invoices with recorded payment activity intact and return a clear rejection message to the Finance screen.
- Make the invoice deletion confirmation explicit and bring the visible error message into view when deletion is refused.

### Testing

- Production build and workflow contract checks passed before this API correction.
- Authenticated invoice deletion acceptance test passed against an isolated production-mode server.
- Deletion of an invoice with recorded payment history correctly returned HTTP 400.
- Verified that the invoice and its associated payment record remained intact.
- Test executed against data/invoice-delete-test, without modifying the production database.

---

## BizziBuddi Finance â€” Invoice Payment-History Protection

### Fixed

- Perform invoice edits inside a SQLite write transaction so the invoice total and recorded-payment total are checked and saved atomically.
- Perform invoice deletion checks and deletion inside a SQLite write transaction to prevent concurrent payment changes from bypassing the safeguards.
- Prevent deletion of invoices that have payment audit activity, even when a payment was subsequently removed, so the historical record is not orphaned.
- Preserve the existing rule that invoice totals cannot be reduced below payments already recorded.
- Show a clear server response explaining why an invoice with payment activity must be retained.

### Testing

- Reviewed the existing authenticated invoice routes and payment audit source-key formats.
- Local build and authenticated Finance acceptance tests still need to run in the project environment.

---

## BizziBuddi Finance â€” Invoice Edit and Delete Handler Fix

### Fixed

- Moved invoice edit, cancel, save and delete handlers into the Finance panel that owns their state and callbacks.
- Fixed invoice Edit and Delete clicks failing because their handlers were scoped inside a different component.
- Automatically scrolls the selected invoice edit form into view, with clearance below the sticky workspace navigation.

---

## BizziBuddi Finance â€” Invoice Scroll Visibility

### Improved

- Increased the clearance below the sticky workspace navigation to 48px for Finance â†’ Invoices navigation, the Add Invoice form, and the focused invoice card.
- Increased scroll-margin spacing on invoice navigation, form, and card targets so browser-driven scrolling also avoids the sticky navigation.
- Preserved existing invoice creation, invoice highlighting, and navigation behaviour.

---

## BizziBuddi Finance â€” Invoices Navigation Scroll

### Fixed

- Connected the Finance â†’ Invoices submenu to the top **+ Add Invoice** button.
- Removed the duplicate invoice-list target ID so navigation scrolls to the intended action, including when the invoice list is empty.
- Preserved existing invoice creation, list rendering and post-save focus behaviour.

---

## Finance â€” Invoice Form and Navigation Restoration

### Fixed
- Make both **+ Add Invoice** actions scroll to the newly opened invoice form.
- Restore the optional invoice Description field when creating an invoice and submit its value to the API.
- After creating an invoice, close the form and scroll to the new invoice card, highlighting it for visibility.
- Preserve the existing Edit and Delete invoice actions and confirmation flow.

### Testing
- Source-level checks completed against the branch content; local build and browser acceptance testing still need to run.

---

## Finance â€” Invoice Management Fixes

### Fixed
- List newest invoices first consistently in the API and account UI.
- Added invoice editing with server-side validation that prevents reducing an invoice total below recorded payments.
- Added invoice deletion with a server-side guard against deleting invoices that have recorded payments.
- After saving an invoice edit, scroll to and highlight the updated invoice card.
- Move the invoice editor below and slightly indented from its invoice card, with a clearer accent panel.
- Strengthen the selected invoice card's cyan border and glow for easier visual tracking.
- Replace the browser delete prompt with a BizziBuddi-styled confirmation modal; retain the server-side payment-history deletion guard.
- Keep invoice cards and their editor panels in a single vertical flow, and restore a prominent **+ Add Invoice** action above the invoice list.

### Testing
- Source-level checks pending; run the project build and Finance acceptance tests in the local development environment.

---

## BizziBuddi â€” Ask Buddi Live Follow-ups and Header Layout

## BizziBuddi â€” Weather and Time Follow-up Improvements

### Improved
- Retain resolved city and region context across weather and time follow-up questions.
- Recognise seven-day forecast requests and preserve forecast intent.
- Route day-only follow-ups after time questions to weather forecasts.
- Recognise local date and day questions in live-information requests.

### Testing
- Production build passed with Vite 8.1.0.
- Verified the live weather endpoint returns current conditions for Brisbane.
- Verified the live time endpoint returns local-time information for Sydney.
- Browser follow-up tests previously confirmed location retention, rain probabilities, specific-day temperatures, weekly forecasts, and time follow-ups.
- Deployment readiness and final release acceptance remain outstanding.

---


### Fixed
- Preserve live-information intent for short follow-ups such as a city name or â€œCurrent weather â€” Brisbaneâ€ when weather is already being discussed.
- Carry the original question to the weather service so rain-likelihood questions can be answered directly using the forecast's daily precipitation probability.
- Keep live-information lookup failures visible rather than silently falling back to business-only answers.

### Improved
- Placed â€œHi, Iâ€™m Buddiâ€ and â€œHow can I help today?â€ in a shared responsive header row on wider screens, stacking naturally on narrow screens.
- Kept the question composer directly beneath the header and the conversation below it.

### Testing
- Changes committed to GitHub; local build and browser acceptance tests still need to run in the project environment.

---

## BizziBuddi â€” Live Information Foundation: World Clock and Weather

### Added

- Added a dedicated live-information endpoint for current local time and weather/short forecasts, separate from business-record actions and general AI responses.
- Added city lookup with time-zone-aware clock responses and current weather plus a three-day forecast, including temperatures, wind, humidity, and precipitation.
- Routed clear time and weather questions from Ask Buddi to live data rather than relying on model-generated guesses.
- Kept the endpoint extensible for additional live-information providers and categories.

### Notes

- Live lookups require a city or town; when the location is missing, Buddi asks the user to specify one.
- Weather data is provided by Open-Meteo. Internet access is required on the server.
- This commit has not been locally built or browser-acceptance-tested in this environment.

---

## BizziBuddi â€” Ask Buddi Welcome and Optional Suggestions

### Improved

- Simplified the welcome message and placed the question composer immediately beneath it.
- Moved frequently asked questions below the composer and made them collapsed by default behind â€œShow frequently asked questionsâ€.
- Kept normal Ask Buddi opening idle; explicit dashboard prompts and clicked suggestions continue to submit as intended.
- Preserved conversation history, business-aware responses, and existing navigation actions.

---

## BizziBuddi â€” Finance and Invoice Lifecycle Acceptance

### Verified

- Completed the Finance acceptance workflow for recording, editing, and removing expenses, including removal confirmation and persistence after refresh.
- Verified payment activity for recording, editing, and removing payments, including invoice-balance recalculation and audit history.
- Completed the invoice lifecycle check for INV-478174: created a $40.00 invoice, recorded $15.00 and $25.00 payments, and confirmed the invoice reached Paid with a $0.00 balance.
- Reconciled cashflow figures during testing: $165.00 received, $12.00 temporary test expense, $153.00 net while the expense existed, and $165.00 net after removal.

---

## BizziBuddi â€” Payment Edit Initialization Fix

### Fixed

- Calculate payment edit differences before opening the database transaction, preventing a temporal-dead-zone error when saving payment edits.
- Keep the payment-updated activity event inside the same transaction as the payment and invoice update.

---

## BizziBuddi â€” Atomic Payment Audit Events

### Fixed

- Record payment-created, payment-updated, and payment-removed activity events within the same database transaction as the corresponding payment and invoice changes.
- Roll back the payment/invoice mutation if its audit event cannot be recorded, preventing a failed request from leaving a changed payment without its matching activity entry.
- Preserve existing payment validation, invoice balance recalculation, and Payment Activity details.

---

## BizziBuddi â€” Overdue Invoice Due Signal

### Fixed

- Display â€œPayment overdueâ€ for unpaid invoices whose due date has passed, even if their stored status is still â€œPart Paidâ€ or another non-paid status.
- Preserve â€œDue todayâ€ and â€œDue soonâ€ labels for invoices that have not passed their due date.

---

## BizziBuddi â€” Finance Submenu Label Visibility

### Changed

- Allocated more horizontal space to the Finance submenu.
- Gave â€œExpenses & Outgoingsâ€ additional width so the full label is visible instead of being truncated.
- Preserved the existing compact submenu layout for other sections.

---

## BizziBuddi â€” Branded Expense Removal Confirmation

### Changed

- Replaced the browser-native expense deletion prompt with a branded, accessible confirmation dialog.
- Show the expense amount, date, category and description before removal.
- Require an explicit â€œYes, remove expenseâ€ action; â€œKeep expenseâ€ cancels without changing records.
- Keep the dialog open during the request and show any removal error in the dialog.
- Do not dismiss the dialog when clicking the backdrop or pressing Escape.

---

## BizziBuddi â€” Expense Recording HTTP 500 Fix

### Fixed

- Registered the expense-recorded, expense-updated and expense-removed event types in the automation event validator.
- Prevented valid expense actions from failing when their follow-up activity event is written.
- Kept expense activity in the existing business timeline and audit flow.

---

## BizziBuddi â€” Workspace Scroll Target Reliability

### Fixed

- Extended the anchor-target wait so navigation does not give up while a view is still mounting its content.
- Used an immediate, sticky-navigation-aware scroll once the requested target exists, avoiding a delayed smooth-scroll landing on the wrong section.

---

## BizziBuddi â€” Reports Navigation Target

### Fixed

- Changed the Insights â†’ Reports submenu target from the lower report-summary cards to the report-period selector at the start of Reports.
- Kept the existing sticky-navigation offset so the period controls remain visible after navigation.

---

## BizziBuddi â€” Reports Period Selection Stability

### Fixed

- Kept the full Reports interface mounted while a selected date range reloads, preventing the page height from collapsing and the viewport from jumping.
- Highlighted the selected reporting period and added an inline loading status while its figures refresh.
- Preserved the last successfully loaded report if a later period request fails, with a visible error message.
- Disabled exports until the displayed report matches the currently selected period, preventing downloads of stale figures.

---

## BizziBuddi â€” Reports Date Ranges and Export Formats

### Added
- Added report periods for this month, last month, last three months, current Australian financial year, selectable prior financial years, custom dates, and all-time activity.
- Added period-based counts and financial activity while keeping current balances and workload clearly identified as current snapshots.
- Made monthly statistics follow the selected period, including historical financial years.
- Added PDF (print-to-PDF) and JSON export alongside CSV; exports include selected-period context.

### Notes
- PDF export uses the browser print dialog; choose â€œSave as PDFâ€.
- No third-party PDF dependency was added.

## BizziBuddi â€” Reference Logo Integration

### Changed

- Added a dedicated reference-matched BizziBuddi logo asset.
- Dark-surface logo rendering now uses the new approved artwork.
- Preserved the existing light-surface logo rendering.
- The gold sections now follow the supplied reference's visual placement and proportions.

## BizziBuddi â€” Final Gold Arc Reference Match

### Fixed

- Rebuilt both gold segments directly from the supplied reference geometry.
- Gold now uses the same circular centre and outer radius as the coloured ring.
- Matched the reference inner radius and segment angles.
- The second gold segment ends at the exact bottom datum of the white mark.
- Removed the previous independently guessed gold geometry.

## BizziBuddi â€” Gold Bars Traced From Reference

### Fixed

- Replaced the gold geometry with traced annular sectors from the supplied reference image.
- Gold bars now use the same 65/42 outer and inner radii as the coloured ring.
- Matched the reference's two lower-right segment angles and spacing.
- Preserved the existing white mark, cyan segment and blue segments.

## BizziBuddi â€” Gold Reference Geometry

### Fixed

- Matched gold bar thickness to the blue ring and the visual weight of the white mark.
- Positioned the two gold segments using the measured lower-right angles from the approved reference.
- Kept the same inner and outer ring radii and consistent segment gap.
- Preserved the lower gold endpoint at the white curve baseline.

## BizziBuddi â€” Gold Bar Width Correction

### Fixed

- Matched the gold bars to the same radial width as the blue/cyan arc.
- Removed the previous oversized gold geometry.
- Kept the gold as rounded continuation segments in the lower-right of the circular mark.

## BizziBuddi â€” Gold Baseline Alignment

### Fixed

- Extended the gold lower arc to the same bottom datum as the white BizziBuddi mark.
- Preserved the rounded gold segment construction and lower-right placement.
- Kept the white mark and upper coloured arc unchanged.

## BizziBuddi â€” Gold Arc Reference Match

### Fixed

- Matched the gold segments to the supplied approved logo reference.
- Gold now occupies the lower-right continuation of the same circular band as the blue segments.
- Gold uses the exact same inner radius, outer radius and centre as the rest of the coloured arc.
- Removed the previous downward/out-of-line gold geometry.

## BizziBuddi â€” Approved Gold Logo Geometry

### Changed

- Updated the BizziBuddi logo to match the approved reference design.
- The two gold segments now continue the existing rounded blue ring with the intended lower-right placement.
- Preserved the white mark, clock hands, cyan segment and blue segments.
- Established this geometry as the current shared BizziBuddi logo component.

## BizziBuddi â€” Gold Arc Inline Alignment

### Fixed

- Reworked the two gold segments so their inner and outer edges follow the same arc as the blue segments.
- Matched the gold segment thickness to the existing coloured ring.
- Kept the white mark unchanged.

## BizziBuddi â€” Unified Colour Arc Geometry

### Fixed

- Rebuilt the complete cyan, blue and gold arc as one consistent geometric system.
- All five coloured segments now share the same centre and inner/outer radii.
- Gold segments follow the same rounded construction as the blue segments instead of using independent shapes.

## BizziBuddi â€” Gold Arc Continuation Fix

### Fixed

- Rebuilt the gold segments as direct continuations of the existing blue arc.
- Matched the blue arc's centre, radii, segment proportions and spacing.
- Updated the reusable icon artwork to use the same corrected geometry.

## BizziBuddi â€” Gold Arc Alignment Correction

### Fixed

- Reconstructed both gold segments from the exact centre and inner/outer radii used by the blue arc.
- Matched the gold curvature and segment geometry to the existing blue construction.
- Restored consistent radial alignment through the full coloured arc.

## BizziBuddi â€” Gold Arc Final Geometry

### Fixed

- Rebuilt the gold lower segments using the same circular geometry as the blue arc.
- Matched the segment thickness, curvature and spacing to the existing blue construction.
- Balanced the second gold segment so the lower arc reads as one continuous designed system.

## BizziBuddi â€” Gold Arc Proportion Polish

### Changed

- Increased the visual size of the lower gold arc so it carries comparable weight to the blue segments.
- Preserved the circular alignment, segment gaps and bottom alignment with the white mark.
- Kept the overall logo proportions unchanged.

## BizziBuddi â€” Gold Logo Geometry Fix

### Fixed

- Corrected the lower gold arc geometry so the gold segments follow the circular construction of the blue arc.
- Aligned the final gold segment's lower edge with the bottom edge of the white BizziBuddi mark.
- Preserved the intentional gaps between colour segments.

## BizziBuddi â€” Gold Arc Logo

### Changed

- Updated the shared BizziBuddi logo component with the new gold lower arc.
- Added two gold segments that align with the lower edge of the white mark.
- Added reusable SVG logo artwork to src/assets/.
- Preserved the existing cyan, blue and white brand colours.

## BizziBuddi â€” Flush-Top Landing Alignment

### Changed

- Removed the remaining top page padding from the account landing screen.
- Tightened the hero's top margin so the BizziBuddi header begins directly at the top edge.
- Preserved the compact landing layout while removing the final visible top gap.

## BizziBuddi â€” Top-Aligned Account Landing

### Changed

- Moved the account landing content closer to the top of the viewport.
- Tightened the header-to-hero spacing so the BizziBuddi brand and primary account message appear immediately.
- Preserved the compact hero and navigation styling.

## BizziBuddi â€” Compact Landing Hero

### Changed

- Further reduced the account landing page's vertical footprint.
- Tightened header, hero, headline, supporting copy, status badge and navigation spacing.
- Reduced typography and padding so the application entry controls appear much sooner in the viewport.

## BizziBuddi â€” Account Landing Space Polish

### Changed

- Reduced excessive vertical spacing around the account landing header and hero.
- Tightened the hero heading, supporting copy and account-status badge.
- Reduced navigation spacing and button footprint.
- Preserved the existing branding, hierarchy and functionality while making the first viewport substantially more compact.

## BizziBuddi â€” First-Run Welcome

### Added

- Added a dedicated first-run welcome screen immediately after a new business completes account setup.
- Presents the four key starting actions: add a person, create a job, schedule something and set up Finance.
- Added direct **Start with Add a person**, **Getting Started**, **Ask Buddi** and **I'll explore on my own** actions.
- Focuses the first-run experience by hiding the normal workspace navigation and marketing hero until the user chooses where to go.
- Keeps the existing Dashboard first-day state as a persistent fallback after the first-run screen is dismissed.

## BizziBuddi â€” First-Day Dashboard Empty State

### Added

- Added a dedicated first-day dashboard state for brand-new businesses.
- Provides direct actions for People, Jobs, Calendar and Finance.
- Keeps the optional Getting Started guide and Ask Buddi available from the empty state.
- Automatically gives way to the normal operating dashboard once business data exists.

## BizziBuddi â€” Invoice Lifecycle

### Added

- Added explicit **Draft â†’ Issued â†’ Part Paid â†’ Paid / Overdue** invoice lifecycle handling.
- New invoices can now be saved as **Draft** or **Save & issue**.
- Draft invoices cannot accept payments until they are issued.
- Added an **Issue invoice** action for draft invoices.
- Existing payment logic continues to derive **Part Paid**, **Paid** and **Overdue** states from recorded payments and due dates.

---

## BizziBuddi â€” Payment Activity After Removal

### Fixed

- Kept the live Payment History separate from the audit trail after a payment is removed.
- PAYMENT ACTIVITY now remains visible when the removed payment is no longer part of the invoice's live payment records.
- Preserved the existing persisted **Payment Removed** audit event and event count.

---

## BizziBuddi â€” Finance Confirmation & Submenu Scrolling

### Fixed

- Replaced the browser-native payment removal confirmation with an in-app BizziBuddi confirmation dialog.
- Keeps payment removal clearly tied to the invoice, amount, date and payment method.
- Added a clear **Keep payment** cancellation action and explicit **Remove payment** confirmation.
- Fixed workspace submenu scrolling so Finance items scroll to their relevant sections without immediately jumping back to the top.
- Made the Finance Payments anchor unique so the Payments submenu reliably lands on the payment history area.

## BizziBuddi â€” Finance Confirmation & Submenu Navigation

### Fixed

- Replaced the browser-native payment removal confirmation with an in-app confirmation dialog showing the payment amount, invoice, date and method.
- Added clear **Keep payment** and **Remove payment** actions before deletion.
- Added a stable Finance â†’ Payments scroll anchor so the Payments submenu navigates directly to payment history.

## BizziBuddi â€” Payment Confirmation & Finance Navigation

### Improved

- Replaced the browser-native payment removal confirmation with a BizziBuddi confirmation dialog showing the payment amount, invoice, date and method.
- Added explicit **Keep payment** and **Remove payment** actions.
- Preserved the Payment Activity audit trail when a payment is removed.
- Finance submenu targets continue to use the workspace section scrolling system for Revenue, Invoices, Payments, Expenses & Outgoings and Cashflow Outlook.
- Fixed the Finance panel render introduced while adding the confirmation dialog.

## BizziBuddi â€” Payment Confirmation & Finance Navigation Polish

### Improved

- Replaced the browser-native payment removal confirmation with an in-app BizziBuddi confirmation dialog.
- Shows the payment amount, invoice, date and payment method before removal.
- Provides clear **Keep payment** and **Remove payment** actions.
- Preserves the existing Payment Activity audit trail.
- Fixed the payment confirmation dialog placement so it only exists within Finance.
- Connected the Finance **Payments** submenu to the relevant payment-history section.
- Preserved submenu scrolling for Revenue, Invoices, Expenses and Cashflow.

---

## BizziBuddi â€” Finance Confirmation & Navigation Polish

### Improved

- Replaced the browser-native payment removal prompt with a polished in-workspace confirmation dialog.
- Added a clear payment summary, invoice, date, method and balance-recalculation warning.
- Added deliberate **Keep payment** and **Remove payment** actions, with backdrop dismissal.
- Made Finance payment navigation target the payment history section.
- Added reliable scroll targets for the People, Jobs, Calendar and Production submenu items.
- Preserved the existing sticky workspace navigation and smooth section scrolling.

---

## BizziBuddi â€” Acceptance Test Form & Navigation Fixes

### Fixed

- Added **Client since** to the person/client form and persisted it in the account database.
- Added **Shoe size** to the measurement snapshot form and persisted it with measurements.
- Added a **Description** field to job/garment creation and editing, with database persistence.
- Fixed the job creation production-record insert that was causing the **column index out of range** error.
- Reset workspace navigation to the top when opening a workspace view without a specific scroll target.

---

## BizziBuddi â€” Logical Logout Navigation

### Fixed

- Added a clear **Log out** action to the authenticated Account submenu.
- Connected the navigation action to the existing server-backed logout flow.
- Preserved the existing session cleanup and return-to-login behaviour.
- Added workflow-contract coverage so authenticated logout remains discoverable and wired.

---

## BizziBuddi First-Day Dashboard

### Added

- Added a dedicated empty-business dashboard state for brand-new BizziBuddi accounts.
- Provides direct first actions for People, Jobs, Calendar and Finance.
- Keeps the Getting Started guide and Ask Buddi immediately accessible.
- Automatically gives way to the normal operating dashboard as real business data is added.

## BizziBuddi Getting Started Wizard

### Added

- Added an optional first-day Getting Started guide to the authenticated BizziBuddi dashboard.
- Guides new businesses through adding a person, creating a job, scheduling an appointment, adding an invoice and meeting Buddi.
- Shows live completion progress based on the real account workspace.
- Keeps the guide skippable so experienced users can work normally.
- Keeps the guide available from the dashboard for returning users.

## BizziBuddi â€” Business Setup 2.0\n\n### Added\n\n- Reworked first-run Business Setup into a four-step onboarding flow.\n- Step 1 captures business name and business type, including Other / custom.\n- Step 2 lets the business owner review and customise People, Work and Appointment terminology.\n- Step 3 previews industry starter custom fields and allows unwanted fields to be removed before entering the workspace.\n- Step 4 provides a final configuration summary before opening the workspace.\n- Starter configuration is persisted through the existing business profile and custom-field APIs.\n\n---\n\n## BizziBuddi â€” CSV Export Parse Fix\n\n### Fixed\n\n- Corrected the malformed CSV line-join string in `BizzibuddiAccountPage.jsx`.\n- Restored valid JavaScript syntax for report CSV generation.\n\n---\n\n## BizziBuddi â€” Authentication Error UX\n\n### Improved\n\n- Login and account-creation errors now appear prominently inside the authentication card.\n- Server errors such as duplicate email/username are shown immediately without requiring the user to scroll back to the top.\n- Missing credentials and invalid email/password input are validated before submission with clear, field-specific messages.\n- Authentication error feedback uses an assertive accessible alert and automatically brings the message into view.\n\n---\n\n## BizziBuddi Demo â€” Feedback Parse Fix\n\n### Fixed\n\n- Corrected the Demo workspace source formatting introduced during the action-feedback timer fix.\n- Restored the 4-second visible action feedback timer without invalid escaped line breaks.\n\n---\n\n## BizziBuddi Demo â€” Action Feedback Visibility\n\n### Fixed\n\n- Demo action feedback now remains visible for 4 seconds instead of being cleared immediately.\n- Rapid successive actions replace the previous notice cleanly without stacking timers.\n- The feedback notice remains sticky and visually prominent while navigating the Demo workspace.\n\n\n---\n\n## BizziBuddi Demo Action Feedback

### Changed

- Improved the Demo action feedback message so actions are clearly acknowledged.
- Added a consistent **Demo action** status treatment for temporary changes.
- Reset Demo now explicitly confirms that the original sample business was restored and the real account was untouched.
- Demo mutations now reinforce that they are temporary and isolated from the real account.

---

## BizziBuddi Business Type â€” Other / Custom

### Added

- Added **Other / custom** as a business-type option for businesses that do not fit the available industry templates.
- Uses the flexible General terminology without imposing industry-specific starter fields.
- Available during onboarding and in Account â†’ Business Profile.

---

## BizziBuddi Business Setup Selector Fix

### Fixed

- Restored the Business Setup **Business type** selector options when the business-profile response does not include the industry list.
- Corrected the authenticated workspace profile query so the saved business type and terminology are returned consistently.
- Kept the existing industry templates and custom-field workflow unchanged.

---

## BizziBuddi Demo Sandbox â€” Proper Data Entry UX

### Changed

- Replaced browser prompt dialogs with proper inline demo forms.
- Added a clear **Add a person** form at the top of the Demo People workspace with Name, Email and Phone fields.
- Added equivalent inline forms for demo Jobs, Appointments and Custom Fields.
- Added inline remove confirmation instead of browser confirm dialogs.
- Kept all demo mutations strictly inside the isolated in-memory demo dataset.
- Made it explicit that demo records never write to the authenticated People, Jobs, Calendar or other account workspaces.

---

## BizziBuddi Demo Sandbox 2.0

### Added

- Converted Explore BizziBuddi from a read-only sample view into an interactive temporary sandbox.
- Added temporary demo People creation/removal.
- Added temporary demo Jobs creation/removal and status cycling.
- Added temporary demo Appointments.
- Added temporary Production task interaction.
- Added temporary Custom Field creation.
- Added dynamic demo Buddi priorities based on sandbox changes.
- Added prominent Reset Demo / Restore Original Sample Business controls.
- Confirmed sandbox actions do not call BizziBuddi APIs or write to the production database.

---

## BizziBuddi Universal Business Foundation

### Added

- Added an isolated Explore BizziBuddi demo workspace with realistic sample People, Jobs, Calendar, Finance, Production, Automation, custom-field and Buddi examples.
- Added configurable business profiles with industry starting templates for general business, dressmaking, hairdressing, tattoo studios, schools, trades and consulting.
- Added configurable business terminology so industry language can sit above the shared BizziBuddi core.
- Added persistent custom-field definitions and values for People, Jobs, Appointments and Invoices.
- Added Account â†’ Business Profile configuration for selecting an industry template and adding custom fields.
- Kept demo data isolated from real BizziBuddi account storage.

### Changed

- BizziBuddi account data now exposes business type and terminology configuration alongside existing account information.

---

## BizziBuddi Clean Start / Business Reset

### Added

- Added a secure **Account â†’ Start fresh** business-data reset workflow.
- Requires the explicit confirmation phrase **START FRESH** before deletion.
- Creates a full database safety backup before clearing account data.
- Clears account-scoped People, Jobs, Calendar, Finance, Expenses, Production, Production Templates, Production Time, Measurements and Automation data.
- Preserves the BizziBuddi account, login, membership and business identity.
- Removed the legacy local-demo reset from the Dashboard.
- Replaced development-preview wording with production-ready account language.

## People Client Calendar Snapshot

### Added

- Added a Calendar snapshot to the People Client Overview.
- Shows upcoming appointments and fittings linked to the selected person.
- Shows appointment date/time, title and linked job where available.
- Added direct **Open** actions for individual bookings and an **Open calendar** action for the next booking.
- Keeps calendar changes in the Calendar workspace while the People overview remains read-only.

## People Client Production Snapshot

### Added

- Added a Production snapshot to the People Client Overview.
- Shows the client's current production job, stage and due date.
- Added direct **Open production** navigation for the linked job.
- Keeps production data read-only from the People workspace.

## People Client Payment Snapshot

### Added

- Added payment activity to the People Client Overview.
- Shows total payments received and payment count across linked invoices.
- Shows the latest payment date plus recent payment method, invoice, description and amount.
- Uses the existing invoice payment data, keeping the People view read-only and Finance as the place for payment changes.

## People Client Finance Snapshot

### Added

- Added a Finance snapshot to the People Client Overview.
- Shows linked invoice count, invoice totals and outstanding balance.
- Shows up to three recent linked invoices with status, amount and balance due.
- Added direct **Open finance** / **View invoices** actions using the existing Finance view.

## People Client Overview

### Added

- Added a focused Client Overview panel from the People workspace.
- Clicking a person's name now surfaces their contact details, jobs, next booking and outstanding balance.
- Added quick access to the latest job, timeline, measurements and recent activity.
- Kept the existing People cards and actions available underneath the overview.

## BizziBuddi Help Rail Text Direction

### Changed

- Reversed the vertical text direction on the fixed Ask Buddi and Help rail.
- Kept **Ask Buddi** as the top action and **Help** as the lower action.
- Preserved the existing icons, click behaviour, active states and mobile horizontal layout.

## People Upcoming Booking Accuracy

### Fixed

- People card booking snapshots now ignore past appointments when selecting the next booking.
- The displayed booking is now the nearest booking from today onward.

## People Client Relationship Snapshot

### Added

- Added at-a-glance job status, next booking and outstanding balance information to People cards.
- Used the nearest upcoming booking for each person.
- Calculated outstanding balance from linked invoice balances.
- Preserved existing People actions and responsive card structure.

## People Primary Action Polish

### Changed

- Made the most relevant action on each People card visually prominent.
- People with jobs now show a direct **Open job** primary action.
- People without jobs now use **Timeline** as the primary action.
- Kept Timeline, Measurements, Edit and Delete available as secondary actions.

## People Relationship Summary

### Added

- Added compact Jobs, Bookings and Invoices relationship badges to each People card.
- Made each person's current business relationship easier to scan without opening their timeline.
- Preserved all existing Timeline, Measurements, Edit and Delete actions.

## People Summary Card Formatting Fix

### Fixed

- Separated People summary labels, counts and descriptions into clear vertical rows.
- Prevented summary text from running together on desktop layouts.
- Preserved the existing three-card responsive layout and People metrics.

## BizziBuddi People Parse Error Hotfix

### Fixed

- Corrected the People form conditional introduced by the workspace landing polish.
- Restored valid JSX conditional syntax so Vite/OXC can transform the page successfully.

## BizziBuddi People Workspace Landing Polish

### Changed

- Added a clearer People workspace hero with direct Add a person action.
- Added People, With Jobs and With Bookings summary metrics for quick orientation.
- Clarified how People connects to jobs, appointments, finance and production.
- Added narrow-screen responsive treatment for the People header and summary.
- Preserved existing search, editing, timeline, measurements and deletion workflows.

## BizziBuddi Today Responsive Polish

### Changed

- Added a dedicated responsive treatment for the completed Today operating view.
- Tightened panel padding and heading scale on narrow screens.
- Stacked Today information grids cleanly at tablet/mobile widths.
- Kept the summary metrics compact and readable in a two-column mobile layout.
- Preserved existing navigation, actions and desktop presentation.

## BizziBuddi Today Dashboard Completion Pass

### Changed

- Tightened the spacing between the Today dashboard's major sections.
- Reduced panel padding and grid gaps for a cleaner operating-view rhythm.
- Preserved the existing Today hierarchy, content, actions and responsive layout.

## BizziBuddi Today Business Health States

### Changed

- Added clear Good, Watch and Neutral state badges to Business Health metrics.
- Improved the visual hierarchy between each metric's state, value and detail.
- Preserved the existing descriptive health calculations and data.

## BizziBuddi Today Notifications Polish

### Changed

- Added clear Urgent, Attention and Today status badges to notifications.
- Strengthened notification title hierarchy and action visibility.
- Preserved existing Open and Dismiss behaviour and notification filtering.

## BizziBuddi Today Recent Activity Categories

### Changed

- Added clear category badges to Recent Activity for Finance, Jobs, Calendar, Production and Automation.
- Matched each activity category with a distinct visual treatment for faster scanning.
- Preserved existing activity ordering, timestamps and navigation actions.

## BizziBuddi Today Workflow Status Polish

### Changed

- Added clear workflow status badges for Overdue, Tasks Outstanding, Stage Update Needed and Waiting.
- Combined workflow blockers into one compact, scannable list while avoiding duplicate jobs.
- Preserved direct job navigation from every workflow item.

## BizziBuddi Today Due Soon Polish

### Changed

- Added clearer relative deadline labels for invoices and production deadlines: Today, Tomorrow and This week.
- Kept the underlying due dates visible for precise reference.
- Preserved existing Finance and Jobs navigation actions.

## BizziBuddi Today Schedule Grouping

### Changed

- Split today's appointment view into a clearer Now and Today presentation.
- Added current-hour detection for appointments with recognisable times.
- Kept today's appointments sorted by time for easier scanning.
- Preserved the existing Due Soon and Workflow views and their actions.

## BizziBuddi Today Priority Card Polish

### Changed

- Added clear urgency badges to Today priority cards: Urgent, Attention, Today and Next.
- Added a simple priority position indicator so the queue is easier to scan.
- Improved priority-card text hierarchy and detail readability without changing the underlying intelligence or actions.
- Preserved existing priority ordering, deep links and action handlers.

## BizziBuddi Today Operating View Command Bar

### Added

- Added a compact Today command bar to the main business operating view.
- Shows the current day prominently and provides direct jumps to Priorities, Upcoming and Attention.
- Added live counts for priority actions, today's appointments and active attention items.
- Preserved the existing sticky navigation, deep links and no-horizontal-scroll behaviour.

## BizziBuddi Today Navigation Polish

### Changed

- Verified the Today submenu now provides four distinct daily operating views: Overview, Priorities, Upcoming and Attention.
- Kept Overview focused on the current business picture and highest-priority actions.
- Kept Priorities focused on actionable items requiring follow-up.
- Kept Upcoming focused on today's schedule and near-term due work.
- Kept Attention focused on active notifications with open and dismiss actions.
- Preserved existing deep links, sticky navigation, in-page scrolling and no-horizontal-scroll safeguards.

## BizziBuddi Account Submenu Polish

### Changed

- Verified and completed the Account submenu with Plans, Membership and Account destinations.
- Kept Plans linked to the membership/pricing view and Membership linked to the account membership section.
- Kept Account linked to the account details section.
- Preserved the balanced submenu sizing, sticky navigation and no-horizontal-scroll safeguards.

## BizziBuddi Assist Submenu Polish

### Changed

- Applied and verified the balanced submenu treatment for Assist: Buddi and Automation.
- Kept the two Assist items evenly distributed within the existing Assist navigation span.
- Preserved existing Assist routes, sticky navigation and no-horizontal-scroll safeguards.

## BizziBuddi Insights Submenu Polish

### Changed

- Applied the balanced submenu sizing treatment to Insights: Reports, Performance and Trends.
- Kept the three Insights items evenly distributed within the existing Insights navigation span.
- Preserved existing Insights routes, anchors, sticky navigation and no-horizontal-scroll safeguards.

## BizziBuddi Work Submenu Polish

### Changed

- Applied the balanced submenu sizing treatment to Work: People, Jobs, Calendar and Production.
- Kept each Work item evenly distributed within the existing Work navigation span.
- Preserved the existing Work routes, anchors, sticky navigation and no-horizontal-scroll safeguards.

## BizziBuddi Finance Overlap Fix and Today Submenu Polish

### Changed

- Fixed the Finance submenu sizing so Expenses & Outgoings no longer overlaps Cashflow Outlook.
- Applied border-box sizing and contained text rendering to the balanced Finance controls.
- Applied the same balanced-width treatment to the Today submenu for a cleaner, more consistent navigation row.
- Added full-label hover titles for submenu items while preserving the existing labels, routes, sticky behaviour and no-horizontal-scroll safeguards.

## BizziBuddi Finance Submenu Balance

### Changed

- Balanced the five Finance submenu controls across the available Finance navigation area.
- Kept Finance items visually consistent while allowing the longer Expenses & Outgoings label to remain contained.
- Preserved existing Finance labels, routes, anchors, sticky behaviour and no-horizontal-scroll safeguards.

## BizziBuddi Finance Navigation Terminology

### Changed

- Renamed the Finance submenu's Overview item to Revenue to reflect its destination more directly.
- Renamed Expenses to Expenses & Outgoings for clearer financial terminology.
- Renamed Cashflow to Cashflow Outlook to better describe the linked cashflow view.
- Preserved all existing Finance routes, anchors, sticky navigation behaviour and no-horizontal-scroll safeguards.

## BizziBuddi Workspace Navigation â€” Responsive No-Scroll Polish

### Changed

- Added a compact three-column workspace menu layout below 900px.
- Added a two-column workspace menu layout on narrow screens.
- Let contextual submenus use the full available width on smaller screens instead of preserving desktop column offsets.
- Reduced navigation button sizing at phone widths while keeping all menu items accessible.
- Preserved the sticky navigation and the no-horizontal-scroll requirement.

---

## BizziBuddi Workspace Navigation â€” Compact Sticky No-Scroll Refinement

### Changed

- Kept **FINANCE** as the primary label for the money-management section.
- Made the outer workspace navigation shell the single sticky container, avoiding nested sticky behaviour.
- Kept the primary menu and contextual submenu visually connected as one compact navigation unit.
- Explicitly clipped horizontal overflow in the navigation layers so no horizontal scrollbar can be introduced by menu items.
- Preserved all existing submenu destinations and in-page anchor scrolling.

---

## BizziBuddi Workspace Navigation â€” Utility Rail Outside Sticky Nav

### Changed

- Moved the **ASK BUDDI / HELP** rail outside the sticky workspace navigation container.
- Prevented the rail from being positioned relative to the sticky navigation's visual-effects container.
- Kept the utility rail fixed to the viewport with a high stacking order.
- Preserved the sticky primary menu and contextual submenu.

---

## BizziBuddi Workspace Navigation â€” Sticky Utility Rail Fix

### Changed

- Moved the **ASK BUDDI / HELP** utility rail completely outside the sticky workspace navigation DOM.
- Prevented the rail from being trapped inside the sticky navigation's visual effects or appearing over the selected menu.
- Kept the desktop utility rail fixed to the viewport and the compact mobile layout intact.
- Preserved the sticky primary menu and contextual submenu.

---

## BizziBuddi Workspace Navigation â€” Help Rail Placement

### Changed

- Moved the vertical **ASK BUDDI / HELP** utility rail out of the workspace navigation area so it no longer overlaps the selected primary menu or contextual submenu.
- Positioned the utility rail in the clear left-side viewport margin on desktop.
- Preserved the compact bottom utility bar on smaller screens.
- Kept the help rail fixed and available while the workspace navigation remains sticky.

---

## BizziBuddi Workspace Navigation â€” Sticky Help Rail

### Changed

- Kept the main workspace menu and contextual submenu sticky together at the top of the viewport while scrolling.
- Replaced the large inline **ASK BUDDI** / **HELP & SUPPORT** area beneath the navigation with a compact vertical sticky utility rail.
- Kept the help actions available without consuming a large block of workspace height.
- Kept the help rail keyboard- and screen-reader-friendly with labels, titles and accessible button names.
- Added a compact two-button bottom bar for narrow screens instead of allowing the help rail to interfere with the workspace.
- Preserved existing Ask Buddi and Help & Support navigation behaviour.

---

## BizziBuddi Workspace Navigation â€” Compact Sticky Menu

### Changed

- Made the sticky workspace navigation more compact to preserve more vertical space while scrolling.
- Kept the main menu and contextual submenu together as one sticky navigation unit.
- Kept all primary menu sections visible without horizontal scrolling.
- Kept submenu items wrapping within their aligned section rather than introducing a horizontal scrollbar.
- Kept contextual submenus visually close to and aligned beneath the selected main-menu section.
- Preserved the existing contextual destinations and in-page anchor scrolling.

---

## BizziBuddi Workspace Navigation â€” Sticky Fix

### Changed

- Fixed the workspace navigation so the **FINANCE** menu and all contextual submenus remain sticky during page scrolling.
- Changed the account page horizontal overflow handling to `overflow-x: clip`, allowing CSS `position: sticky` to work without introducing a horizontal scrollbar.
- Made the outer workspace navigation shell the single sticky container so the main menu and submenu stay together as one unit.
- Kept the submenu aligned beneath the selected main-menu section and wrapped within the available width.

---
## BizziBuddi Workspace Navigation â€” Sticky, No-Scroll Polish

### Changed

- Kept **FINANCE** as the primary label for the money section.
- Kept the authenticated workspace menu and contextual submenu sticky together while scrolling.
- Removed horizontal overflow from the primary menu so it cannot produce a horizontal scrollbar.
- Kept contextual submenu items wrapped within their aligned section area rather than scrolling sideways.
- Kept the submenu visually attached directly beneath the selected main-menu section.
- Preserved the existing contextual destinations and in-page anchor scrolling.

---
## BizziBuddi Sticky Workspace Navigation

### Changed

- Fixed the JSX parse error introduced while refining the workspace navigation.
- Kept **FINANCE** as the primary money section label.
- Made the main workspace navigation and its contextual submenu sticky so they remain available while scrolling.
- Removed horizontal menu/submenu scrolling and kept submenu items wrapped within their aligned section area.
- Kept submenu destinations connected to their real in-page sections, including Finance reporting, invoices, payments, expenses and cashflow; Reports sections; Account sections; and Today sections.
- Adjusted submenu alignment so each contextual tray sits beneath the selected main section without creating a horizontal scrollbar.
- Adjusted internal anchor scrolling so selected submenu destinations are not hidden beneath the sticky navigation.

---
## BizziBuddi Workspace Navigation â€” Sticky No-Scroll Navigation

### Changed

- Made the authenticated primary workspace menu and contextual submenu sticky together at the top of the workspace while scrolling.
- Kept Finance as the primary money-management label.
- Kept contextual submenu groups aligned beneath the selected primary section.
- Removed horizontal scrolling from the submenu tray so items wrap within their available section rather than showing a scrollbar.
- Preserved the existing in-page submenu destinations for Today, Finance, Insights and Account.

---

## BizziBuddi Workspace Navigation â€” Sticky Finance Navigation

### Changed

- Made the authenticated workspace navigation sticky so the primary menu and contextual submenu remain available while scrolling.
- Kept the Finance label as the primary name for the money-management section.
- Kept contextual submenu groups aligned beneath their selected primary section.
- Removed horizontal overflow from the submenu tray so items wrap rather than creating a horizontal scrollbar.
- Connected the Account submenu's Membership item to the account membership area instead of the Plans page.

---

## BizziBuddi Workspace Navigation â€” No-Scroll Layout

### Changed

- Removed horizontal scrolling from the primary workspace navigation and contextual submenus.
- Kept all six primary sections visible within the navigation container.
- Repositioned contextual submenu groups beneath the selected workspace section.
- Allowed submenu items to wrap naturally when space is limited instead of introducing a horizontal scrollbar.
- Preserved the existing contextual destinations and in-page anchor scrolling for submenu items.

---

## BizziBuddi Contextual Navigation Rendering Fix

### Fixed

- Corrected the contextual submenu to pass the generated style object to JSX instead of the submenu style function itself.
- Kept the Finance label and real submenu destinations introduced in the contextual navigation update.
- Tightened the submenu spacing so it sits immediately beneath the primary navigation while retaining alignment with the selected workspace section.

---

## BizziBuddi Contextual Navigation Links

### Changed

- Renamed the primary Money workspace section to Finance to match the existing Finance module.
- Made Today submenu items jump to Overview, Priorities, Upcoming and Attention areas on the dashboard.
- Made Finance submenu items jump directly to Revenue Overview, Invoices, Payment History, Expenses and Cashflow.
- Made Insights submenu items jump to Reports, Performance and Trends areas.
- Made Account submenu items connect to Plans, Membership and the new Account area.
- Added an account workspace view for authenticated account and membership details.
- Kept Work, Assist and existing workspace routes connected to their real destinations rather than creating placeholder pages.
- Repositioned the contextual submenu closer to the main navigation and aligned it with the selected primary section.
- Preserved keyboard navigation and browser-history behaviour.

---

## BizziBuddi Workspace Navigation Hierarchy

### Changed

- Made every primary workspace section navigate directly to its first contextual destination.
- Reworked the contextual submenu into a single clean navigation tray instead of allowing submenu items to wrap awkwardly beneath individual columns.
- Added contextual submenu items for Today, Work, Money, Insights, Assist and Account.
- Kept the active submenu item visibly highlighted and aligned with the selected workspace section.
- Preserved existing workspace routes, keyboard navigation and browser-history behaviour.

---

## Finance Printable / PDF Reports

### Added

- Added a print-ready Finance report generated from the same selected period and report-content settings used by CSV export.
- Added browser print/PDF output with A4 layout, financial summary, expense categories and transaction detail.
- Added report-safe HTML escaping for printed financial data.
- Kept PDF output dependency-free by using the browser's native print/save-as-PDF workflow.
- Preserved the existing CSV export alongside the printable report.

---

## Finance Financial Year & Custom Reports

### Added

- Added Australian financial-year reporting using the 1 July to 30 June financial year.
- Added selection of the current and previous financial years.
- Added custom start and end dates for flexible reporting periods.
- Added report-content controls for Summary, Transactions and Expenses by category.
- Updated Finance CSV export to use the selected reporting period and selected report contents.
- Kept the on-screen transaction view aligned with the selected reporting period.

---

## Finance Monthly Reporting & CSV Export

### Added

- Added a selected-month Finance report using the persistent payment and expense records already loaded by BizziBuddi.
- Added monthly Received, Expenses and Net Cashflow summary figures.
- Added a transaction-level view showing payment and expense date, type, amount, category, method and description, with invoice and client references for payments.
- Added a Finance-specific CSV export containing the selected month's summary and transactions.
- Added an Excel-friendly UTF-8 BOM to Finance CSV exports.
- Kept the report clearly scoped as a transaction report rather than a bank statement or tax return.

---

## Finance Cashflow Intelligence

### Added

- Added a six-month Money In vs Money Out view using persisted payment and expense records.
- Added monthly net cashflow values to the cashflow history.
- Added an expense-by-category breakdown so recurring outgoing areas are visible at a glance.
- Kept the analysis derived from existing Finance records without creating duplicate financial data.

---

## Finance Expenses & Outgoings

### Added

- Added persistent BizziBuddi expense storage with a dedicated Finance expenses table and migration.
- Added authenticated Finance expense APIs for listing, recording, editing and removing expenses.
- Added expense categories, payment methods, dates, amounts and descriptions.
- Added Finance expense totals for this month, all time and the next 30 days.
- Added net cashflow calculations using recorded customer payments minus recorded expenses.
- Expanded Cashflow Outlook to show money in, money out, current-month net cashflow and projected net cashflow for the next 30 days.
- Added Finance expense audit events for recorded, updated and removed outgoings.

---

## Finance Cashflow Outlook

### Added

- Added a Cashflow Outlook beneath Revenue Overview in Finance.
- Shows cash received this month, expected customer payments due within 30 days, known incoming cash and total outstanding.
- Added a visual indicator for the portion of outstanding invoice balances currently due within 30 days.
- Clearly identifies the view as incoming-cash intelligence because BizziBuddi does not yet record business expenses.

---

## Finance Revenue Overview file restoration

### Fixed

- Restored the complete `BizzibuddiAccountPage.jsx` after the Finance Revenue Overview commit accidentally truncated the Help & Support section.
- Reapplied the Revenue Overview changes to the intact page without removing existing account functionality.

---

## Finance Revenue Overview

### Added

- Added a database-backed Revenue Overview to the BizziBuddi Finance view.
- Shows revenue received this month and all time, outstanding balances, overdue balances and amounts due within 30 days.
- Added a six-month month-by-month revenue view based on persisted invoice payment records.
- Revenue metrics are calculated from the invoice payment data already returned by the authenticated Finance API; no duplicate revenue state is stored in the frontend.

---

## Payment Activity API response fix

### Fixed

- Preserved the persisted invoice paymentActivity array when invoice responses pass through the shared toInvoice() serializer.
- Prevented the account invoice view from falling back to the three current payment records and hiding historical Payment Activity events.
- Kept backward compatibility with the legacy payment_activity property shape.

---

## Historical Payment Audit Repair Utility

### Added

- Added an idempotent one-time repair utility for the affected legacy Payment Activity record.
- The repair targets the affected invoice/payment by persisted invoice and payment identity without changing the current payment row.
- Creates a database backup before applying the repair.
- Restores the original **$150.00 Cash** recorded snapshot for the affected payment.
- Preserves a real **$300.00 â†’ $100.00** update event when one already exists and removes only the earlier synthetic repair duplicate.
- If the real update event is genuinely missing, the utility restores it using a stable source key.
- Safe to rerun without creating duplicate audit events.

---

## Payment Activity Audit Trail Stabilisation

### Fixed

- Made Payment Activity retrieval strictly read-only so opening an invoice can never rewrite historical audit records.
- Simplified event matching around persisted invoice and payment identities.
- Added the invoice ID to newly created payment update and removal event source keys for deterministic retrieval.
- Preserved support for older payment update and removal events whose source keys used the payment ID only.

### Important

- Historical audit data already overwritten by an earlier migration cannot be reconstructed from the current database alone. New payment edits now persist their before/after values in a dedicated update event without relying on display-time migration.

---

## Payment Audit Event Retrieval Fix

### Fixed

- Corrected Payment Activity retrieval so persisted `Payment updated` and `Payment removed` events are included even when their historical source keys contain a payment ID rather than the invoice ID.
- Preserved compatibility with existing recorded, updated and removed payment audit events.

---

## Deterministic Payment Audit Reconciliation

### Fixed

- Reconciled current payment audit events before attempting legacy edited-payment migration.
- Made historical payment edit detection reliable when a current payment event was missing or created by an earlier audit implementation.
- Preserved the customer-facing invoice number, AUD currency and payment details throughout the repaired audit trail.

---

## Payment Audit Migration Parsing Fix

### Fixed

- Corrected the legacy payment-audit migration amount parser so historical edited-payment events can be recognised correctly.
- Ensured a legacy $150 â†’ $300 payment edit can be presented as a Payment recorded event followed by a Payment updated audit event instead of two recorded events.
- Prevented the legacy migration path from failing silently because of an incorrectly escaped whitespace expression.

---

## Repair Legacy Payment Audit History

### Fixed

- Corrected legacy edited-payment activity so an old **Payment recorded** entry can be paired with the corresponding current payment when the historical payment version is identifiable.
- Added a migrated **Payment updated** event showing the actual amount transition.
- Suppressed the misleading duplicate current **Payment recorded** event from the displayed audit trail when it represents an edited historical payment.
- Normalized the migrated recorded entry with AUD currency, Australian date formatting and the customer-facing invoice number.

## Correct Payment Audit Change Tracking

### Fixed

- Upgraded existing recorded-payment activity entries to use the current payment amount, date, method, description and customer-facing invoice number.
- Payment updates now record **only fields that actually changed**.
- Amount changes use currency formatting and date changes use the Australian date format.
- No update activity event is created when an edit produces no actual payment-field change.

## Detailed Payment Audit Activity

### Changed

- Payment Activity now records customer-facing invoice numbers rather than internal invoice IDs.
- Payment recorded events include amount, payment date, method and description.
- Payment updated events include old â†’ new values for amount, date, method and description.
- Payment removed events retain the removed payment's amount, date, method and description.

## BizziBuddi Payment Activity Polish

### Changed

- Formatted Payment Activity timestamps for the Australian locale as **2 Oct 2026 Â· 1:09 PM**.
- Formatted fallback activity amounts as currency.
- Replaced the internal invoice UUID in fallback activity descriptions with the customer-facing invoice number.
- Kept Payment History as the transaction ledger and Payment Activity as the separate audit trail.

## Visible Invoice Payment Activity Fallback

### Fixed

- Ensured the BizziBuddi invoice view renders **PAYMENT ACTIVITY** whenever payment records exist.
- Uses persisted payment activity events when available and derives a safe legacy display from the invoice's payment records when older activity data is unavailable.
- Keeps the activity panel collapsed by default with the event count visible.

## Guaranteed Invoice Payment Activity

### Fixed

- Ensured invoice responses always expose a complete Payment Activity history for existing payment records.
- Persisted missing **Payment recorded** events using idempotent payment-specific source keys.
- Added a response fallback for legacy databases so existing payments cannot disappear from Payment Activity while the persistent records are established.

## Finance Payment Activity Event Types

### Fixed

- Added the three persistent Finance payment activity event types to the BizziBuddi automation-event whitelist.
- Existing invoice payments can now be backfilled into Payment Activity, and future recorded, edited and removed payment events can be persisted successfully.

## Invoice Payment Activity Backfill

### Fixed

- Backfilled persistent **Payment recorded** activity events for existing invoice payments that were created before payment activity tracking was introduced.
- Made the backfill idempotent using the existing payment-specific activity source keys, preventing duplicate events.
- Kept newly recorded, edited and removed payment events on the existing persistent activity path.

## BizziBuddi Invoice Payment Activity

### Changed

- Replaced the small native **PAYMENT ACTIVITY** details control beneath invoice payment history with a prominent expandable activity panel.
- Added a clear **â–¸ / â–¾** expand indicator and event-count badge.
- Kept activity collapsed by default while allowing each invoice to expand independently.
- Preserved the existing dark BizziBuddi visual language and persisted payment activity data.
- Continued displaying recorded payment activity with event detail and timestamp information.

## Finance Payment Activity Presentation

### Added

- Added a prominent expandable **Payment Activity** row directly beneath Finance's **Recent Payments** ledger.
- Made the entire header clickable with a visible **â–¸ / â–¾** expand indicator.
- Added an event-count badge and kept the activity collapsed by default.
- Clearly separated the activity history from the actual payment transaction ledger.
- Loaded payment activity from the persistent database timeline.
- Finance-recorded payments now persist **Payment Recorded**, **Payment Edited**, and **Payment Removed** events.
- Displayed event timestamps and payment details when expanded.

## Payment Activity Presentation

### Added

- Made **Payment Activity** a clearly visible expandable section in job payments.
- Added an activity count and whole-row click target while keeping the section collapsed by default.
- Persisted payment activity events for **Payment Recorded**, **Payment Edited**, and **Payment Removed**.
- Added timestamps and payment details to each activity event.

## Finance Payment Activity Actions

### Added

- Added direct **Edit** and **Delete** actions to Finance payment activity.
- Reused the authenticated payment APIs so activity changes remain persistent and account-scoped.
- Added the same confirmation flow for deleting a payment from the activity list.

## Finance Payment Corrections

### Fixed

- Added persistent Finance payment activity for recorded, edited and removed payments.
- Added account-scoped payment removal from Finance with confirmation and automatic invoice balance/status recalculation.
- Routed Finance payment corrections through a payment-specific API endpoint so editing no longer depends on the invoice card's route identity.
- Finance payment corrections now use the persisted payment invoice ID when sending an edit request.
- Made payment corrections resolve the persisted payment record by its account-scoped payment ID, avoiding stale parent-invoice state from causing a false â€œPayment not foundâ€ response.

### Added

- Added an **Edit** action to each recorded invoice payment.
- Added compact editing for payment amount, date, method and description.
- Recalculated the invoice balance and status when an existing payment is corrected.
- Kept payment corrections account-scoped and persisted through the authenticated Finance API.
- Fixed Finance payment-entry defaults to use the browser's local calendar date rather than UTC.

## Payment Entry Improvements

### Added

- Added a direct **Add payment** action to outstanding invoices in Finance.
- Added a compact inline payment form for amount, date, method and description.
- Kept **Mark paid** as a shortcut for recording the remaining invoice balance.

### Fixed

- Buddi now recognises natural-language phrasing such as `Payment received from Jessica Williams of $200` and routes it through the existing payment confirmation flow.

## Finance Payment History Ledger

### Improved

- Added a compact paid-total summary to invoice payment history.
- Displayed multiple payments as a concise ledger-style list of amount, date, method and description.
- Kept payment history visually subordinate to the invoice while allowing it to scale to multiple instalments.

## Finance Payment History Presentation

### Improved

- Indented invoice payment history so it reads as supporting detail beneath the invoice.
- Simplified payment rows by removing the redundant â€œPayment receivedâ€ label.
- Kept amount, date, method and optional payment description visible in a more compact layout.

## Finance Payment History Reliability

### Fixed

- Returned persisted payment history with invoice data so Finance does not depend on a separate request for each invoice.
- Kept payment history available immediately after recording a payment and after a fresh Finance load.
- Added a visible fallback when an invoice reports recorded payments but detailed payment rows are unavailable.

## Finance Payment History

### Added

- Added a persistent Finance payment-history view for each invoice.
- Added an authenticated invoice payment-history API endpoint backed by the existing `bizzibuddi_payments` records.
- Displayed payment amount, date, method and description directly beneath the relevant invoice.
- Kept invoice balances and existing payment recording behaviour unchanged.

## Buddi Payment Amount Parsing Fix

### Fixed

- Preserved the amount when Buddi parses natural-language payment requests such as `Record a $500 payment from Jessica Williams...`.
- Prevented the payment command prefix from consuming the amount before the payment amount parser runs.
- Kept the existing confirmation gate and invoice-matching behaviour unchanged.

## Buddi Finance Intelligence

### Added

- Buddi now answers read-only finance questions directly from the current account invoice data.
- â€œWho owes me money?â€ returns outstanding balances grouped by client.
- Client-specific questions return the client's outstanding invoices and balances.
- Overdue questions identify invoices past their due date with remaining balances.
- Outstanding/unpaid questions return the current aggregate balance.
- Finance answers include a direct link to the Finance view.
- These read-only finance answers do not create or modify records.

## Buddi Payment Invoice Matching

### Added

- Buddi now automatically selects the only outstanding invoice when recording a natural-language payment for a matched client.
- When a client has multiple outstanding invoices, Buddi can match the payment description against the persisted invoice description when there is one clear match.
- Ambiguous payments remain unselected and still require the user to choose the invoice during confirmation.

## Buddi Natural-Language Invoice Creation

### Added

- Buddi can now recognise invoice requests such as â€œCreate an invoice for Jessica Williams for Wedding Dress, $2,400.â€
- Invoice details are pre-filled into a review form with client, description, amount, issue date and due date.
- The default due date is seven days from creation when no due date is specified.
- Invoice descriptions are now persisted in the account-backed finance database.
- Invoice creation remains confirmation-gated and uses the existing account-backed invoice API.

## Buddi Natural-Language Finance Actions

### Added

- Buddi can now recognise payment requests such as â€œRecord a $500 payment from Jessica Williams.â€
- Payment details are pre-filled into a confirmation form, including client, amount, date, method, description and outstanding invoice.
- When a client has multiple outstanding invoices, Buddi requires an explicit invoice selection before recording the payment.
- Payments are validated against the selected invoice balance before saving.
- Financial mutations remain confirmation-gated and use the existing account-backed invoice payment API.

## Follow-up: Natural Booking Phrases

### Fixed

- Buddi now recognises conversational booking requests such as â€œBook Jessica Williams in for a fitting next Tuesday at 2pm.â€
- The appointment parser now handles the person-first â€œbook [person] in for [appointment]â€ phrasing and removes leading articles from the appointment title.

## Buddi Natural-Language Appointment Creation

### Added

- Buddi can now recognise natural-language appointment requests such as â€œBook Jessica Williams in for a fitting next Tuesday at 2pm.â€
- Appointment dates, times, duration, status and client details are pre-filled into a review form.
- Existing client matching and the existing new-client creation flow are supported.
- Appointment creation remains confirmation-gated; nothing is saved until the user confirms.
- Confirmed appointments use the existing account-backed Calendar API and reminder automation.

## People and Jobs Open Job Navigation

### Fixed

- Fixed the People timeline **Open job** action, which referenced a missing handler.
- People timeline job links now close the person timeline and navigate to the selected job.
- Jobs opened from a job deep link now open the existing job editor instead of only highlighting the job card.

## Jobs Open Job Behaviour

### Fixed

- Changed the Jobs timeline **Open job** action so it opens the selected job in the existing job editor rather than attempting to navigate to an already-open Jobs view.
- Opening a job now closes its timeline and focuses the selected job.
- Jobs deep-linked from the URL are focused without automatically opening their timeline.

## Jobs Timeline Open Job Fix

### Fixed

- Fixed **Open job** buttons inside the Jobs timeline so they now actively focus the associated job.
- The timeline closes when opening the job, making the action visibly take effect even when the user is already on the Jobs screen.
- The selected job is scrolled into view and remains visually highlighted.

## Buddi Unmatched Client Creation

### Added

- When Buddi cannot match a client name from a natural-language job request, the review form now offers **Create new client**.
- The new-client flow pre-fills the requested name and allows optional email and phone details.
- Confirming the job can create the new client first and then create the job against that newly created client.
- Existing-client selection remains available, and the confirmation gate still applies before any records are created.

## Unmatched Buddi Job Client Parsing

### Fixed

- Fixed natural-language job requests such as â€œcreate a job for Sarah, wedding dressâ€ so the client phrase is removed cleanly from the job title.
- Buddi now remembers the requested person name when it cannot match that name to an account person.
- Unmatched client names now require an explicit person selection before the job can be saved, preventing accidental assignment to the wrong client.
- Cleaned residual punctuation from job titles after natural-language date, price, and client parsing.

## Buddi Natural-Language Job Details

### Added

- Buddi can now extract common job due dates and prices from natural-language requests.
- Account job confirmation now includes editable **Due date** and **Price (AUD)** fields.
- Due dates and prices are persisted on account jobs.
- A confirmed job's due date is also applied to its production tracking record so existing workload intelligence can use it immediately.
- The Jobs workspace now displays stored due dates and prices.

## Account Buddi Job Creation

### Added

- Wired the account-backed Buddi assistant to the authenticated Jobs API.
- Direct requests such as **create a job** now open a review form instead of being sent to the general chat service.
- Added person, job title and status prefill from natural-language requests.
- Added an explicit confirmation step before any job record is created.

## Buddi Natural-Language Job Prefill

### Added

- Hardened Buddi job-command routing so direct requests such as **create a job** open the job review form instead of falling through to the general chat service.
- Added natural-language prefill for common job details including an unambiguous client, job name, garment type, due date and price.
- Added support for common date phrases such as today, tomorrow, weekdays and Australian-style day/month dates.
- Kept the existing confirmation gate: parsed details only populate the review form and are not persisted until **Save job** is explicitly confirmed.

## Buddi Job Creation

### Added

- Added a **Create a job** quick action to Buddi.
- Added a review form for client, job name, garment type, due date, starting price, starting stage and notes.
- Job creation uses the existing persistent Chrysalis job service and live workspace state.
- Successful creation navigates directly to Jobs and records the result in the Buddi conversation.
- Existing client creation, appointment creation, production actions and Buddi Focus behaviour remain intact.

## Buddi Proactive Focus

### Added

- Added a **Buddi Focus** card to the live assistant so Buddi proactively surfaces the current business pressure before a question is asked.
- Added focus detection for overdue jobs, outstanding job balances, jobs due within seven days and today's appointments.
- Added compact summary counts for overdue jobs, due-this-week jobs, unpaid jobs and today's appointments.
- Added direct navigation from the focus card into Jobs, Finance, Garments or Calendar when action is relevant.
- Kept all existing Buddi questions, confirmations, client creation and appointment creation workflows unchanged.

## Calendar Record Focus + Production Links

### Changed

- Calendar deep links now highlight and smoothly scroll to the exact appointment record.
- The selected appointment remains visually identifiable while its editor is open.
- Upcoming garment production entries in Calendar now provide a direct **Open production â†’** action.
- Production links preserve the exact job focus when opening the Production workspace.

## Today Summary Spacing + Job Detail Next Actions
## Today Summary Spacing + Job Detail Next Actions

### Changed

- Fixed the Today business-picture summary metrics so values and labels have deliberate vertical spacing instead of running together.
- Kept the summary responsive so the four metrics collapse cleanly on narrower screens.
- Added a focused **Next Action** area to the selected Job.
- Job next actions now reflect the current production state:
  - overdue production â†’ Open production
  - outstanding production tasks â†’ Open production
  - ready / stage update needed â†’ Open production
  - not started â†’ Start production
  - waiting job â†’ Review job
  - complete job â†’ Review timeline
- Selected Jobs are highlighted and smoothly scrolled into view when opened from a deep link or timeline selection.
- Preserved the existing Timeline, Production, Edit and Delete actions.

### Fixed

- Wired Job timeline "Open job" actions back into the Jobs workspace so related job links resolve correctly.

## Today Secondary Record Links
## Today Secondary Record Links

### Changed

- Daily Operating View items now open their exact appointment, invoice or job.
- Recent Activity items now deep-link to the underlying job, appointment, invoice or production job.
- Today Notifications now preserve the exact record behind finance, production and calendar alerts.
- Automation notifications continue to open the Automation workspace because they represent activity rather than a single business record.

### Result

- The Today command centre now consistently follows the same pattern: identify the item, open the exact record, then act.

## Today Record-Level Action Links

### Added

- Today priority actions now carry the underlying invoice, appointment or job identifier.
- Dashboard actions now open the exact relevant record instead of only opening the parent module.
- Finance deep links scroll directly to and highlight the selected invoice.
- Existing Jobs, Calendar and Production deep-link behaviour is now used by the Today command centre.

### Fixed

- Preserved module-level navigation when no specific record identifier is available.

## Today Command Centre

### Added

- Added a prominent **Next Action** card to the Today workspace.
- The card uses the highest-priority item from the shared BizziBuddi intelligence engine.
- Added direct navigation into the relevant workspace area from the Next Action card.
- Kept the existing Today attention queue, daily operating view, notifications, activity and health sections intact.

## Buddi Finance Attention

### Added

- Added a dedicated Finance Attention panel to Buddi for overdue, due-today and upcoming unpaid invoices.
- Added urgency styling consistent with production attention states.
- Added direct **Open finance â†’** navigation from each highlighted invoice.

### Improved

- Production Attention now passes the selected job id when opening Production, preserving the clicked job focus and scroll target.

## Production Job Focus Navigation

### Improved

- Buddi's production attention links now preserve the relevant job when opening Production.
- Production automatically scrolls to the selected job's work item editor after navigation or job selection.
- The existing production queue and workload selection behaviour remains unchanged.

## Buddi Production Attention Visibility

- Added a dedicated Production Attention panel for overdue, due-today and high-pressure production work.
- Added urgency styling and direct Open production actions.

## Buddi Action Urgency Styling

### Added

- Proposed Buddi actions now use distinct visual urgency states.
- Overdue actions use the strongest alert treatment.
- Due-today actions use a warning treatment.
- High-pressure actions use a softer warning treatment.
- Normal actions retain the standard Buddi styling.

## Buddi Confirmed Production Task Actions

### Added

- Buddi can propose completing an outstanding production task when workload pressure or due-date pressure indicates the job needs attention.
- Completing a task requires explicit confirmation.
- Confirmed task completion uses the existing persistent production workflow and refreshes the job state.

## Production Queue Job Selection Fix

### Fixed

- Prevented the production deep-link target from overriding a user's manual job selection.
- Clicking **Manage** on a production queue job now keeps that job selected, even when the Production page was originally opened with another job deep link.
- Preserved automatic selection of the requested deep-link job and fallback selection when the current job is removed.

## Buddi Confirmation-Based Actions

### Added

- Added explicit proposed production actions to Buddi.
- Buddi can propose starting production for jobs that have not started.
- Buddi can propose completing production when a job is Ready and all production tasks are complete.
- Actions require an explicit user confirmation before any production record is changed.
- Successful actions persist through the existing production API and refresh the workspace state.

### Workflow

Buddi identifies an opportunity â†’ proposes the action â†’ user confirms â†’ production record is updated.

## Buddi Production Workload Awareness

### Added

- Added production workload pressure, task remaining, logged time and workload-level context to Buddi.
- Added the most pressured production jobs to Buddi's business context so workload questions can be answered with job-level detail.
- Added a dedicated quick prompt for production workload questions.
- Added production navigation actions when users ask Buddi about workload, pressure, capacity or remaining tasks.

### Workflow

Production workload â†’ Buddi â†’ production workspace

## BizziBuddi Production Workload Balancing

### Added

- Added production workload pressure analysis using active jobs, remaining tasks and ready-by dates.
- Added Light, Normal, Heavy and Overloaded workload levels.
- Added workload-focused production job ordering.
- Added active job, remaining task and logged time workload metrics.
- Added workload visibility to the main business dashboard.
- Added shared workload intelligence for future Buddi and dashboard actions.

### Workflow

Production now answers both **what is happening** and **where the workload pressure is building**.

---

## BizziBuddi Client / Job Detail Deep Links

### Added

- Added shareable workspace URLs for People, Jobs, Production and Calendar.
- Added direct client deep links that open the requested client's timeline.
- Added direct job deep links that open the requested job timeline.
- Added one-click navigation from a client timeline to its related job.
- Added one-click navigation from Jobs to the matching Production work item.
- Added direct appointment deep links that open the appointment editor.
- Added browser Back / Forward support for BizziBuddi workspace navigation.
- Kept deep-link state account-scoped and compatible with the existing single-page workspace model.

### Workflow

People â†’ Client timeline â†’ Job â†’ Production

---

## Production Time Tracking

### Added

- Added persistent production time entries tied to BizziBuddi jobs.
- Added start/stop production timer controls.
- Added live elapsed-time display for the active timer.
- Added per-job logged-time totals and recent time history.
- Prevented more than one active production timer per account.
- Added automation events when production timers start and stop.

## Production Task Templates

### Added

- Added persistent BizziBuddi production task templates with user-scoped database storage.
- Added template names, descriptions and reusable production task lists.
- Added template creation, editing and deletion from the Production workspace.
- Added one-click template application to the selected production job.
- Template application appends missing tasks without overwriting existing job tasks.
- Added automation logging when a production template is applied.
- Kept existing Production Workflow 2.0 task tracking, readiness and Dashboard/Buddi intelligence intact.

## BizziBuddi Production Workflow 2.0

### Added

- Rebuilt the Production workspace as an operational production queue rather than a single-job editor.
- Added Active, Due today, Overdue, Ready, Complete and All production queue views.
- Added production summary metrics for active work, due today, overdue work, ready work, completed work and task progress.
- Added job-centric production cards showing client, job, stage, progress, readiness, ready-by date and task completion.
- Added quick production actions to open a work item and mark production complete.
- Added a clearer stage workflow editor with clickable stage progression.
- Added contextual empty states for each production queue view.
- Kept production records persistent and connected to the existing Jobs, Dashboard intelligence, Automation and Buddi workflows.
- Synced the local job production summary immediately after production saves so Dashboard and Buddi see the updated production state without requiring a reload.

### Workflow

Jobs â†’ Production queue â†’ Stage / tasks â†’ Ready â†’ Complete â†’ Dashboard / Buddi

---

## Buddi Actionable Intelligence

### Added

- Added a shared BizziBuddi Priority Engine used by both Today/Dashboard and Buddi.
- Unified overdue payments, due-soon payments, production issues, production due dates, today's appointments, waiting jobs and ready production into one prioritised intelligence model.
- Added contextual Buddi actions that route directly to Finance, Calendar, Jobs or Production based on the current priority picture.
- Added structured intelligence metrics for workload, completion, finance and production.
- Kept Buddi read-only: contextual actions navigate to workspace modules without changing business records.

---

## BizziBuddi Buddi Intelligence Foundation

### Added

- Expanded Buddi's business context with explicit workload, production, finance and attention summaries.
- Added structured intelligence data for open, waiting and completed jobs, upcoming appointments, overdue invoices, outstanding balances and production readiness.
- Added a focused "What should I focus on next?" prompt and expanded job-attention guidance.
- Updated Buddi's workspace copy to reflect account-backed business intelligence rather than an account preview.

---

## BizziBuddi Reports Production Display Fix

### Fixed

- Removed the duplicate "Complete" production row from the Reports production status panel.
- Kept the dedicated Active and Complete totals while showing only non-complete production stages underneath.

---

## BizziBuddi Reports Load Fix

### Fixed

- Fixed the Reports API summary construction so overdue invoice counts use the calculated overdue invoice records.
- Restored the report summary objects passed into Business Insights for jobs, calendar, finance and production.
- Fixed the Reports page error caused by undefined report summary variables.

---

## BizziBuddi UX Simplification

### Changed

- Reorganised the signed-in workspace navigation into clear groups: Today, Work, Money, Insights, Assist and Account.
- Replaced the ambiguous "Account preview" workspace entry with a clear Today home.
- Added a concise "How BizziBuddi works" workflow guide to the dashboard linking People â†’ Jobs â†’ Production â†’ Calendar â†’ Finance.
- Kept account/login navigation separate from the signed-in business workspace.
- Added responsive behaviour for the grouped workspace navigation on smaller screens.

---

## BizziBuddi Job Assignment Response Fix

### Fixed

- Normalized job create and update API responses through the shared `toJob` mapper.
- Ensured `personId` and `clientName` are returned in the same shape expected by the Jobs UI.
- Fixed job assignment appearing as `Unassigned` immediately after editing a job.

---

## BizziBuddi People Panel Toggle Fix

### Fixed

- Made Timeline and Measurements mutually exclusive within a person card.
- Opening Measurements now closes Timeline.
- Opening Timeline now closes Measurements and clears the hidden measurement view state.
- Prevented the two expanded panels from competing for the same horizontal layout space.

---

## BizziBuddi Client Timeline Compactness

### Changed

- Changed client timeline entries to use the same compact card treatment as measurement history.
- Timeline entries now flow into responsive columns when space allows.
- Reduced timeline padding, typography and spacing while preserving date, event and detail information.

---

## BizziBuddi Measurement History Compactness

### Changed

- Changed measurement history snapshots to flow into compact responsive columns instead of a single vertical stack.
- Kept each snapshot internally compact with a consistent three-column measurement grid.
- Reduced snapshot padding and measurement-cell spacing while preserving all measurement data and notes.

---

## BizziBuddi Measurement Form Reset Fix

### Fixed

- Preserved the measurement form element before the asynchronous save request completes.
- Fixed the `Cannot read properties of null (reading 'reset')` error after a successful measurement snapshot save.
- Measurement snapshots now save and reset the form cleanly without showing a false error state.

---

## BizziBuddi People Measurements and Job Automation Fixes

### Fixed

- Corrected the BizziBuddi People API route so `/people/:id/measurements` is no longer captured by the generic person route.
- Restored measurement history loading and snapshot creation for individual people.
- Corrected the BizziBuddi automation-event INSERT so the `job_id` column matches the supplied SQL parameter.
- Restored job creation so creating a job no longer fails with `column index out of range`.
- Preserved the existing People, Jobs, Production and Automation workflows.

---

## BizziBuddi Account Blank Screen Fix

### Fixed

- Removed the duplicate `formatTimelineDate` function declaration from `BizzibuddiAccountPage.jsx`.
- Restored successful module parsing so the BizziBuddi account page can render again.
- Verified that the account page now contains a single `formatTimelineDate` declaration.

---

## BizziBuddi People Render Parse Fix

### Fixed

- Removed the inline People search IIFE from the JSX render tree.
- Moved People search filtering into the component logic before the JSX return.
- Corrected the People list to render the filtered collection.
- Added workflow contract checks for the simplified People render structure.

---

## BizziBuddi Account Page Parse Fix

### Fixed

- Restored the missing React fragment wrapper around the account page return tree.
- Fixed the Vite/Oxc JSX parse error at the keyboard-shortcuts dialog.
- Added workflow contract checks so the required fragment wrapper and closure cannot be accidentally removed again.

---

## BizziBuddi 1.0.0 Production Release

### Added

- Established the Chrysalis/BizziBuddi `1.0.0` production release baseline.
- Added a dedicated `npm run release:check` production release gate.
- Added static verification for the production build/start scripts, authenticated backend, production gateway, backup validation, workflow contracts and current documentation.
- Updated README release guidance and documented the current production boundary.
- Marked Release 1.0 Production release complete in the roadmap.

### Release boundary

- Live subscription billing remains outside the current product scope.
- The release gate verifies repository structure and contracts; it does not replace deployment-specific browser, infrastructure or operational checks.

---

## BizziBuddi Documentation

### Added

- Updated the project README to describe the current BizziBuddi modules, persistence model, development commands and documentation set.
- Replaced the outdated development guide with current repository workflow and quality rules.
- Added `docs/BIZZIBUDDI.md` as the current application architecture and operating guide.
- Documented Dashboard, People, Jobs, Production, Calendar, Finance, Automation, Reports and Buddi workflows.
- Documented keyboard shortcuts, persistence boundaries and the static workflow verification command.
- Marked Release 0.9 Documentation complete in the roadmap.

---

## BizziBuddi Bug Fixing

### Fixed

- Fixed the Dashboard Today View production due-soon window so it matches the displayed â€œnext 7 daysâ€ label.
- Production ready-by dates within seven days now appear consistently alongside invoices due within seven days.
- Added a workflow contract check to prevent the production due-soon window from regressing to a shorter range.

---

## BizziBuddi Business Insights

### Added

- Added a server-backed Business Insights panel to Reports.
- Added descriptive three-month trend comparisons for invoicing, payments, new client activity and job activity.
- Added current workload and outstanding-balance signals from persisted account data.
- Added Business Insights to the existing CSV export.
- Kept insights descriptive rather than prescriptive; trend comparisons use the most recent three months against the preceding three months.

## BizziBuddi Monthly Statistics

### Added

- Added a server-backed 12-month monthly statistics view to Reports.
- Added monthly counts for new people, jobs and appointments.
- Added monthly invoiced and recorded payment amounts.
- Added monthly completed-production counts.
- Added the monthly statistics to the existing CSV export.
- Kept month calculations account-scoped and derived from persisted BizziBuddi data.

## BizziBuddi Report Export

### Added

- Added CSV export to the Release 0.7 Reports workspace.
- Exported the current account-backed people, jobs, calendar, finance, production and insight summary metrics.
- Added generated-date and metric labels to keep exported data self-describing.
- Added a dated `bizzibuddi-report-YYYY-MM-DD.csv` filename for each export.
- Kept exporting client-side so no additional server storage or export service is required.

## BizziBuddi Financial Summaries

### Added

- Shipped the Release 0.7 Financial Summaries module inside Reports.
- Added account-backed invoiced, paid, outstanding and overdue amounts.
- Added paid/open invoice counts and average invoice value.
- Added collection rate and overdue balance reporting.
- Kept the summary descriptive and based on persisted BizziBuddi invoice data.

## BizziBuddi Reporting

### Added

- Shipped the Release 0.7 Reporting module as an account-backed business reporting view.
- Added live operational reporting for people, jobs, calendar, finance and production activity.
- Added job completion, payment collection and production completion indicators.
- Added a report refresh control so the current server-backed snapshot can be reloaded without leaving Reports.
- Added report generation timestamp so the displayed figures are clearly identified as a current account snapshot.
- Kept reporting descriptive and separate from the upcoming dedicated Financial Summaries work.

## BizziBuddi Keyboard Shortcuts

### Added

- Added keyboard navigation for Dashboard, People, Jobs, Calendar, Finance, Automation and Reports.
- Added `?` to show or hide the shortcut guide.
- Added `Esc` to close the shortcut guide.
- Shortcuts are ignored while typing in form controls.
- Added an in-app shortcut reference.

---

## BizziBuddi Garment Scheduling

### Added

- Added a Garment Schedule to the Calendar.
- Upcoming production ready-by dates now appear alongside appointments.
- Production entries show the garment/job, ready-by date and current production stage.
- The schedule uses the existing persistent Production records, keeping calendar and production information connected without duplicating data.

---

## BizziBuddi Appointment Management

### Added

- Added appointment search across title, person, job and notes.
- Added appointment status filtering.
- Kept the existing Upcoming, Today, Past and All views working together with search and status filters.
- Added a compact search toggle so the calendar stays uncluttered when search is not needed.
- Preserved existing appointment creation, editing, deletion, duration and buffer controls.

---

## BizziBuddi Notifications

### Added

- Added a dashboard notification feed for important business events.
- Surfaces overdue payments, production attention items, today's appointments and automation events.
- Added direct navigation from each notification to its source module.
- Added per-session dismissal controls and a clear notification state.
- Kept notifications local to the existing BizziBuddi account data; no external messaging service is introduced.

---

## BizziBuddi Calendar Improvements

### Added

- Added Upcoming, Today, Past and All calendar filters.
- Added appointment counts for each calendar view.
- Sorted appointments chronologically by date and time.
- Added a clearer calendar-view summary and empty-state handling.
- Kept existing appointment creation, editing, deletion and advanced scheduling intact.

---

## BizziBuddi Business Health Indicators

### Added

- Added a dashboard Business Health panel.
- Added descriptive work-completion, payment-collection, production-flow and daily-schedule indicators.
- Added clear empty-state handling when a business area has no recorded data.
- Kept health indicators derived from existing account-backed BizziBuddi data.
- Added contextual detail beneath each indicator so the numbers remain understandable.

### Workflow

`Business data â†’ Health indicator â†’ Context â†’ Operating decision`

---

## BizziBuddi Recent Activity

### Added

- Added a unified Recent Activity panel to the dashboard.
- Recent activity combines Jobs, Calendar, Finance, Automation and Production updates.
- Activity is ordered newest first using the latest available record timestamp.
- Added direct navigation from each activity item to its source module.
- Limited the dashboard display to the latest eight activity items to keep the operating view compact.

### Workflow

`Business activity â†’ Recent activity â†’ Source module â†’ Continue work`

---

## BizziBuddi Smart Priorities

### Added

- Added priority scoring to the dashboard business action queue.
- Urgent payment and production issues now rise above routine attention items.
- Due-today and same-day activity are prioritised ahead of lower-urgency work.
- The dashboard now presents the six highest-priority actions first.
- Lower-priority actions remain counted so the dashboard still reflects the complete workload.

### Workflow

`Business activity â†’ Priority signal â†’ Ordered action queue â†’ Next action`

---

## BizziBuddi Client Search Improvements

### Added

- Added a search field to the People workspace.
- Added instant filtering across client name, email address and phone number.
- Added a clear empty state when a search returns no matching people.
- Added a one-click Clear search action.
- Preserved Timeline, Measurements, Edit and Delete actions for filtered client records.

### Workflow

`People â†’ Search â†’ Match client â†’ Continue client workflow`

---

## BizziBuddi Measurement History

### Added

- Added persistent measurement snapshots for each BizziBuddi person.
- Added common dressmaking measurement fields including bust, waist, hip, shoulder, sleeve, neck, back waist, inseam and height.
- Added optional snapshot labels and fitting notes.
- Added chronological measurement history directly inside the People workspace.
- Measurements are stored per authenticated account and survive refresh and logout/login.

### Workflow

`Person â†’ Measurement snapshot â†’ History â†’ Compare changes over time`

---

## BizziBuddi Client Timeline

### Added

- Added a Timeline action to each person in the People workspace.
- Added a unified client activity view covering person creation, related jobs, appointments, invoices and production updates.
- Timeline entries are derived from the existing account-backed business data, so no second client-history store is required.
- Added chronological activity formatting with direct context for each related business record.

### Workflow

`Person â†’ Jobs â†’ Appointments â†’ Invoices â†’ Production â†’ Client timeline`

---

## BizziBuddi Today View

### Added

- Added a structured Today & Next Up dashboard view.
- Added a dedicated Today card for appointments.
- Added a Due Soon card covering upcoming invoice and production dates.
- Added a Workflow card for production actions and waiting jobs.
- Kept each item linked directly to the relevant BizziBuddi module.

### Changed

- The dashboard now combines high-level attention intelligence with a compact daily operating view.
- The Today view uses the same account-backed Jobs, Calendar, Finance and Production data already powering the dashboard.

---

## BizziBuddi Dashboard Intelligence

### Added

- Upgraded the dashboard attention panel into a unified business action queue.
- Added due-soon and overdue invoice visibility alongside production workflow issues, due-soon production work, today's appointments and waiting jobs.
- Added action-item summary counts so the dashboard shows the current workload at a glance.
- Kept each attention item linked directly to the relevant BizziBuddi module.
- Preserved the Buddi assistant handoff so the dashboard can turn the current picture into a next action.

### Changed

- Dashboard attention is now derived from account-backed Jobs and Finance data rather than relying only on a small subset of urgent items.
- Production readiness and production due dates now contribute directly to the dashboard action queue.

---

## BizziBuddi Outstanding Payment Warnings

### Added

- Finance now highlights overdue invoices directly in the invoice list.
- Invoices due today or within the next seven days receive a clear due-soon signal.
- Finance summary now shows overdue and due-within-seven-days invoice counts.
- Paid invoices remain visually clear without payment warnings.

### Workflow

`Invoice â†’ Balance â†’ Due date â†’ Payment warning â†’ Mark paid`

---

## BizziBuddi Production Due Date Highlighting

### Added

- Job cards now visually distinguish production ready-by dates that are overdue or due within the next two days.
- Due-today and due-tomorrow labels provide clearer operational timing.
- Normal future ready-by dates remain visible without urgent styling.
- Completed production keeps its ready-by date informational rather than urgent.

### Workflow

`Job â†’ Production stage â†’ Tasks â†’ Readiness â†’ Due-date signal`

---

## BizziBuddi Production Completion Intelligence

### Added

- Jobs now derive a production readiness state from stage, task completion and ready-by date.
- Jobs can surface `Ready`, `Tasks outstanding`, `Stage update needed`, `Overdue`, `In progress`, `Not started` or `Complete`.
- Job cards now show the current readiness state alongside production progress.
- Readiness details are available as contextual information on the job card.

### Workflow

`Job â†’ Stage â†’ Tasks â†’ Readiness â†’ Action`

The readiness state is derived from persisted production data and does not replace the existing five-stage production workflow.

---

## BizziBuddi Production Task Progress

### Added

- Production tasks are now persistent checklist items rather than text-only task lines.
- Tasks can be checked, reopened, added and removed from the Production workspace.
- Task completion counts and percentages are shown in Production.
- Job cards now show completed production tasks alongside stage progress.
- Production task completion and reopening are recorded in the Job Timeline.
- Fixed Production record normalization so Job progress correctly reads persisted stage and task data.

### Workflow

`Job â†’ Production stage â†’ Tasks â†’ Task progress â†’ Timeline`

The five production stages remain the primary workflow state, while task completion provides the granular work-progress view.

---

## BizziBuddi Job Progress Tracker

### Added

- Production tracking is automatically initialised when a new Job is created.
- Jobs expose their linked production stage and progress percentage.
- Job cards show a visual production progress bar and ready-by date.
- Production stage changes are recorded in the Job Timeline.

### Workflow

`Job â†’ Production stage â†’ Progress â†’ Timeline`

The existing five-stage Production workflow remains the source of truth for production progress.

---

## BizziBuddi Job Timeline & Workflow Events

### Added

- Added persistent job-linked workflow events using the existing Automation event store.
- Jobs now record creation events automatically.
- Job status changes are recorded automatically with the previous and new status.
- Other job edits are recorded as job update events.
- Added an authenticated job timeline endpoint.
- Added a Timeline control to each BizziBuddi job so its workflow history can be viewed without leaving the Jobs screen.

### Changed

- Automation events can now optionally reference a persistent Job.
- Job workflow history now survives refresh and logout/login with the BizziBuddi account database.

### Notes

- This feature uses the existing Automation event infrastructure rather than introducing a second timeline data store.
- Timeline events are account-scoped and limited to the authenticated user's jobs.

---

## BizziBuddi Membership & Reporting Cleanup

### Changed

- Removed the obsolete statement that Reports were browser-local.
- Development preview messaging now reflects the current account-backed People, Jobs, Calendar, Finance, Automation, Production and Reports modules.
- Membership persistence and server-backed reporting are now represented consistently in the account UI.

---

## BizziBuddi Membership Persistence

### Changed

- Membership selections now persist to the authenticated BizziBuddi workspace.
- Selecting Free, Professional or Business updates the stored workspace membership plan.
- Refreshing or signing back in now restores the selected membership from the server.
- The Plans screen now describes the development-preview persistence accurately.

### Notes

- This is still a development membership preview; no payment or live subscription billing is created.
- The stored plan controls BizziBuddi feature access after refresh.

---

## BizziBuddi Reports Server Storage

### Added

- Added an authenticated BizziBuddi Reports endpoint that generates business reporting from the persistent account database.
- Added server-authoritative totals for People, Jobs, Calendar, Finance and Production.
- Added server-side calculation of upcoming appointments and overdue invoices.
- Added grouped Job status and Production stage reporting.

### Changed

- Reports no longer calculate their primary figures from browser-local BizziBuddi records.
- The Reports screen now loads the latest account-backed figures when opened.
- Reports now shows a clear server-load error instead of silently falling back to local preview data.

### Notes

- Reports remains available to Business membership levels.
- No separate Reports data table is required because the report is derived from the persistent business modules.

---

## BizziBuddi Production Database Storage

### Added

- Added a persistent `bizzibuddi_production` database table tied to the authenticated BizziBuddi account.
- Added authenticated Production list, save, update and delete endpoints.
- Added server-side validation for production stages, ready-by dates, notes and production tasks.
- Added account-safe links between Production records and persistent Jobs.
- Added one-time migration support for legacy browser-local Production records.

### Changed

- Production records are no longer stored as the primary browser-local business data.
- Production progress now survives refresh and logout/login through the BizziBuddi account database.
- Saving production progress now reports server-side failures instead of silently storing browser data.
- Dashboard and account messaging now identify Production as an account-backed module.

### Notes

- Production remains available to Business membership level.
- Reports remains browser-local until its migration stage.
- Billing/subscriptions remain disconnected; membership selection is still a local preview.

---

## BizziBuddi Automation Database Storage

### Added

- Added persistent BizziBuddi automation event storage tied to the authenticated account.
- Added authenticated Automation event list and event creation endpoints.
- Added a server-side automation check for overdue invoices.
- Added duplicate-safe automation source keys so repeated checks do not create duplicate flags.
- Added persistent appointment reminder events linked to the saved calendar appointment.

### Changed

- Automation events are no longer stored in browser localStorage.
- Automation events now survive refresh and logout/login.
- Running Automation checks now evaluates the account's persistent Finance records on the server.
- The Automation screen now reports newly flagged items from the server.

### Notes

- Automation remains available to Professional and Business membership levels.
- Automation currently prepares and stores follow-up events; it does not send email, SMS or external notifications.
- Production and Reports remain browser-local preview data until their migration stages.

---

## BizziBuddi Finance Migration Fix

- Fixed an incorrectly placed Finance database migration that caused `server/index.js` to fail parsing.
- Restored the migration to the main migration array so the backend can start and apply the Finance schema normally.

---

## BizziBuddi Finance Database Storage

### Added

- Added persistent BizziBuddi invoice and payment tables.
- Added authenticated Finance list and create endpoints.
- Added authenticated invoice payment recording.
- Added automatic invoice balance calculation from recorded payments.
- Added automatic financial status handling for Issued, Part Paid, Paid and Overdue invoices.
- Added account-safe links between invoices and People.
- Added server-side validation for invoice amounts, dates and payments.

### Changed

- Finance is no longer stored in browser localStorage.
- Invoice records now survive refresh and logout/login.
- Mark paid now records a real payment against the invoice instead of changing a browser-only status.
- Finance totals now use server-authoritative balances and payment totals.
- BizziBuddi account messaging now identifies People, Jobs, Calendar and Finance as persistent account-backed modules.

### Notes

- Finance remains available to Professional and Business membership levels.
- Billing/subscriptions are still not connected; membership selection remains a local preview.
- Automation, Production and Reports remain browser-local preview data for their future migration stages.

---

## BizziBuddi Calendar Load Fix

- Prevent a Calendar API/load failure from clearing successfully loaded People and Jobs.
- Account startup now handles People, Jobs and Calendar loading independently.

---

## BizziBuddi Calendar Database Storage

### Added

- Added a dedicated `bizzibuddi_calendar` database table tied to the authenticated BizziBuddi account.
- Added persistent calendar entries linked to People and Jobs.
- Added authenticated Calendar list, create, update and delete endpoints.
- Added server-side validation for appointment title, date, time, duration, buffer and status.
- Added safe `ON DELETE SET NULL` relationships so deleting a Person or Job does not delete calendar history.
- Added Edit and Delete controls with confirmation and error handling.

### Changed

- Calendar appointments are no longer stored in browser localStorage.
- Calendar data now survives refresh and logout/login.
- Calendar selectors use the real persistent People and Jobs records.
- Free accounts retain basic appointment details, while Professional and Business accounts expose the existing advanced scheduling controls.

### Notes

- People, Jobs and Calendar are now persistent BizziBuddi business-data modules.
- Finance, Automation, Production and Reports remain browser-local preview data until their respective migration stages.

---

## BizziBuddi Jobs Database Storage

### Added

- Added a dedicated `bizzibuddi_jobs` database table linked to the authenticated BizziBuddi account.
- Linked each job to a persistent BizziBuddi Person record.
- Added authenticated Jobs list, create, update and delete endpoints.
- Added server-side validation for job name, assigned person and status.
- Added safe `ON DELETE SET NULL` handling so deleting a Person does not delete their Jobs.
- Updated the Jobs screen to load and save records through the server database.
- Added Edit and Delete actions with confirmation and save-state/error handling.

### Changed

- Jobs are no longer stored in browser localStorage.
- Jobs now survive refresh and logout/login through persistent account storage.
- The Jobs client selector uses the real People database IDs.
- If a linked Person is deleted, the Job remains and is displayed as Unassigned.

### Notes

- People and Jobs are now the first two persistent BizziBuddi business-data modules.
- Calendar, Finance, Automation, Production and Reports remain browser-local preview data until their respective migration stages.

---

## BizziBuddi People Compile Fix

### Fixed

- Removed a duplicate `smallActionButton` declaration introduced while finishing People edit and delete support.
- Restored the BizziBuddi account page to a valid Vite/JSX build.
- Preserved the existing People Edit and Delete functionality.

---

## BizziBuddi People Edit, Delete & Cleanup

### Added

- Added server-backed People editing.
- Added server-backed People deletion with account ownership checks.
- Added Edit and Delete actions to each People record.
- Added confirmation before permanently deleting a person.
- Added clear save/delete error handling and save-state feedback.

### Changed

- People now have complete first-stage CRUD support: create, read, update and delete.
- The People form now supports both adding and editing records without changing the existing visual direction.
- The previous duplicate test records can now be safely cleaned up through the People interface.

### Notes

- People remain persistent database records tied to the authenticated BizziBuddi account.
- Jobs have not yet been migrated and therefore are not yet linked to People at the database level.

---

## BizziBuddi People Save Form Fix

### Fixed

- Fixed the People form attempting to call `reset()` on React's cleared event target after the asynchronous database save completed.
- People can now be saved without the post-save `Cannot read properties of null (reading 'reset')` error.
- Preserved the server-backed People persistence introduced in the previous release.

---

## BizziBuddi People Database Storage

### Added

- Added a dedicated `bizzibuddi_people` database table linked to the authenticated BizziBuddi account.
- Added authenticated People list and create endpoints.
- Added server-side validation for person name, email and phone details.
- Updated the BizziBuddi People screen to load records from the server database.
- Updated new People records to persist through the authenticated account session.

### Changed

- People are no longer stored in browser localStorage.
- Existing local demo storage remains in place for the other BizziBuddi modules until each module is migrated.
- People records are scoped to the authenticated BizziBuddi account.

### Notes

- This is the first BizziBuddi business-data module moved to persistent server storage.
- Jobs, Calendar, Finance, Automation, Production and Reports remain browser-local preview data for their respective migration stages.

---

## BizziBuddi Logged-Out Help Navigation Styling

### Fixed

- Moved the shared BizziBuddi account-page Help & Support navigation styles outside the authenticated-account conditional.
- Logged-out users now see the intended styled Ask Buddi and Help & Support controls instead of browser-default buttons.
- Kept the floating Ask Buddi launcher account-only.
- Preserved the existing navigation, authentication protection and responsive layout.

---

## BizziBuddi Registration Email Validation Fix

### Fixed

- Corrected the BizziBuddi server-side email validation regular expression.
- Valid email addresses containing the letter `s` are now accepted correctly during account registration.
- Preserved the existing authentication flow, password validation and account security behaviour.

---

## BizziBuddi Real Account Authentication

### Added

- Replaced the BizziBuddi browser-only mock registration and login with a real server-backed account flow.
- Added persistent BizziBuddi user records using the existing account foundation database.
- Added username support with a unique database index.
- Added secure password hashing using Node's built-in scrypt implementation with per-password salts.
- Added server-side BizziBuddi sessions stored in SQLite with random session tokens, expiry and server-side logout invalidation.
- Added same-origin authentication endpoints for registration, login, session recovery, business setup and logout.
- Added local BizziBuddi authentication service and Vite proxy support.
- Connected the production gateway to the same BizziBuddi authentication service logic so local and public builds use the same account behaviour.
- Scoped the remaining browser-local BizziBuddi demo business records to the authenticated account ID to prevent users in the same browser from sharing those preview records.
- Protected the account dashboard and business modules from unauthenticated access in the account UI.

### Changed

- BizziBuddi account creation and login no longer store account credentials in localStorage.
- Business setup now persists the business name to the server account record.
- The account preview now clearly distinguishes live account authentication from the remaining local business-data preview.
- Existing Chrysalis authentication remains separate and unchanged.
- Membership plan selection remains a local preview until billing/subscriptions are implemented.

### Notes

- People, Jobs, Calendar, Finance, Automation, Production and Reports are still browser-local preview data at this stage.
- The next data-storage stage will move those records behind the authenticated account and server database.

---

## BizziBuddi Mobile Dashboard Buddi Layout

### Fixed

- Made the Dashboard Ask Buddi card responsive on narrow mobile screens.
- Stacked the Buddi card content and full-width action button on small screens so the description no longer collapses into a narrow column.
- Hid the floating Ask Buddi launcher on the Dashboard at mobile widths to prevent it from obscuring dashboard content.
- Preserved the existing desktop and tablet dashboard layout and Buddi access on other account views.

# Changelog

## BizziBuddi Buddi Direct Actions

- Added direct navigation actions to Buddi responses for Finance, Calendar, Jobs and Production.
- Actions are suggested from the question and the supplied dashboard attention data, keeping them relevant to the current business picture.
- Attention responses can now lead directly from an overdue payment, today's appointments, waiting jobs or ready production to the relevant BizziBuddi area.
- Kept the Buddi experience read-only; these actions only navigate and do not modify records.

## BizziBuddi Dashboard-to-Buddi Attention Flow

- Connected the dashboard's **Ask Buddi what needs attention â†’** action directly to Buddi.
- Added the dashboard attention picture to Buddi's supplied business context so the response is grounded in the same overdue payments, today's appointments, waiting jobs and ready production items shown on the dashboard.
- Automatically sends **What needs attention today?** when that dashboard action is used, instead of merely opening the Buddi screen.
- Added BizziBuddi-specific assistant guidance to keep attention responses concise, prioritised and practical.
- Kept Buddi read-only; no records are created or changed by this flow.

## BizziBuddi Dashboard Attention Overview

- Made **What needs attention today?** the central dashboard business overview.
- Added live attention items for overdue invoices, today's appointments, waiting jobs and production ready items.
- Added summary figures for attention count, today's appointments, open jobs and outstanding money.
- Added direct navigation from each attention item into the relevant BizziBuddi area.
- Added prominent **Ask Buddi** actions so Buddi can help interpret the current business picture.
- Preserved the existing dashboard stats, membership access and quick actions beneath the new overview.

## BizziBuddi Support Form Runtime Fix

- Fixed the Contact Support blank-page error caused by the support textarea style referencing `inputStyle` before that style was initialized.
- Kept the support textarea styling visually consistent without introducing a dependency on declaration order.

## BizziBuddi Help Centre Contact Support

- Added a functional **Contact support** panel to Help & Support.
- Added support categories covering the main BizziBuddi areas.
- Added subject, message, name and email fields with local demo persistence.
- Added a clear confirmation state and support-request history storage for the current browser.
- Kept the experience ready for a future connection to a real support service without inventing a support endpoint.

## BizziBuddi Help Centre FAQs

- Added an expandable **Frequently asked questions** section to Help & Support.
- Added practical answers covering BizziBuddi, memberships, People, Jobs, Calendar, Buddi, upgrading and getting help.
- Added automatic scrolling to the FAQ section when opened.
- Kept the FAQ interaction consistent with the existing Getting Started and Feature Guides Help Centre pattern.

## BizziBuddi Help Centre Feature Guides

- Made the **Getting Started** selection automatically scroll to the **BIZZIBUDDI QUICK START** guide.
- Added an expandable **Feature Guides** Help Centre experience covering People, Jobs, Calendar, Finance, Automation, Production and Reports.
- Added feature-specific explanations, practical steps and direct navigation into each available BizziBuddi area.
- Kept the existing Help & Support structure and visual language intact.

## BizziBuddi Getting Started Style Collision Fix

- Fixed the blank BizziBuddi account page caused by the Getting Started item array being passed to a React `style` prop.
- Renamed the Getting Started data collection separately from its layout style object.
- Preserved the existing Getting Started design and behaviour.

## BizziBuddi Help Navigation CSS Rendering Fix

- Moved the new help-navigation presentation from React inline style objects into scoped CSS classes.
- Removed the CSSStyleDeclaration indexed-property failure that could blank the local account page in Chromium.
- Preserved the approved Ask Buddi / Help & Support visual design and responsive behaviour.


## BizziBuddi Getting Started Guide

- Added a guided five-step **Getting Started** experience inside Help & Support.
- Added direct actions into the dashboard, People, Jobs, Calendar and Ask Buddi areas.
- Kept the guide local and lightweight with no changes to account, billing or business data architecture.


## BizziBuddi Help Navigation Runtime Fix

- Corrected the Ask Buddi/help navigation icon style reference that caused the account page to render blank.
- No visual or behavioural changes beyond restoring the new help navigation.


## BizziBuddi Help Navigation Visual Upgrade

- Elevated the **Need a hand?** area into a larger, more prominent help block.
- Made **Ask Buddi** the visually dominant assistance action.
- Added supporting descriptions and directional arrows to both help actions.
- Replaced the generic robot emoji treatment with a cleaner chat-style Buddi icon.
- Kept the approved BizziBuddi colour language and existing interactions intact.


## BizziBuddi Help Navigation Hierarchy

- Grouped **Ask Buddi** and **Help & Support** as a dedicated assistance area in the account navigation.
- Added clearer visual hierarchy so Buddi is the primary help action while Help & Support remains directly beside it.
- Preserved the existing account navigation and assistant behaviour.


## BizziBuddi Help & Floating Buddi

- Added a dedicated **Help & Support** area to the BizziBuddi account experience.
- Added **Ask Buddi** as the primary action from Help & Support.
- Added a persistent floating **Ask Buddi** launcher for signed-in/local account previews.
- Kept the existing Buddi assistant, branding and business-data context intact.


All notable changes to Chrysalis are recorded here.

---

## BizziBuddi Buddi Dashboard Visibility

### Added

- Added a dedicated Ask Buddi navigation tab to the BizziBuddi account experience.
- Added a prominent Buddi assistant card near the top of the BizziBuddi business dashboard.
- Kept the existing Ask Buddi dashboard action and assistant experience intact.

## BizziBuddi Buddi Import Fix

### Fixed

- Corrected the BizziBuddi account Buddi component's relative logo import so Vite resolves the shared BizziBuddi logo correctly.

## BizziBuddi Account Buddi Assistant

### Added

- Added a dedicated Buddi assistant experience inside the BizziBuddi account dashboard.
- Added an Ask Buddi dashboard action that opens the assistant with the current local BizziBuddi business data as context.
- Added quick business questions covering attention, workload, upcoming activity, outstanding money and jobs in progress.
- Added the visible â€œBuddi is thinkingâ€ animation while the assistant is processing a request.
- Added business-aware assistant prompting so the shared OpenAI service identifies the account experience as BizziBuddi and responds as Buddi.
- Kept this first account integration informational only: Buddi does not create or modify BizziBuddi records from this screen.

## BizziBuddi Production JSX Parsing Fix

### Fixed

- Reworked the BizziBuddi Production panel JSX structure to remove the nested fragment/conditional structure that was causing the Vite JSX transform failure.
- Preserved the existing Business-only production tracking behaviour and UI while simplifying its render structure.

## BizziBuddi Entry and Account Flow

### Fixed

- Connected the public BizziBuddi hero and closing CTA buttons directly to account creation.
- Connected the public pricing buttons to BizziBuddi account creation for Free and the membership plans preview for Professional and Business.
- Connected the BizziBuddi landing-page Log in links directly to the BizziBuddi account login view.
- Added a clear Log out action to the BizziBuddi account dashboard.
- Preserved local BizziBuddi business data when logging out so the mock account can be logged into again.
- Updated the mock login flow to recover the stored local account after logout.
- Kept billing, subscriptions and real authentication disconnected as planned.


## BizziBuddi Business Advanced Reporting Preview

### Added

- Added a Business-only Advanced Reporting preview to BizziBuddi.
- Added business-at-a-glance metrics for people, open jobs, upcoming appointments and outstanding invoices.
- Added finance reporting for invoiced, paid, outstanding and overdue amounts.
- Added job status reporting across New, In progress, Waiting and Complete.
- Added calendar activity reporting for total, upcoming, booked/confirmed and cancelled appointments.
- Added production status reporting for active, complete and stage-level production records.
- Kept reporting local-only and calculated from existing BizziBuddi browser data.
- Added Reports to the BizziBuddi dashboard and membership access experience.
- Locked Advanced Reporting for Free and Professional membership with an upgrade path to Business.


## BizziBuddi Business Production Tracking Preview

### Added

- Added a local BizziBuddi Production preview for Business membership.
- Added production stages from Not started through Complete.
- Added ready-by dates and production notes.
- Added production task entry for each tracked job.
- Added production progress visibility and tracked-job summaries.
- Added Production to the BizziBuddi dashboard and membership access experience.
- Locked Production for Free and Professional membership with an upgrade path to Business.
- Kept production tracking local-only and independent from the existing production Chrysalis garment workflow.


---

## BizziBuddi Professional Automation Preview

### Added

- Added a local BizziBuddi Automation preview for Professional and Business membership.
- Added automatic local reminder events when appointments are created.
- Added a local overdue-invoice automation check.
- Added automation event history to the BizziBuddi account preview.
- Added Automation to the BizziBuddi dashboard and membership access experience.
- Locked Automation for Free membership with an upgrade path to membership plans.
- Kept automation local-only with no external email, messaging or notification delivery.


---

## BizziBuddi Advanced Scheduling Preview

### Added

- Added Professional and Business advanced scheduling controls to the BizziBuddi calendar preview.
- Added appointment duration tracking.
- Added optional buffer time between appointments.
- Added appointment status tracking for Booked, Confirmed, Pending and Cancelled.
- Added advanced scheduling details to appointment listings.
- Clearly identify the Professional scheduling capability in the calendar preview.
- Kept Free membership on the existing basic calendar experience.
- Kept advanced scheduling local-only and independent from the production Chrysalis Calendar implementation.


## BizziBuddi Professional Finance Preview

### Added

- Added a local BizziBuddi Finance preview for Professional and Business membership.
- Added local invoice creation with client, amount and due date.
- Added invoice totals for outstanding and paid amounts.
- Added local invoice payment status with a simple Mark paid workflow.
- Added local browser persistence for BizziBuddi invoices.
- Locked Finance for Free membership and provided an upgrade path to the membership plans.
- Kept the finance preview independent from the existing production Chrysalis Finance implementation.
- Kept billing, subscriptions and real payment processing disconnected as planned.


## BizziBuddi Calendar Preview

### Added

- Added a local BizziBuddi Calendar preview for the Free membership.
- Added appointment creation with date, time, optional person and notes.
- Added appointment listing ordered by date and time.
- Added local browser persistence for BizziBuddi calendar appointments.
- Added Calendar as a dashboard starting point and business stat.
- Kept the calendar preview independent from the existing production Chrysalis Calendar implementation.

All notable changes to Chrysalis are recorded here.

---

## BizziBuddi Membership Feature Access

### Added

- Added a membership access panel to the BizziBuddi account preview.
- Connected the account preview to the shared membership entitlement helper.
- Clearly show which current and planned capabilities are included in the selected membership.
- Show locked Professional and Business capabilities without pretending those future features are already available.
- Kept the feature-access model local and billing-free as planned.

All notable changes to Chrysalis are recorded here.

---

## BizziBuddi Pricing Baseline

### Changed

- Set the BizziBuddi Professional membership to $29/month.
- Set the BizziBuddi Business membership to $59/month.
- Kept Free at $0 forever.
- Kept pricing centralised in the shared BizziBuddi membership definition so the public pricing and account preview remain aligned.
- Kept billing and subscriptions disconnected as planned; these prices are currently presentation and membership-definition values only.

All notable changes to Chrysalis are recorded here.

---

## BizziBuddi Membership Tiers Foundation

### Changed

- Replaced the four-tier BizziBuddi pricing model with three membership levels: Free, Professional and Business.
- Removed Team membership from the current product direction so BizziBuddi remains focused on individual business owners.
- Removed team and shared-workspace language from the BizziBuddi account preview.
- Added a shared BizziBuddi membership definition with explicit feature entitlements for future feature gating.
- Kept membership selection local-only with no live billing or subscriptions.
- Positioned membership tiers as the mechanism for unlocking additional BizziBuddi functionality as the product expands.

### Membership levels

- Free â€” People & contacts, Basic jobs, Calendar and Dashboard.
- Professional â€” Free features plus Advanced scheduling, Payments & invoices and Automation.
- Business â€” Professional features plus Production tracking, Advanced reporting, Priority features and Professional controls.

## BizziBuddi Jobs Workspace Preview

### Added

- Added the first functional Jobs workspace to the local BizziBuddi preview.
- Added job creation with a job name, client assignment and status.
- Added a simple jobs list with client and status visibility.
- Added local-only job persistence in the browser.
- Connected the workspace welcome screen's â€œCreate a jobâ€ action to the Jobs workspace.
- Kept job creation dependent on a person being available for assignment.


## BizziBuddi People Workspace Preview

### Added

- Added the first functional People workspace to the local BizziBuddi preview.
- Added a simple people list with name, email and phone details.
- Added local-only person creation and browser persistence.
- Connected the workspace welcome screen's â€œAdd your peopleâ€ action to the People workspace.
- Kept the feature independent from the existing Chrysalis People page and real database until the BizziBuddi workspace architecture is ready.


## BizziBuddi Workspace Welcome Preview

### Changed

- Reworked the completed local account dashboard into a simple BizziBuddi workspace welcome screen.
- Replaced the simulated account-dashboard messaging with workspace-focused People, Jobs and plan starting points.
- Added a clearer â€œyour workspace is readyâ€ experience after onboarding.
- Kept all actions local and clearly marked the workspace as a development preview.
- Removed the unused business-name field from account creation so workspace naming remains part of the onboarding step.


## BizziBuddi Account Onboarding Flow

### Changed

- Separated account creation from workspace setup so the business name is collected once during onboarding.
- Added clear step labels for the account and workspace stages.
- Updated the account action labels to make the transition into workspace setup explicit.


## BizziBuddi Start Free Account Entry

### Changed

- Connected the landing-page **Start Free** actions to the BizziBuddi local account creation flow.
- Added support for opening the account page directly in create-account mode.
- Kept pricing-plan buttons as development placeholders with no billing connection.


## BizziBuddi Tablet Closing CTA Compactness

### Changed

- Tightened the closing BizziBuddi CTA section on tablet-sized screens.
- Reduced heading, supporting copy and button spacing while preserving the desktop layout and existing CTA behaviour.


## BizziBuddi Mobile Closing CTA Compactness

### Changed

- Reduced the closing BizziBuddi CTA section footprint on small mobile screens.
- Tightened the heading, supporting copy and CTA spacing while keeping the final message prominent.
- Preserved the desktop CTA layout and existing action behaviour.


## BizziBuddi Tablet Pricing Card Compactness

### Changed

- Reduced pricing-card padding and internal spacing on tablet-sized screens.
- Tightened plan descriptions, feature lists, popular-plan banner and action buttons for the two-column tablet layout.
- Preserved the desktop pricing layout and the more compact small-mobile treatment.


## BizziBuddi Tablet Content Grid Compactness

### Changed

- Changed the Why BizziBuddi and Features cards to use two columns on tablet-sized screens.
- Reduced vertical page length while preserving the single-column mobile layout below 520px.
- Preserved all existing card content, branding and desktop layout.


## BizziBuddi Mobile Content Card Compactness

### Changed

- Reduced Why BizziBuddi and Features card padding and minimum heights on small mobile screens.
- Tightened card headings, supporting text and internal spacing so the public landing page remains compact without changing the desktop layout.
- Preserved all existing card content, branding and responsive structure.


# Changelog

All notable changes to Chrysalis are recorded here.

## BizziBuddi Data Validation

### Added

- Added strict calendar-date validation for invoices, payments, appointments and production ready-by dates.
- Added strict 24-hour time validation for appointments.
- Prevented impossible dates such as February 30 from entering persistent business records.
- Kept existing business rules and user-facing workflows intact.

## BizziBuddi Workflow Testing

### Added

- Added a repeatable workflow contract test covering the authenticated BizziBuddi backend route surface.
- Added UI workflow contract checks for Dashboard, People, Jobs, Calendar, Finance, Automation, Production, Reports and Buddi.
- Added checks for persistent reporting, production, job timeline and measurement-history integrations.
- Added the `npm run test:workflow` command for local beta validation without introducing a new test framework.

## BizziBuddi Responsive Improvements

### Added

- Improved account navigation behaviour at tablet and mobile widths.
- Added a horizontally scrollable, keyboard-focusable container for the monthly statistics table.
- Added mobile-safe image sizing and tighter help navigation layouts.
- Added extra-small-screen navigation and spacing adjustments without changing desktop presentation.

## BizziBuddi Accessibility Improvements

### Added

- Added a keyboard-accessible skip link to jump directly to the account workspace content.
- Added a focusable account-content landmark for keyboard and assistive-technology navigation.
- Added polite live-region announcements for account status and action messages.
- Preserved the existing visible UI, workflows and responsive behaviour.

## BizziBuddi Performance Optimisation

### Changed

- Parallelised legacy Production record migration during account loading.
- Replaced sequential migration requests with Promise.allSettled() so multiple legacy records can migrate concurrently.
- Preserved successful migrations when an individual legacy record fails.
- Preserved the existing cleanup and sorting behaviour after migration.
- Kept the persistent server-backed Production workflow unchanged for current accounts.

## BizziBuddi UI Refinement

### Changed

- Added a consistent account-page interaction layer with smoother button, form-control and focus states.
- Added keyboard-visible focus treatment for navigation, actions and form controls.
- Refined the account navigation into a contained glass-style panel with clearer separation from the page background.
- Improved mobile account-page spacing and navigation containment.
- Respected reduced-motion preferences for the new interaction transitions.
- Preserved all existing account workflows, data handling and branding.

---

## BizziBuddi Mobile Pricing Card Compactness

### Changed

- Reduced pricing-card padding and internal spacing on small mobile screens.
- Tightened plan descriptions, feature lists, popular-plan banner and action buttons.
- Preserved all mock pricing, plans, feature lists and placeholder billing actions.


## BizziBuddi Mobile Content Compactness

### Changed

- Reduced vertical spacing across the public landing-page content sections on tablet and mobile widths.
- Tightened section headings and supporting copy for smaller screens.
- Preserved the desktop layout, content and existing responsive card grids.


## BizziBuddi Mobile Footer Compactness

### Changed

- Reduced the BizziBuddi landing-page footer footprint on small mobile screens.
- Tightened footer column spacing, account links, legal links and the development note.
- Preserved all footer links, legal destinations and branding.


## BizziBuddi Mobile Hero Compactness

### Changed

- Reduced the BizziBuddi landing-page hero footprint on small mobile screens.
- Tightened the hero logo, headline, supporting message and CTA spacing below 520px.
- Preserved the desktop hero hierarchy, branding and content.


## BizziBuddi Mobile Navigation Compactness

### Changed

- Reduced mobile navigation vertical spacing and menu gaps on the public BizziBuddi landing page.
- Reduced the mobile menu button height and horizontal padding.
- Preserved all mobile navigation links, actions and behaviour.


## BizziBuddi Landing Header Compactness

### Changed

- Reduced the sticky header height and horizontal spacing.
- Reduced the header BizziBuddi logo size.
- Tightened desktop navigation spacing.
- Preserved all navigation links, the Start Free placeholder action and mobile menu behaviour.


## BizziBuddi Pricing Section Compactness

### Changed

- Reduced the vertical footprint of the public pricing section.
- Tightened pricing-card padding, typography, feature spacing and button sizing.
- Preserved all four mock plans, pricing values, feature lists and placeholder actions.
- Kept pricing disconnected from billing and subscriptions as planned.


## BizziBuddi Landing Section Compactness

### Changed

- Reduced vertical spacing in the Why BizziBuddi, Features and closing CTA sections.
- Reduced card padding, minimum heights and typography so more content fits comfortably on screen.
- Tightened the BizziBuddi footer layout, links and legal row.
- Preserved the existing content, branding, colours and responsive structure.


## BizziBuddi Landing Hero Compactness

### Changed

- Compact the opening BizziBuddi hero so the core message is visible with substantially less vertical space.
- Reduced the logo, headline, supporting copy and spacing while preserving the existing CTAs.
- Removed the three supporting hero cards from the opening section so the primary brand message has a cleaner, tighter presentation.
- Set the opening brand lockup to â€œBUSINESS SUPPORT, SIMPLIFIED.â€ as requested.


## BizziBuddi Hero Messaging Polish

### Changed

- Set â€œYour personal assistant for business.â€ as the primary hero headline.
- Set â€œGives you time.â€ as the prominent supporting brand promise.
- Set â€œHelping you organise, plan and grow.â€ as supporting explanatory copy.
- Kept â€œBusiness management, simplified.â€ as the approved BizziBuddi tagline.
- Left pricing and account buttons unchanged as development placeholders.

## BizziBuddi Hero Brand Message

### Changed

- Updated the BizziBuddi tagline from â€œBusiness support, simplified.â€ to â€œBusiness management, simplified.â€
- Applied the revised wording consistently to the landing-page hero lockup and sidebar BizziBuddi branding.
- Preserved the existing logo geometry, palette and supporting â€œYour personal assistant for business.â€ message.

## BizziBuddi Landing Hero Hierarchy

### Changed

- Made `BUSINESS MANAGEMENT, SIMPLIFIED` the clear eyebrow statement.
- Reduced `Run your business. With BizziBuddi` to supporting headline status.
- Made `One clear workspace for your people, jobs, production, calendar and money.` the dominant hero message.
- Preserved the approved BizziBuddi logo, palette and existing hero actions.

## Sidebar Rendering Recovery

### Fixed

- Removed the experimental viewport-height logic that was preventing the sidebar from rendering in the local development build.
- Restored the last known working sidebar implementation while retaining the BizziBuddi footer containment fix.
- Kept the approved BizziBuddi branding and navigation behaviour unchanged.

## Sidebar Viewport Reference Error Fix

### Fixed

- Corrected the sidebar viewport state declaration order.
- Prevented `compactSidebar` from referencing `viewportHeight` before it was initialised.
- Restored sidebar rendering after the responsive short-viewport change.

## Sidebar Blank-Screen Hardening

### Fixed

- Removed direct browser viewport access from the sidebar state initializer.
- Initialise viewport height safely before the browser resize effect runs.
- Preserved the responsive short-viewport behaviour without requiring `window` during component initialisation.


---

## BizziBuddi Sidebar Short-Viewport Behaviour

### Changed

- Added responsive sidebar sizing for shorter laptop and browser viewports.
- Reduced non-essential sidebar spacing and control dimensions below 760px viewport height.
- Further compacted the BizziBuddi footer below 650px while preserving the approved logo, messaging and upgrade action.
- Kept the main navigation independently scrollable so all menu items remain accessible.

## BizziBuddi Sidebar Navigation Containment

### Fixed

- Added an explicit overflow boundary around the sidebar's main content region.
- Prevented navigation items from painting beneath the fixed BizziBuddi footer.
- Preserved independent scrolling for the main navigation area.

## BizziBuddi Sidebar Footer Layout Fix

### Fixed

- Reduced the sidebar BizziBuddi footer footprint so it no longer obscures the main navigation.
- Kept the approved shared BizziBuddi logo and final brand treatment intact.
- Constrained the sidebar itself to the viewport so navigation remains contained and scrollable when space is limited.

---

## BizziBuddi Sidebar Branding

### Changed

- Replaced the old pink â€œBâ€ platform card in the sidebar footer with the approved BizziBuddi clock logo and wordmark.
- Applied the navy, blue and cyan BizziBuddi palette to the footer card and upgrade button.
- Added the approved â€œBusiness support, simplified.â€ and â€œYour personal assistant for business.â€ messaging.
- Updated the dark BizziBuddi wordmark so â€œBizziâ€ remains light while â€œBuddiâ€ retains the approved blue treatment.

---

## BizziBuddi Sidebar Footer Branding

### Changed

- Replaced the old BizziBuddi sidebar footer badge with the approved BizziBuddi clock logo and wordmark.
- Added the approved â€œBusiness support, simplified.â€ lockup and â€œYour personal assistant for business.â€ descriptor.
- Kept the footer's existing plans and upgrade action.
- Corrected the Sidebar JSX closing structure so the application compiles cleanly.

---

## BizziBuddi Final Logo Geometry

### Changed

- Rebuilt the BizziBuddi clock mark from the approved final artwork rather than using a loose interpretation.
- Matched the pointed navy stem, clock-hand proportions, three clockwise-increasing segments and equal segment spacing.
- Preserved the approved navy, blue and cyan palette and the no-centre-dot clock treatment.
- Updated the shared logo component so the same approved mark is used consistently throughout the product.

---

## BizziBuddi Assistant Logo Correction

### Changed

- Corrected the Buddi assistant's light-background logo treatment to use the approved navy BizziBuddi mark rather than the dark-background white variant.
- Kept the dark variant for dark launcher surfaces.
- Ensured the same approved clock mark is used consistently across the assistant header, welcome card and Buddi responses.

---

## BizziBuddi Brand Artwork Refinement

### Changed

- Refined the BizziBuddi clock mark to match the supplied brand artwork more closely.
- Updated the wordmark to the navy/blue split used in the supplied artwork and added the â„¢ mark.
- Added the full brand lockup treatment with â€œBUSINESS SUPPORT, SIMPLIFIED.â€, â€œYour personal assistant for business.â€ and â€œORGANISE | PLAN | DO | GROWâ€.
- Applied the refined lockup to the BizziBuddi website hero while retaining the compact mark for the Buddi assistant and launcher.

---

## BizziBuddi Clock Rebrand

### Changed

- Introduced the new BizziBuddi clock-inspired lowercase â€œbâ€ logo.
- Added the navy, blue and cyan BizziBuddi brand palette with slate and light neutrals.
- Applied the new logo and branding to the public BizziBuddi landing page and account experience.
- Updated the Buddi launcher and assistant panel to use the new BizziBuddi visual identity.
- Added the supporting brand message â€œBusiness support, simplified.â€ and â€œYour personal assistant for business.â€
- Added the â€œOrganise | Plan | Do | Growâ€ brand feature line.
- Kept the clock mark's three arc segments evenly spaced while increasing in size clockwise.

---

## Buddi Thinking Animation Reliability

### Fixed

- Restored the visible â€œBuddi is thinkingâ€ label alongside the thinking dots.
- Moved the dot animation styling into the Buddi component so the three dots animate independently and reliably.
- Added staggered animation delays to create a clear bouncing/pulsing sequence.
- Kept the thinking indicator visually prominent while Buddi is processing a request.

---

## Buddi OpenAI Provider

### Changed

- Switched the Buddi assistant service from Gemini to OpenAI.
- Added support for configuring the OpenAI model through `OPENAI_MODEL`.
- Set the default OpenAI model to `gpt-4o-mini`.
- Updated the assistant health response to report the active provider and model.
- Updated the missing-configuration message to reference `OPENAI_API_KEY`.

### Configuration

- Set `OPENAI_API_KEY` in the server environment.
- Optionally set `OPENAI_MODEL` to choose another supported OpenAI model.

---

## BizziBuddi Assistant Visual Polish

### Changed

- Reworked the Buddi assistant panel into a polished, branded studio companion interface.
- Added a structured header with branded identity, greeting and improved visual hierarchy.
- Replaced plain form controls and browser-default action buttons with consistent branded controls.
- Added styled welcome guidance, quick-question pills, conversation message bubbles and Buddi response cards.
- Improved appointment and client creation forms with clearer grouping, spacing and action areas.
- Added a more compact composer with a branded send control.
- Improved panel sizing, scrolling, borders, shadows and responsive behaviour.
- Preserved the existing Buddi question handling, client creation and appointment creation workflows.

---

## Buddi Assistant Improvements

### Added

- Added the BizziBuddi Assistant interface and Buddi branding.
- Added a more prominent â€œAsk Buddiâ€ launcher for quick access to the assistant.
- Added a visible thinking animation while Buddi processes a question.
- Added natural-language question handling through the connected assistant service.
- Added workspace context so Buddi can answer questions about clients, jobs, garments, payments and upcoming work.
- Added recent conversation history, with the latest enquiry displayed first.

### Changed

- Updated the assistant title to display as `BizziBuddi Assistant`.
- Increased and varied the thinking delay to make processing feedback more apparent.
- Removed provider-specific wording from the visible assistant interface and error messages.

### Notes

- Buddi currently provides informational assistance using the workspace data supplied to the current session.
- Action execution and confirmation-based workflow actions remain future enhancements.

---

## Sidebar Submenu Interaction Fix

### Fixed

- Changed parent navigation items to open their flyout menus on click rather than on hover.
- Prevented hovering over a parent menu item from activating or appearing to select its first submenu item.
- Cleared transient submenu hover states when switching or closing menus.
- Preserved deliberate submenu selection only after the user clicks a submenu option.

---

## Scrollbar-Free Chrysalis Sidebar

### Changed

- Removed the visible sidebar navigation scrollbar.
- Reduced menu spacing and control dimensions so the navigation fits more comfortably within the viewport.
- Kept the BizziBuddi promotional card anchored at the bottom of the sidebar.
- Preserved the BizziBuddi card's prominent crimson border, gradient background and upgrade link.
- Prevented the sidebar itself from overflowing the viewport.

---

## BizziBuddi Account Navigation and Login Improvements

### Added

- Added username capture to the local BizziBuddi account preview.
- Added email-address-or-username login matching for the local mock account flow.
- Linked the public `/login` route to the BizziBuddi account and plans experience.
- Added a `View BizziBuddi plans & upgrade â†’` call-to-action to the Chrysalis sidebar platform card.

### Changed

- Updated BizziBuddi navigation hover styling so the Log in link receives the same crimson hover treatment as the other menu items.
- Kept the existing production Chrysalis authentication form available outside the public `/login` route.

### Notes

- The BizziBuddi account flow remains a local browser-only mock experience. It is not yet live authentication or billing.

---

## Account Foundation Database Schema

### Added

- Added database migration v4, named `account-foundation`.
- Added a persistent `users` table for account identity, email, display name, password-hash storage and account status.
- Added a persistent `workspaces` table for business/workspace ownership, slug identity and subscription state.
- Added a `workspace_memberships` table linking users to workspaces with role and membership status.
- Added supporting indexes for account status, workspace ownership, subscription state and membership lookups.
- Kept this stage schema-only: existing business records and API behaviour are unchanged.

### Notes

- No live registration, password handling or workspace data isolation has been wired into the application yet.
- Migration v4 runs through the existing migration/backup system before later account and authentication work.

---

## BizziBuddi Account Preview Blank Screen Fix

### Fixed

- Restored the missing account-preview style declarations, including the navigation tab style, status message, plan grid, dashboard cards and callout styles.
- Prevented the BizziBuddi account preview from failing at runtime with `tabStyle is not defined`.

---

## BizziBuddi Mock Registration and Onboarding

### Added

- Added a local-only mock account creation flow to the BizziBuddi account preview.
- Added local mock login behaviour using browser-stored demo account data.
- Added workspace onboarding with business/workspace name capture.
- Added a simulated account dashboard showing workspace readiness, selected plan and billing status.
- Added local plan selection without creating subscriptions or processing payments.
- Added a reset option to clear the mock account from the current browser.

### Notes

- This feature is for interface and workflow testing only.
- No passwords, accounts, payments or subscription records are sent to a server.
- Real authentication, secure storage and billing remain future implementation work.

---

## Bright Red BizziBuddi Theme Accents

### Changed

- Updated the production authentication screen to use the brighter BizziBuddi crimson-red accent colour.
- Updated the production login background, panel, fields, button, error state and account-upgrade link to match the dark BizziBuddi visual direction.
- Kept the upgrade destination at `/bizzibuddi/account` and preserved the existing live login API flow.

---

## BizziBuddi Account Upgrade Navigation

### Added

- Added a clear `View BizziBuddi plans & upgrade` link to the production Chrysalis login screen.
- Connected the production login experience back to `/bizzibuddi/account` for plan information and upgrade options.
- Preserved the existing authentication flow and login behaviour.

---

## BizziBuddi Account Pricing Alignment

### Changed

- Updated the account preview to use the same four plans as the public BizziBuddi pricing section.
- Added Free at $0 forever, Professional at $9/month, Team at $19/month and Business at $39/month.
- Matched plan descriptions, feature lists and the Most Popular treatment for Team.
- Corrected the Free plan billing label so it displays `forever` rather than `/ month`.

---

## BizziBuddi Account Page Visual Styling

### Changed

- Matched the BizziBuddi account preview background to the public website's dark charcoal-to-crimson gradient.
- Updated account-page colours, panels, tabs, form controls and notices to use the public BizziBuddi visual language.
- Matched the account branding mark and crimson accent treatment to the public site.

---

## BizziBuddi Landing Page Styling

### Changed

- Reworked the hero hierarchy so the main workspace message is the dominant headline.
- Reduced the emphasis of the supporting â€œRun your business. With BizziBuddi.â€ line.
- Removed the redundant â€œIncluded in your workspaceâ€ labels from feature cards.
- Expanded the descriptions for People, Jobs, Production, Calendar, Finance and Reports.
- Refined typography throughout the landing page with lighter font weights, particularly in navigation, branding, buttons and footer content.
- Improved hero text sizing and wrapping for clearer presentation across screen sizes.

---

## bizzibuddi Rebrand

### Changed

- Renamed the public business-management platform branding to bizzibuddi.
- Updated the public platform route and navigation links to `/bizzibuddi`.
- Updated the bizzibuddi landing page, legal pages, footer and application dialog branding.
- Updated the platform logo mark to the new b mark.
- Updated the application sidebar platform attribution to bizzibuddi.

---

## Invoice Payment Reconciliation

### Added

- Invoice balances are now reconciled against payments recorded against the invoice's linked Job.
- Invoice responses now expose the authoritative `amountPaid` and `balance` values derived from Job payments.
- Linked invoices now expose a `paymentStatus` reflecting their current financial state.
- Non-draft linked invoices automatically resolve to `Issued`, `Part Paid`, `Paid` or `Overdue` based on recorded payments and due date.
- Draft invoices remain Draft until they are issued.
- Reconciled payment and balance values are persisted when an invoice is saved so stored invoice data remains aligned with the current financial state.

### Changed

- Invoice financial state no longer depends solely on manually entered `amountPaid`, `balance` or status values when the invoice is linked to a Job.

---

## BizziBuddi Demo â€” People Workspace Positioning

### Fixed

- Made the Demo People module reliably scroll into its own workspace after selecting **People**.
- Reworked the scroll timing to wait for the People panel to mount before positioning it.
- Uses the actual module element as the scroll target and offsets it for the sticky authenticated workspace navigation.
- Keeps the **Add a person** form as the first functional area visible in the People workspace.


---

## BizziBuddi Demo â€” Navigation Isolation

### Changed

- Demo mode now hides the authenticated workspace main navigation.
- Demo mode also hides the authenticated Ask Buddi / Help utility rail.
- The Demo workspace's own Overview, People, Jobs, Calendar, Finance, Production, Automation, Custom fields and Ask Buddi navigation is now the only navigation presented while exploring the sandbox.
- Prevents Demo â†’ People from accidentally routing into the real account-backed People workspace.


---

## BizziBuddi Demo â€” Session Persistence

### Added

- Demo workspace state now persists for the current browser session using sessionStorage.
- Refreshing the Demo no longer discards temporary people, jobs, appointments, production changes or custom fields.
- The active Demo module is restored after refresh.
- Demo session data remains completely isolated from authenticated account data and is never written to the BizziBuddi database.
- **Exit demo** and **Create real account** explicitly clear the temporary Demo session.


---

## BizziBuddi Demo â€” Route Persistence Fix

### Fixed

- Demo module selection now writes an explicit view=demo route.
- The active Demo module is stored in the URL as demoModule.
- Refreshing Demo â†’ People, Jobs, Calendar, Finance or another Demo module now remains inside the isolated Demo workspace.
- Prevents a Demo module from being interpreted as the authenticated account-backed workspace after refresh.


---

## BizziBuddi Demo â€” Authenticated Refresh Isolation

### Fixed

- Demo mode is now detected before authenticated session restoration.
- An active Demo session cannot be replaced by the authenticated account workspace during page refresh.
- Existing login sessions no longer cause Demo to fall through to account-backed Reports, People or other workspace views.
- Demo remains a public, isolated sandbox even when the browser also has an authenticated BizziBuddi session.


---

## BizziBuddi Demo â†’ Real Account Handoff

### Added

- Demo **Create real account** now carries explicit handoff context into account creation.
- Account creation explains that Demo data is not copied into the real workspace.
- New accounts start with a clean business dataset.
- Business onboarding now captures the business type during initial setup.
- Supported starter business types include general business, dressmaker/fashion, hairdresser/salon, tattooist/studio, school/education, trades/field service and consultant/professional services.
- Business type is persisted through the existing account configuration flow so BizziBuddi can apply the appropriate terminology and starter fields.


## BizziBuddi â€” First Real Business Workflow

- [x] Add a guided Person â†’ Job â†’ Appointment â†’ Payment â†’ Today workflow
- [x] Reflect real account data in each workflow step
- [x] Show the next incomplete workflow action directly from Dashboard
- [x] Keep completed steps visibly marked and disable completed actions
- [x] Return to Today as the final workflow step


## BizziBuddi â€” Real Business Buddi

- [x] Make Buddi quick prompts respond to the current account state
- [x] Show a live business snapshot inside Buddi
- [x] Give empty businesses a clear first-use Buddi experience
- [x] Keep existing real-account actions and confirmation workflows intact


## BizziBuddi â€” First Workflow Cross-Linking

- [x] Auto-link an appointment to a clientâ€™s only job when unambiguous
- [x] Let appointment review explicitly select the linked job
- [x] Preserve person â†’ job â†’ appointment relationships in the real account
- [x] Give Buddi relationship-aware workflow context for real businesses
- [x] Keep invoice â†’ payment linkage anchored to the selected client invoice

## BizziBuddi Reports â€” Selection-First Download Flow

### Improved

- Moved CSV, JSON and PDF downloads below the reporting-period controls so users choose the report range before exporting.
- Added clear Step 1 (Report Range) and Step 2 (Download) labels.
- Added explanatory copy showing the exact date range included in downloads.
- Disabled download actions while report data is loading or refreshing, preventing export of a stale period.
- Kept refresh alongside the download actions, using the selected date range.

## BizziBuddi Reports â€” Clearer Period Selection

- Added a visible two-step guide: choose the report period first, then download.
- Highlighted the report-period selector with a numbered step marker and stronger visual treatment.
- Made the date-range purpose and its effect on report figures and downloads explicit.

## BizziBuddi â€” Post-login Navigation

- Route successful login and restored sessions away from the stale `?view=login` URL.
- Send established business accounts to the Dashboard by default when no valid destination view was requested.
- Update the URL and Today navigation state to match the displayed Dashboard.
- Send accounts without business setup to onboarding and keep the URL in sync.


## Unreleased

### BizziBuddi â€” New Account Confirmation

- Added a clear account-created confirmation to the first workspace welcome screen.
- Displayed the account holder, business name, username, email address and current membership.
- Confirmed that passwords are never displayed in the account summary.
- Changed the self-guided action to the clearer **Go to my dashboard** call to action.
- Preserved the existing first-run setup actions and account creation flow.

**Testing:** Pending production build and deployed browser verification.


### BizziBuddi â€” Live Weather Improvements
- Improved location matching and disambiguation for places sharing the same name.
- Added clickable location choices for ambiguous weather and time requests.
- Improved contextual weather follow-ups, including tomorrow's rain probability.
- Corrected weather response formatting.
- Verified backend syntax, production build, and weather follow-ups after backend restart.

**Testing:** Passed.
### BizziBuddi Finance â€” Job Payments

- Added account-scoped job payment records, separate from invoice payment allocations.
- Added support for deposits, part payments, final payments, other payments and refunds.
- Added authenticated API operations for recording, editing and removing job payments.
- Added transaction safeguards, account ownership checks and payment activity auditing.
- Added the Finance â†’ Payments workspace, including payment history and removal confirmation.
- Included job payments in revenue, monthly cashflow, Finance reports and CSV exports.
- Refunded amounts are deducted from received revenue.
- Preserved existing invoice payment handling and invoice balances.
- Added database migration 26 and indexes for job payment records.

### Backend â€” Startup and Database Reliability

- Restored the database API entry point in `server/index.js`.
- Added safe quotes-table initialization for fresh database installations.
- Production startup now waits for database health before starting dependent services.

**Testing:** Passed. Verified job payment creation, editing, refunds, refund calculations, removal confirmation, activity history, cashflow, existing invoice records, Finance CSV export and production build.

### BizziBuddi Reports â€” Job Payment Integration

- Included account-scoped job payments in Business Reports.
- Separated invoice payments, job receipts and job refunds in reporting totals.
- Calculated net job payments after deducting refunds.
- Included job payments in selected-period summaries and monthly statistics.
- Updated business insights to reflect invoice and job payments, less refunds.
- Updated CSV, JSON and PDF exports with the additional financial figures.
- Preserved invoice outstanding balances, invoice counts and collection calculations.
- Improved PDF pagination, table layout and readability.

**Testing:** Passed. Verified report period filtering, job-payment totals, refund handling, CSV export, JSON export, PDF export and one-page PDF layout.

### Donna Workspace Migration â€” Production Preparation

- Added an administrator migration page for importing Donna's Chrysalis Clothes workspace.
- Added a protected migration API with authenticated access and same-origin checks.
- Added migration package validation, including account and workspace identity, schema, record counts and migration history.
- Added a dry-run process that validates the import without committing changes.
- Added automatic pre-import SQLite backup creation for confirmed production imports.
- Added backup verification covering file size, SHA-256 checksum, database integrity and foreign-key constraints.
- Added explicit confirmation safeguards before production data is changed.
- Preserved existing customer accounts and account-specific production data during migration.

**Testing:** Passed. Verified the 96-record migration against a disposable database, confirmed all four original customer accounts remained intact, tested rejection without confirmation, and verified the pre-import backup. Production deployment and import remain pending.


### Jobs — Form Placement and Edit Focus

- Moved the Create a job form to the top of the Jobs page, above the existing job list.
- Improved job editing so the updated job remains selected and receives focus after saving.

**Testing:** Passed. Confirmed the Create a job form appears above the job list and successfully tested editing and saving an existing job.



### Invoice editing and printed totals correction (2026-11-30)

- Removed the backend rule that rejected edits to every non-Draft invoice; document edits now preserve the stored lifecycle status and do not modify payment records.
- Retained the financial safeguard preventing an edited invoice total from falling below recorded payments.
- Invoice printouts now show the saved subtotal and tax amount/rate when present, alongside total, paid and balance.
- Validation: backend syntax checks, workflow contract checks, production release checks and Vite build passed. Browser-based and live production acceptance testing remain outstanding.
