import fs from "node:fs";
import path from "node:path";

const root = process.cwd();

function read(relativePath) {
  return fs.readFileSync(path.join(root, relativePath), "utf8");
}

function assertContains(source, marker, description) {
  if (!source.includes(marker)) {
    throw new Error(`Missing workflow contract: ${description}`);
  }
}

const auth = read("server/bizzibuddi-auth.js");
const page = read("src/pages/BizzibuddiAccountPage.jsx");

const routeContracts = [
  ["GET", "/api/bizzibuddi/auth/health"],
  ["POST", "/api/bizzibuddi/auth/register"],
  ["POST", "/api/bizzibuddi/auth/login"],
  ["GET", "/api/bizzibuddi/auth/reports"],
  ["GET", "/api/bizzibuddi/auth/production"],
  ["POST", "/api/bizzibuddi/auth/production"],
  ["PUT", "url.pathname.startsWith(\"/api/bizzibuddi/auth/production/\")"],
  ["DELETE", "url.pathname.startsWith(\"/api/bizzibuddi/auth/production/\")"],
  ["GET", "/api/bizzibuddi/auth/automation"],
  ["POST", "/api/bizzibuddi/auth/automation/events"],
  ["POST", "/api/bizzibuddi/auth/automation/checks"],
  ["DELETE", "/api/bizzibuddi/auth/automation/reset"],
  ["GET", "/api/bizzibuddi/auth/invoices"],
  ["POST", "/api/bizzibuddi/auth/invoices"],
  ["GET", 'url.pathname.endsWith("/payments")'],
  ["POST", 'url.pathname.endsWith("/payments")'],
  ["PUT", 'url.pathname.startsWith("/api/bizzibuddi/auth/payments/")'],
  ["DELETE", 'url.pathname.startsWith("/api/bizzibuddi/auth/payments/")'],
  ["PUT", 'url.pathname.includes("/payments/")'],
  ["GET", "/api/bizzibuddi/auth/calendar"],
  ["POST", "/api/bizzibuddi/auth/calendar"],
  ["PUT", "url.pathname.startsWith(\"/api/bizzibuddi/auth/calendar/\")"],
  ["DELETE", "url.pathname.startsWith(\"/api/bizzibuddi/auth/calendar/\")"],
  ["GET", "/api/bizzibuddi/auth/jobs"],
  ["POST", "/api/bizzibuddi/auth/jobs"],
  ["GET", "url.pathname.startsWith(\"/api/bizzibuddi/auth/jobs/\")"],
  ["PUT", "url.pathname.startsWith(\"/api/bizzibuddi/auth/jobs/\")"],
  ["DELETE", "url.pathname.startsWith(\"/api/bizzibuddi/auth/jobs/\")"],
  ["GET", "/api/bizzibuddi/auth/people"],
  ["POST", "/api/bizzibuddi/auth/people"],
  ["PUT", "url.pathname.match(/^\\/api\\/bizzibuddi\\/auth\\/people\\/[^/]+$/)"],
  ["DELETE", "url.pathname.match(/^\\/api\\/bizzibuddi\\/auth\\/people\\/[^/]+$/)"],
  ["GET", "url.pathname.match(/^\\/api\\/bizzibuddi\\/auth\\/people\\/[^/]+\\/measurements$/)"],
  ["POST", "url.pathname.match(/^\\/api\\/bizzibuddi\\/auth\\/people\\/[^/]+\\/measurements$/)"],
  ["GET", "/api/bizzibuddi/auth/me"],
  ["PUT", "/api/bizzibuddi/auth/account"],
  ["POST", "/api/bizzibuddi/auth/logout"],
];


assertContains(page, "getReportsDateRange", "Reports date range selector");
assertContains(page, "financial-year", "selectable Australian financial years");
assertContains(page, "exportBizziBuddiReportPdf", "PDF report export");
assertContains(page, "downloadReportJson", "JSON report export");
assertContains(page, "Export CSV", "CSV report export");
assertContains(auth, "periodSummary", "date-filtered report summary");
assertContains(auth, "getMonthlyBizziBuddiStatistics(userId, now, { start: periodStart, end: periodEnd })", "monthly statistics follow selected report period");

for (const [method, marker] of routeContracts) {
  assertContains(auth, `request.method === "${method}"`, `${method} route handling`);
  assertContains(auth, marker, `${method} ${marker}`);
}

[
  ["Dashboard", 'setView("dashboard")'],
  ["People", 'selectView("people")'],
  ["Jobs", 'selectView("jobs")'],
  ["Calendar", 'selectView("calendar")'],
  ["Finance", 'selectView("finance")'],
  ["Automation", 'selectView("automation")'],
  ["Production", 'selectView("production")'],
  ["Reports", 'selectView("reports")'],
  ["Buddi", 'setView("buddi")'],
  ["persistent account loading", "/api/bizzibuddi/auth/reports"],

  ["production persistence", "/api/bizzibuddi/auth/production"],
  ["job timeline", "/api/bizzibuddi/auth/jobs/"],
  ["measurement history", "/api/bizzibuddi/auth/people/"],
].forEach(([name, marker]) => assertContains(page, marker, name));


assertContains(read("server/bizzibuddi-auth.js"), "periodSummary", "date-filtered report summary");
assertContains(read("server/bizzibuddi-auth.js"), "getMonthlyBizziBuddiStatistics(userId, now, { start: periodStart, end: periodEnd })", "monthly statistics follow selected report period");

assertContains(page, "Promise.allSettled", "concurrent legacy production migration");
assertContains(page, "aria-live=\"polite\"", "accessible status messaging");
assertContains(page, "bizzibuddi-table-scroll", "responsive reporting table");
assertContains(page, "bizzibuddi-skip-link", "keyboard skip navigation");
assertContains(page, "{account && shortcutHelpOpen && (", "account page shortcut help wrapper");
assertContains(page, "</main>", "account page main closure");
assertContains(page, "const filteredPeople = normalizedQuery", "people search filtering");
assertContains(page, "{filteredPeople.map((person) => {", "filtered people render");
assertContains(page, "const filteredPeople = normalizedQuery", "People filtering uses an explicit filtered list");
assertContains(page, "days <= 7;", "Today View production due-soon seven-day window");
assertContains(read("src/components/common/DonnaAssistant.jsx"), "BuddiFocusCard", "Buddi Focus assistant integration");
assertContains(read("src/components/common/BuddiFocusCard.jsx"), "BUDDI FOCUS", "Buddi Focus card");
assertContains(read("src/components/common/BuddiFocusCard.jsx"), "What deserves your attention?", "Buddi Focus heading");
assertContains(read("src/components/common/DonnaAssistant.jsx"), "createJob", "Buddi job creation persistence");
assertContains(read("src/components/common/DonnaAssistant.jsx"), "Create a job", "Buddi job creation form");
assertContains(read("src/components/common/DonnaAssistant.jsx"), "Create a job", "Buddi job creation quick action");
assertContains(read("src/components/common/DonnaAssistant.jsx"), "parseJobRequest", "Buddi natural-language job parsing");
assertContains(read("src/components/common/DonnaAssistant.jsx"), "isJobRequest", "Buddi job command routing");
assertContains(read("src/components/common/DonnaAssistant.jsx"), "prefilledJob", "Buddi job review prefill");
assertContains(read("src/components/common/DonnaAssistant.jsx"), "Nothing is saved until you confirm.", "Buddi job confirmation guard");

assertContains(read("src/components/common/BizziBuddiAccountBuddi.jsx"), "parseNaturalJobRequest", "account Buddi natural-language job parsing");
assertContains(read("src/components/common/BizziBuddiAccountBuddi.jsx"), "requestedPersonName", "account Buddi requested-person parsing");
assertContains(read("src/components/common/BizziBuddiAccountBuddi.jsx"), "Create new client", "account Buddi unmatched-client creation option");
assertContains(read("src/components/common/BizziBuddiAccountBuddi.jsx"), "onAddPerson", "account Buddi new-client persistence integration");
assertContains(read("src/components/common/BizziBuddiAccountBuddi.jsx"), "Please select an existing person or create a new client before saving.", "account Buddi unresolved-person save guard");
assertContains(read("src/components/common/BizziBuddiAccountBuddi.jsx"), "isJobRequest", "account Buddi job command routing");
assertContains(read("src/components/common/BizziBuddiAccountBuddi.jsx"), "confirmCreateJob", "account Buddi job confirmation");
assertContains(read("src/components/common/BizziBuddiAccountBuddi.jsx"), "Nothing changes until you confirm.", "account Buddi confirmation guard");
assertContains(read("src/components/common/BizziBuddiAccountBuddi.jsx"), "onAddJob", "account Buddi Jobs API integration");
assertContains(read("src/components/common/BizziBuddiAccountBuddi.jsx"), "parseNaturalDate", "account Buddi natural-language due dates");
assertContains(read("src/components/common/BizziBuddiAccountBuddi.jsx"), "parseNaturalPrice", "account Buddi natural-language pricing");
assertContains(read("src/components/common/BizziBuddiAccountBuddi.jsx"), "Due date", "account Buddi due-date review field");
assertContains(read("src/components/common/BizziBuddiAccountBuddi.jsx"), "Price (AUD)", "account Buddi price review field");
assertContains(read("src/components/common/BizziBuddiAccountBuddi.jsx"), "dueDate: jobDraft.dueDate", "account Buddi due-date persistence payload");
assertContains(read("src/components/common/BizziBuddiAccountBuddi.jsx"), "price: Number(jobDraft.price)", "account Buddi price persistence payload");
assertContains(read("server/index.js"), "bizzibuddi-job-dates-and-pricing", "BizziBuddi job date/price migration");
assertContains(read("server/bizzibuddi-auth.js"), "due_date", "BizziBuddi job due-date persistence");
assertContains(read("server/bizzibuddi-auth.js"), "price", "BizziBuddi job price persistence");
assertContains(read("server/bizzibuddi-auth.js"), "UPDATE bizzibuddi_production", "BizziBuddi job due-date production sync");

assertContains(read("src/pages/BizzibuddiAccountPage.jsx"), "onAddJob={async (job)", "account Buddi job persistence callback");
assertContains(read("server/bizzibuddi-auth.js"), "function getInvoicePayments", "persistent invoice payment history query");
assertContains(read("server/bizzibuddi-auth.js"), "payments: getInvoicePayments(userId, invoice.id)", "invoice list includes persistent payment history");
assertContains(read("src/pages/BizzibuddiAccountPage.jsx"), "Array.isArray(invoice.payments)", "Finance consumes persisted invoice payments");
assertContains(read("server/bizzibuddi-auth.js"), "function toInvoicePayment", "invoice payment response mapping");
assertContains(read("src/pages/BizzibuddiAccountPage.jsx"), "PAYMENT HISTORY", "finance payment history rendering");
assertContains(read("src/pages/BizzibuddiAccountPage.jsx"), "paymentsByInvoice", "finance payment history state");


assertContains(read("server/bizzibuddi-auth.js"), "function updateInvoicePayment", "persistent payment correction workflow");
assertContains(read("src/pages/BizzibuddiAccountPage.jsx"), "PAYMENT ACTIVITY", "Finance payment activity UI");
assertContains(read("server/bizzibuddi-auth.js"), "finance-payment-removed", "payment removed audit event");
assertContains(read("server/bizzibuddi-auth.js"), "finance-payment-updated", "payment updated audit event");
assertContains(read("server/bizzibuddi-auth.js"), "finance-payment-recorded", "payment recorded audit event");
assertContains(read("server/bizzibuddi-auth.js"), "function getInvoicePaymentActivity", "persistent finance payment activity");
assertContains(auth, "if (!payment || payment.invoice_id !== invoiceId)", "payment correction verifies persisted invoice identity");
assertContains(auth, "actualInvoiceId = payment.invoice_id;", "payment correction uses persisted payment invoice identity");
assertContains(auth, "getInvoicePaymentTotal(userId, actualInvoiceId)", "payment correction calculates balance against persisted invoice");
assertContains(read("server/bizzibuddi-auth.js"), "UPDATE bizzibuddi_payments", "payment correction persistence");
assertContains(read("src/pages/BizzibuddiAccountPage.jsx"), "function handleUpdatePayment", "Finance payment correction handler");
assertContains(read("src/pages/BizzibuddiAccountPage.jsx"), "Remove", "Finance payment removal UI");
assertContains(read("src/pages/BizzibuddiAccountPage.jsx"), "function handleDeletePayment", "Finance payment removal handler");
assertContains(read("server/bizzibuddi-auth.js"), "DELETE FROM bizzibuddi_payments", "payment removal persistence");
assertContains(read("server/bizzibuddi-auth.js"), "function deleteInvoicePayment", "persistent payment removal workflow");
assertContains(read("src/pages/BizzibuddiAccountPage.jsx"), '"/api/bizzibuddi/auth/payments/"', "Finance payment correction uses payment-specific API route");
assertContains(read("src/pages/BizzibuddiAccountPage.jsx"), "EDIT PAYMENT", "Finance payment correction UI");
assertContains(read("src/pages/BizzibuddiAccountPage.jsx"), "onUpdatePayment={updateAccountPayment}", "Finance payment correction integration");
console.log("BizziBuddi workflow contract checks passed.");
assertContains(page, "function handleOpenJob(jobId)", "jobs timeline open-job handler");
assertContains(page, "onClick={() => handleOpenJob(item.jobId)}", "jobs timeline open-job action");

assertContains(page, "setTimelineJobId(null);", "jobs open-job closes timeline");
assertContains(page, "setTimeline([]);", "jobs open-job clears timeline");
assertContains(page, "focusedJobRef.current?.scrollIntoView(", "jobs open-job scrolls selected workspace into view");
assertContains(page, "setSelectedJobId(String(job.id));", "jobs open-job focuses selected job");
assertContains(page, "function handleOpenJob(jobId)", "people timeline open-job handler");
assertContains(page, "setTimelinePersonId(null);", "people timeline clears selected person timeline");
assertContains(page, "onOpenJob?.(jobId);", "people timeline delegates navigation to Jobs workspace");
assertContains(read("src/components/common/BizziBuddiAccountBuddi.jsx"), "parseNaturalAppointmentRequest", "account Buddi natural-language appointment parsing");
assertContains(read("src/components/common/BizziBuddiAccountBuddi.jsx"), "parseNaturalTime", "account Buddi natural appointment time parsing");
assertContains(read("src/components/common/BizziBuddiAccountBuddi.jsx"), "CONFIRM NEW APPOINTMENT", "account Buddi appointment confirmation UI");
assertContains(read("src/components/common/BizziBuddiAccountBuddi.jsx"), "Confirm & save appointment", "account Buddi appointment save confirmation");
assertContains(read("src/components/common/BizziBuddiAccountBuddi.jsx"), "onAddAppointment", "account Buddi appointment persistence integration");
assertContains(read("src/pages/BizzibuddiAccountPage.jsx"), "onAddAppointment={async (appointment)", "account page Buddi appointment integration");
assertContains(read("src/components/common/BizziBuddiAccountBuddi.jsx"), "book|schedule|arrange", "natural booking phrase routing");
assertContains(read("src/components/common/BizziBuddiAccountBuddi.jsx"), 'replace(/^a\\s+/i, "")', "natural appointment article cleanup");
assertContains(read("src/components/common/BizziBuddiAccountBuddi.jsx"), "parseNaturalPaymentRequest", "account Buddi natural-language payment parsing");
assertContains(read("src/components/common/BizziBuddiAccountBuddi.jsx"), '(?:\\$\\s*)?[\\d,.]+(?:k)?', "natural-language payment amount preservation");
assertContains(read("src/components/common/BizziBuddiAccountBuddi.jsx"), "CONFIRM PAYMENT", "account Buddi payment confirmation UI");
assertContains(read("src/components/common/BizziBuddiAccountBuddi.jsx"), "Confirm & record payment", "account Buddi payment save confirmation");
assertContains(read("src/components/common/BizziBuddiAccountBuddi.jsx"), "onRecordPayment", "account Buddi payment persistence integration");
assertContains(read("src/pages/BizzibuddiAccountPage.jsx"), "onRecordPayment={recordAccountPayment}", "account page Buddi payment integration");
assertContains(read("src/components/common/BizziBuddiAccountBuddi.jsx"), "parseNaturalInvoiceRequest", "account Buddi natural-language invoice parsing");
assertContains(read("src/components/common/BizziBuddiAccountBuddi.jsx"), "CONFIRM NEW INVOICE", "account Buddi invoice confirmation UI");
assertContains(read("src/components/common/BizziBuddiAccountBuddi.jsx"), "Confirm & create invoice", "account Buddi invoice save confirmation");
assertContains(read("src/components/common/BizziBuddiAccountBuddi.jsx"), "onCreateInvoice", "account Buddi invoice persistence integration");
assertContains(read("src/pages/BizzibuddiAccountPage.jsx"), "onCreateInvoice={async (invoice)", "account page Buddi invoice integration");
assertContains(read("src/pages/BizzibuddiAccountPage.jsx"), '["logout", "Log out", "logout"]', "logical authenticated logout navigation");
assertContains(read("src/pages/BizzibuddiAccountPage.jsx"), 'targetView === "logout"', "workspace logout action");
assertContains(read("src/pages/BizzibuddiAccountPage.jsx"), 'successMessage={message === "You have been logged out." ? message : ""}', "logout success message separation");
assertContains(read("src/pages/BizzibuddiAccountPage.jsx"), "bizzibuddi-auth-success", "logout success message UI");
assertContains(read("src/pages/BizzibuddiAccountPage.jsx"), "handleLogout();", "logout handler invocation");
assertContains(read("src/pages/BizzibuddiAccountPage.jsx"), 'name="clientSince"', "client since field");
assertContains(read("src/pages/BizzibuddiAccountPage.jsx"), '["shoeSize", "Shoe size"]', "shoe size measurement field");
assertContains(read("src/pages/BizzibuddiAccountPage.jsx"), 'name="description"', "job description field");
assertContains(read("server/bizzibuddi-auth.js"), "client_since", "client since persistence");
assertContains(read("server/bizzibuddi-auth.js"), "shoeSize", "shoe size persistence");
assertContains(read("server/bizzibuddi-auth.js"), "description", "job description persistence");
assertContains(read("server/bizzibuddi-auth.js"), "VALUES (?, ?, ?, ?, 'Not started', ?, '', '[]', ?, ?)", "job production insert contract");
assertContains(read("server/bizzibuddi-auth.js"), "description", "invoice description persistence");
assertContains(read("server/index.js"), "bizzibuddi-invoice-descriptions", "invoice description migration");
assertContains(read("src/components/common/BizziBuddiAccountBuddi.jsx"), "payment\\s+received\\s+from", "natural-language payment received phrasing");
assertContains(read("src/pages/BizzibuddiAccountPage.jsx"), "RECORD PAYMENT", "direct invoice payment entry UI");
assertContains(read("src/pages/BizzibuddiAccountPage.jsx"), "Add payment", "direct invoice payment action");
assertContains(read("src/components/common/BizziBuddiAccountBuddi.jsx"), "autoMatchPaymentInvoice", "account Buddi payment-to-invoice matching");
assertContains(read("src/components/common/BizziBuddiAccountBuddi.jsx"), "invoiceDescription.includes(description)", "account Buddi payment description matching");
assertContains(read("src/components/common/BizziBuddiAccountBuddi.jsx"), "outstanding.length === 1", "account Buddi single-outstanding-invoice matching");
assertContains(read("src/components/common/BizziBuddiAccountBuddi.jsx"), "getFinanceIntelligence", "account Buddi finance intelligence");
assertContains(read("src/components/common/BizziBuddiAccountBuddi.jsx"), "currently outstanding", "account Buddi outstanding balance answer");
assertContains(read("src/components/common/BizziBuddiAccountBuddi.jsx"), "overdue invoice", "account Buddi overdue invoice answer");
assertContains(read("src/components/common/BizziBuddiAccountBuddi.jsx"), "Open finance", "account Buddi finance navigation action");

const accountBackups = read("server/bizzibuddi-account-backups.js");
const production = read("server/production.js");
assertContains(auth, 'from "./bizzibuddi-account-backups.js"', "account backup service import");
assertContains(auth, 'url.pathname === "/api/bizzibuddi/auth/account-backups"', "account backup list/create API route");
assertContains(auth, 'account-backups\\/([^/]+)\\/restore', "account backup restore API route");
assertContains(auth, "renameAccountBackup(BACKUP_DIR", "account backup rename API route");
assertContains(auth, "deleteAccountBackup(BACKUP_DIR", "account backup delete API route");
assertContains(accountBackups, "data.accountId !== safeUserId(userId)", "backup ownership check");
assertContains(accountBackups, "row.user_id !== uid", "cross-account restore protection");
assertContains(accountBackups, "workspace.id !== data.workspaceId", "workspace identity restore protection");
assertContains(page, "/api/bizzibuddi/auth/account-backups", "settings backup UI API contract");
assertContains(production, "handleBizziBuddiAuthRequest(request, response)", "production gateway dispatches authenticated BizziBuddi routes");
assertContains(auth, "validateAccountBackup(db, user.id, BACKUP_DIR, backupId)", "validate restore package before creating safety backup");
assertContains(auth, "photosRestored: restored.photosRestored", "restore response matches Settings UI");
assertContains(accountBackups, '"status_colours_json"', "workspace status colour preferences are backed up");
assertContains(accountBackups, "rollbackSwap(photoSwap)", "photo files roll back when restore fails");
assertContains(accountBackups, "rollbackSwap(logoSwap)", "business logo rolls back when restore fails");
assertContains(accountBackups, "BEGIN IMMEDIATE", "account restore uses a database transaction");

