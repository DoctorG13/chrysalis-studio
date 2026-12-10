import { useEffect, useMemo, useState } from "react";
import { ThriveDialog, useThriveDialog } from "../components/common/ThriveDialog";

import {
  createInvoice,
  deleteInvoice,
  getInvoices,
  updateInvoice,
} from "../services/invoiceApi";

import {
  deletePayment,
  getPayments,
  savePayment,
} from "../services/paymentApi";

import {
  createTimelineEvent,
  getTimeline,
} from "../services/timelineApi";

import {
  createQuote,
  deleteQuote,
  getQuotes,
  updateQuote,
} from "../services/quoteApi";

import InvoicePrintView from "../components/invoices/InvoicePrintView";
import QuotePrintView from "../components/quotes/QuotePrintView";
import "../components/invoices/invoicePrint.css";
import "../components/quotes/quotePrint.css";

const EMPTY_LINE = {
  garmentType: "Wedding Dress",
  description: "",
  quantity: 1,
  rate: 0,
};

const DEFAULT_GST_RATE = 0;
const DEFAULT_DEPOSIT_PERCENT = 25;

const GARMENT_TYPES = [
  ["Wedding Dress", "Wedding Dress"],
  ["Bridesmaid Dress", "Bridesmaid Dress"],
  ["Evening Gown", "Evening Gown"],
  ["Formal Dress", "Formal Dress"],
  ["Alteration", "Alteration"],
  ["Accessories", "Accessories"],
  ["Other", "Other (add your own)"],
];

function today() {
  return new Date().toISOString().slice(0, 10);
}

function nextInvoiceNumber(invoices) {
  const year = new Date().getFullYear();

  const numbers = invoices
    .map((invoice) =>
      String(invoice.number || "").match(
        /^INV-(\d{4})-(\d+)$/
      )
    )
    .filter(Boolean)
    .filter(
      (match) =>
        Number(match[1]) === year
    )
    .map((match) => Number(match[2]));

  const next = numbers.length
    ? Math.max(...numbers) + 1
    : 1;

  return `INV-${year}-${String(
    next
  ).padStart(4, "0")}`;
}

function addDays(dateValue, days) {
  const date = new Date(
    `${dateValue}T00:00:00`
  );

  date.setDate(
    date.getDate() + days
  );

  return date.toISOString().slice(0, 10);
}

function nextQuoteNumber(quotes) {
  const year = new Date().getFullYear();

  const numbers = quotes
    .map((quote) =>
      String(quote.number || "").match(
        /^QUO-(\d{4})-(\d+)$/
      )
    )
    .filter(Boolean)
    .filter(
      (match) =>
        Number(match[1]) === year
    )
    .map((match) => Number(match[2]));

  const next = numbers.length
    ? Math.max(...numbers) + 1
    : 1;

  return `QUO-${year}-${String(
    next
  ).padStart(4, "0")}`;
}

function money(value) {
  return Number(value || 0).toLocaleString(
    "en-AU",
    {
      style: "currency",
      currency: "AUD",
    }
  );
}

function normaliseLineItems(items) {
  return (Array.isArray(items)
    ? items
    : []
  ).map((item) => ({
    ...item,
    garmentType: GARMENT_TYPES.some(
      ([value]) => value === item.garmentType
    )
      ? item.garmentType
      : "Other",
    description: String(
      item.description || ""
    ),
    quantity: Number(
      item.quantity || 0
    ),
    rate: Number(
      item.rate || 0
    ),
  }));
}

function clientName(clients, id) {
  const client = clients.find(
    (item) =>
      String(item.id) === String(id)
  );

  if (!client) {
    return "Unknown client";
  }

  return (
    client.name ||
    `${client.firstName || ""} ${
      client.lastName || ""
    }`.trim() ||
    "Unknown client"
  );
}

function jobClient(jobs, clients, job) {
  if (!job) return null;

  return (
    clients.find(
      (client) =>
        String(client.id) ===
        String(job.clientId)
    ) || null
  );
}

function paymentDate(payment) {
  const value =
    payment?.date ||
    payment?.createdAt ||
    payment?.created_at;

  if (!value) {
    return 0;
  }

  const time = new Date(value).getTime();

  return Number.isNaN(time)
    ? 0
    : time;
}

function formatActivityDate(value) {
  if (!value) return "";
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return String(value);
  return date.toLocaleString("en-AU", {
    day: "numeric",
    month: "short",
    year: "numeric",
    hour: "numeric",
    minute: "2-digit",
  });
}

function formatPaymentDate(payment) {
  const value =
    payment?.date ||
    payment?.createdAt ||
    payment?.created_at;

  if (!value) {
    return "";
  }

  const parsed = new Date(value);

  if (Number.isNaN(parsed.getTime())) {
    return String(value);
  }

  return parsed.toLocaleDateString(
    "en-AU",
    {
      day: "numeric",
      month: "short",
      year: "numeric",
    }
  );
}

function isDepositPayment(payment) {
  return (
    String(
      payment?.paymentType || ""
    ).toLowerCase() === "deposit"
  );
}

export default function FinancePage({
  clients = [],
  jobs = [],
  navigation,
}) {
  useEffect(() => {
    if (!navigation?.token || navigation.page !== "finance") return;

    const label = String(navigation.label || "").toLowerCase();
    const action = String(navigation.action || "").toLowerCase();
    if (["overview", "quotes", "invoices", "payments"].includes(label)) {
      setFinanceTab(label);
    } else if (label === "outstanding") {
      setFinanceTab("payments");
    }
    if (!action || !navigation.jobId) return;
    const linkedJob = jobs.find((item) => String(item.id) === String(navigation.jobId));
    if (!linkedJob) return;
    if (action === "add-payment") {
      setFinanceTab("payments");
      startNewPayment(null, linkedJob);
    } else if (action === "manage-payments") {
      setFinanceTab("payments");
      setPaymentForm(null);
    } else if (action === "invoice") {
      setFinanceTab("invoices");
      startNew(linkedJob);
    } else if (action === "quote") {
      setFinanceTab("quotes");
      startNewQuote(linkedJob);
    }
  }, [navigation?.token, navigation?.page, navigation?.label, navigation?.action, navigation?.jobId, jobs]);


  const [financeTab, setFinanceTab] = useState("overview");
  const { confirm, dialogProps } = useThriveDialog();
  const [invoices, setInvoices] =
    useState([]);

  const [quotes, setQuotes] =
    useState([]);

  const [
    selectedId,
    setSelectedId,
  ] = useState("");

  const [loading, setLoading] =
    useState(true);

  const [quotesLoading, setQuotesLoading] =
    useState(true);

  const [productionTimeEntries, setProductionTimeEntries] = useState([]);
  const [businessProfile, setBusinessProfile] = useState(null);

  const [documentType, setDocumentType] =
    useState("invoice");

  const [saving, setSaving] =
    useState(false);

  const [error, setError] =
    useState("");

  const [form, setForm] =
    useState(null);

  const [
    jobPayments,
    setJobPayments,
  ] = useState({});

  const [
    paymentsLoading,
    setPaymentsLoading,
  ] = useState(true);

  const [paymentForm, setPaymentForm] = useState(null);
  const [paymentSaving, setPaymentSaving] = useState(false);
  const [paymentActivity, setPaymentActivity] = useState([]);
  const [activityExpanded, setActivityExpanded] = useState(false);

  const [financialDefaults, setFinancialDefaults] = useState({
    gstRate: DEFAULT_GST_RATE,
    depositPercent: DEFAULT_DEPOSIT_PERCENT,
  });

  async function loadInvoices() {
    setLoading(true);
    setError("");

    try {
      setInvoices(
        await getInvoices()
      );
    } catch (err) {
      setError(
        err.message ||
          "Unable to load invoices."
      );
    } finally {
      setLoading(false);
    }
  }

  async function loadQuotes() {
    setQuotesLoading(true);

    try {
      setQuotes(await getQuotes());
    } catch (err) {
      setError(
        err.message ||
          "Unable to load quotes."
      );
    } finally {
      setQuotesLoading(false);
    }
  }

  async function loadFinancePayments() {
    if (!jobs.length) {
      setJobPayments({});
      setPaymentsLoading(false);
      return;
    }

    setPaymentsLoading(true);

    try {
      const results =
        await Promise.all(
          jobs
            .filter((job) => job?.id)
            .map(async (job) => {
              try {
                const payments =
                  await getPayments(
                    job.id
                  );

                return [
                  String(job.id),
                  payments,
                ];
              } catch (err) {
                console.error(
                  `Unable to load payments for job ${job.id}.`,
                  err
                );

                return [
                  String(job.id),
                  Array.isArray(
                    job.payments
                  )
                    ? job.payments
                    : [],
                ];
              }
            })
        );

      setJobPayments(
        Object.fromEntries(results)
      );
    } finally {
      setPaymentsLoading(false);
    }
  }

  useEffect(() => {
    let active = true;

    async function loadLabourPricingData() {
      try {
        const [timeResponse, profileResponse] = await Promise.all([
          fetch("/api/bizzibuddi/auth/production/time", {
            credentials: "same-origin",
            cache: "no-store",
          }),
          fetch("/api/bizzibuddi/auth/business-profile", {
            credentials: "same-origin",
            cache: "no-store",
          }),
        ]);

        const [timePayload, profilePayload] = await Promise.all([
          timeResponse.ok ? timeResponse.json() : Promise.resolve(null),
          profileResponse.ok ? profileResponse.json() : Promise.resolve(null),
        ]);

        if (!active) return;

        setProductionTimeEntries(
          Array.isArray(timePayload?.entries) ? timePayload.entries : []
        );
        setBusinessProfile(profilePayload?.profile || null);
      } catch (loadError) {
        console.warn("Unable to load recorded labour pricing data.", loadError);
        if (active) {
          setProductionTimeEntries([]);
          setBusinessProfile(null);
        }
      }
    }

    loadLabourPricingData();

    return () => {
      active = false;
    };
  }, []);

  useEffect(() => {
    loadInvoices();
    loadQuotes();
  }, []);

  useEffect(() => {
    loadFinancePayments();
  }, [jobs]);

  useEffect(() => {
    let active = true;

    async function loadPaymentActivity() {
      if (!jobs.length) {
        setPaymentActivity([]);
        return;
      }

      try {
        const results = await Promise.all(
          jobs
            .filter((job) => job?.id && job?.clientId)
            .map(async (job) => {
              try {
                return await getTimeline({ clientId: job.clientId, jobId: job.id });
              } catch (error) {
                console.warn(`Unable to load payment activity for job ${job.id}.`, error);
                return [];
              }
            })
        );

        if (!active) return;

        const events = results
          .flat()
          .filter((event) => event?.type === "payment")
          .sort((a, b) => new Date(b.date || 0) - new Date(a.date || 0));

        setPaymentActivity(events);
      } catch (error) {
        console.warn("Unable to load Finance payment activity.", error);
        if (active) setPaymentActivity([]);
      }
    }

    loadPaymentActivity();

    return () => {
      active = false;
    };
  }, [jobs]);


  useEffect(() => {
    let active = true;

    async function loadFinancialDefaults() {
      try {
        const response = await fetch("/api/settings", {
          credentials: "same-origin",
          cache: "no-store",
        });

        if (!response.ok) return;

        const payload = await response.json();
        const financial = payload?.settings?.financial || {};

        if (!active) return;

        setFinancialDefaults({
          gstRate: DEFAULT_GST_RATE,
          depositPercent: Math.min(
            Math.max(
              Number(financial.depositPercent ?? DEFAULT_DEPOSIT_PERCENT) || 0,
              0
            ),
            100
          ),
        });
      } catch (error) {
        console.warn("Unable to load financial defaults.", error);
      }
    }

    loadFinancialDefaults();

    return () => {
      active = false;
    };
  }, []);

  const financeJobs =
    useMemo(() => {
      return jobs
        .filter((job) => job?.id)
        .map((job) => {
          const payments =
            jobPayments[
              String(job.id)
            ] ||
            job.payments ||
            [];

          const quote = Number(
            job.price || 0
          );

          const totalPaid =
            payments.reduce(
              (sum, payment) => {
                const amount = Number(payment.amount || 0);
                const isRefund =
                  String(payment.paymentType || "").toLowerCase() === "refund";
                return sum + (isRefund ? -amount : amount);
              },
              0
            );

          const depositPercent =
            Math.min(
              Math.max(
                Number(
                  job.depositPercent ??
                    financialDefaults.depositPercent
                ) || 0,
                0
              ),
              100
            );

          const depositRequired =
            quote *
            (depositPercent / 100);

          const depositPaid =
            payments
              .filter(
                isDepositPayment
              )
              .reduce(
                (sum, payment) =>
                  sum +
                  Number(
                    payment.amount || 0
                  ),
                0
              );

          const outstanding =
            Math.max(
              quote - totalPaid,
              0
            );

          const depositOutstanding =
            Math.max(
              depositRequired -
                depositPaid,
              0
            );

          const client =
            jobClient(
              jobs,
              clients,
              job
            );

          return {
            job,
            client,
            payments,
            quote,
            totalPaid,
            depositRequired,
            depositPaid,
            depositOutstanding,
            outstanding,
          };
        });
    }, [
      jobs,
      clients,
      jobPayments,
      financialDefaults.depositPercent,
    ]);

  const financeSummary =
    useMemo(() => {
      const totalQuoted =
        financeJobs.reduce(
          (sum, item) =>
            sum + item.quote,
          0
        );

      const totalPaid =
        financeJobs.reduce(
          (sum, item) =>
            sum + item.totalPaid,
          0
        );

      const totalOutstanding =
        financeJobs.reduce(
          (sum, item) =>
            sum + item.outstanding,
          0
        );

      const totalDeposits =
        financeJobs.reduce(
          (sum, item) =>
            sum + item.depositPaid,
          0
        );

      const jobsOutstanding =
        financeJobs.filter(
          (item) =>
            item.outstanding > 0
        );

      const jobsAwaitingDeposit =
        financeJobs.filter(
          (item) =>
            item.depositRequired >
              0 &&
            item.depositOutstanding >
              0
        );

      return {
        totalQuoted,
        totalPaid,
        totalOutstanding,
        totalDeposits,
        jobsOutstanding,
        jobsAwaitingDeposit,
      };
    }, [financeJobs]);

  const recentPayments =
    useMemo(() => {
      return financeJobs
        .flatMap((item) =>
          item.payments.map(
            (payment) => ({
              ...payment,
              job:
                item.job,
              client:
                item.client,
            })
          )
        )
        .sort(
          (a, b) =>
            paymentDate(b) -
            paymentDate(a)
        )
        .slice(0, 8);
    }, [financeJobs]);

  function startNewPayment(payment = null, job = null) {
    const linkedJob = job || jobs.find((item) => String(item.id) === String(payment?.jobId));
    setError("");
    setPaymentForm({
      id: payment?.id || "",
      jobId: payment?.jobId || linkedJob?.id || "",
      clientId: payment?.clientId || linkedJob?.clientId || clients[0]?.id || "",
      invoiceId: payment?.invoiceId || "",
      amount: payment?.amount ?? "",
      paymentType: payment?.paymentType || "Deposit",
      paymentMethod: payment?.paymentMethod || "Bank Transfer",
      date: payment?.date || today(),
      notes: payment?.notes || "",
    });
  }

  function updatePaymentField(field, value) {
    setPaymentForm((current) => ({ ...current, [field]: value }));
  }

  async function recordPaymentActivity(payment, edited) {
    if (!payment?.jobId || !payment?.clientId) return;

    const label = isDepositPayment(payment) ? "Deposit" : "Payment";
    const title = edited ? `${label} Edited` : `${label} Recorded`;
    const description =
      `${money(Number(payment.amount || 0))} ${label.toLowerCase()} ${edited ? "edited" : "recorded"}` +
      (payment.paymentMethod ? ` via ${payment.paymentMethod}` : "") +
      (payment.invoiceId
        ? ` allocated to invoice ${invoices.find((item) => String(item.id) === String(payment.invoiceId))?.number || payment.invoiceId}`
        : " (unallocated job-level payment)") +
      ".";

    try {
      const event = await createTimelineEvent({
        clientId: payment.clientId,
        jobId: payment.jobId,
        type: "payment",
        title,
        description,
        date: new Date().toISOString(),
      });

      setPaymentActivity((current) =>
        [event, ...current].sort(
          (a, b) => new Date(b.date || 0) - new Date(a.date || 0)
        )
      );
    } catch (error) {
      console.warn("Unable to persist Finance payment activity.", error);
    }
  }

  async function recordRemovedPaymentActivity(payment) {
    if (!payment?.jobId || !payment?.clientId) return;

    const label = isDepositPayment(payment) ? "Deposit" : "Payment";

    try {
      const event = await createTimelineEvent({
        clientId: payment.clientId,
        jobId: payment.jobId,
        type: "payment",
        title: `${label} Removed`,
        description: `${money(Number(payment.amount || 0))} ${label.toLowerCase()} removed.`,
        date: new Date().toISOString(),
      });

      setPaymentActivity((current) =>
        [event, ...current].sort(
          (a, b) => new Date(b.date || 0) - new Date(a.date || 0)
        )
      );
    } catch (error) {
      console.warn("Unable to persist removed Finance payment activity.", error);
    }
  }

  async function saveRecordedPayment() {
    if (!paymentForm?.jobId) {
      setError("Please select a job for this payment.");
      return;
    }

    const amount = Number(paymentForm.amount);
    if (!Number.isFinite(amount) || amount <= 0) {
      setError("Please enter a payment amount greater than zero.");
      return;
    }

    setPaymentSaving(true);
    setError("");

    try {
      const wasEdited = Boolean(paymentForm.id);

      const savedPayment = await savePayment({
        ...paymentForm,
        amount,
        jobId: paymentForm.jobId,
        clientId: paymentForm.clientId,
      });

      await loadFinancePayments();
      await recordPaymentActivity(savedPayment || paymentForm, wasEdited);
      setPaymentForm(null);
    } catch (err) {
      setError(err.message || "Unable to save payment.");
    } finally {
      setPaymentSaving(false);
    }
  }

  async function removeRecordedPayment() {
    if (!paymentForm?.id) return;

    await deletePaymentRecord(paymentForm);
  }

  async function deletePaymentRecord(payment) {
    if (!payment?.id) return;

    const confirmed = await confirm({
      title: "Delete Payment",
      message: "Delete this payment record? This cannot be undone.",
      confirmLabel: "Delete Payment",
      danger: true,
    });

    if (!confirmed) return;

    setPaymentSaving(true);
    setError("");

    try {
      await deletePayment(payment.id);
      await loadFinancePayments();
      await recordRemovedPaymentActivity(payment);

      if (String(paymentForm?.id || "") === String(payment.id)) {
        setPaymentForm(null);
      }
    } catch (err) {
      setError(err.message || "Unable to delete payment.");
    } finally {
      setPaymentSaving(false);
    }
  }

  function addRecordedLabourToQuote() {
    if (documentType !== "quote" || !form) return;

    const quoteStatus = String(form.status || "Draft").trim().toLowerCase();
    if (quoteStatus !== "draft") {
      setError("Recorded labour can only be added to a Draft quote. Existing sent or accepted quotes will not be changed.");
      return;
    }

    const selectedJob = jobs.find(
      (job) => String(job.id) === String(form.jobId || "")
    );

    if (!selectedJob) {
      setError("Select the job linked to this quote before adding recorded labour.");
      return;
    }

    const existingLines = Array.isArray(form.lineItems) ? form.lineItems : [];
    const alreadyAdded = existingLines.some((item) => {
      if (String(item.recordedLabourJobId || "") === String(selectedJob.id)) {
        return true;
      }

      // Also recognise older labour lines that pre-date the tracking marker.
      return !item.recordedLabourJobId &&
        /^Labour\s*[–-].*recorded hours$/i.test(String(item.description || "").trim());
    });

    if (alreadyAdded) {
      setError("Recorded labour has already been added to this quote. Edit the existing labour line instead of adding it again.");
      return;
    }

    const jobEntries = productionTimeEntries.filter((entry) =>
      String(entry.jobId) === String(selectedJob.id) &&
      Boolean(entry.stoppedAt) &&
      Number(entry.durationSeconds || 0) > 0
    );

    const totalSeconds = jobEntries.reduce(
      (sum, entry) => sum + Number(entry.durationSeconds || 0),
      0
    );
    const hours = totalSeconds / 3600;

    if (hours <= 0) {
      setError("There are no completed time entries recorded for this job yet.");
      return;
    }

    const jobRate = selectedJob.chargeOutHourlyRate;
    const businessRate = businessProfile?.defaultChargeOutHourlyRate;
    const effectiveRate = jobRate != null && jobRate !== ""
      ? Number(jobRate)
      : businessRate != null && businessRate !== ""
        ? Number(businessRate)
        : null;

    if (effectiveRate == null || !Number.isFinite(effectiveRate) || effectiveRate < 0) {
      setError("Set a customer charge-out hourly rate in Business Settings or on this job before adding labour.");
      return;
    }

    const roundedHours = Math.round(hours * 100) / 100;
    const rate = Math.round(effectiveRate * 100) / 100;

    setForm((current) => ({
      ...current,
      lineItems: [
        ...(Array.isArray(current?.lineItems) ? current.lineItems : []),
        {
          garmentType: "Other",
          description: `Labour – ${roundedHours.toFixed(2)} recorded hours`,
          quantity: roundedHours,
          rate,
          recordedLabourJobId: String(selectedJob.id),
        },
      ],
    }));
    setError("");
  }

  function addRecordedLabourToInvoice() {
    if (documentType !== "invoice" || !form) return;

    if (String(form.status || "Draft").trim().toLowerCase() !== "draft") {
      setError("Recorded labour can only be added to a Draft invoice.");
      return;
    }

    const selectedJob = jobs.find(
      (job) => String(job.id) === String(form.jobId || "")
    );
    if (!selectedJob) {
      setError("Select the job linked to this invoice before adding recorded labour.");
      return;
    }

    const existingLines = Array.isArray(form.lineItems) ? form.lineItems : [];
    const alreadyAdded = existingLines.some((item) =>
      String(item.recordedLabourJobId || "") === String(selectedJob.id) ||
      /^Labour\s*[–-].*recorded hours$/i.test(String(item.description || "").trim())
    );
    if (alreadyAdded) {
      setError("Recorded labour has already been added to this invoice. Edit the existing labour line instead.");
      return;
    }

    const jobEntries = productionTimeEntries.filter((entry) =>
      String(entry.jobId) === String(selectedJob.id) &&
      Boolean(entry.stoppedAt) &&
      Number(entry.durationSeconds || 0) > 0
    );
    const totalSeconds = jobEntries.reduce(
      (sum, entry) => sum + Number(entry.durationSeconds || 0),
      0
    );
    const hours = totalSeconds / 3600;
    if (hours <= 0) {
      setError("There are no completed time entries recorded for this job yet.");
      return;
    }

    const jobRate = selectedJob.chargeOutHourlyRate;
    const businessRate = businessProfile?.defaultChargeOutHourlyRate;
    const effectiveRate = jobRate != null && jobRate !== ""
      ? Number(jobRate)
      : businessRate != null && businessRate !== ""
        ? Number(businessRate)
        : null;
    if (effectiveRate == null || !Number.isFinite(effectiveRate) || effectiveRate < 0) {
      setError("Set a customer charge-out hourly rate in Business Settings or on this job before adding labour.");
      return;
    }

    const roundedHours = Math.round(hours * 100) / 100;
    const rate = Math.round(effectiveRate * 100) / 100;
    setForm((current) => ({
      ...current,
      lineItems: [
        ...(Array.isArray(current?.lineItems) ? current.lineItems : []),
        {
          garmentType: "Other",
          description: `Labour – ${roundedHours.toFixed(2)} recorded hours`,
          quantity: roundedHours,
          rate,
          recordedLabourJobId: String(selectedJob.id),
        },
      ],
    }));
    setError("");
  }

  function startNew(job = null) {
    setSelectedId("");
    setError("");

    setForm({
      number:
        nextInvoiceNumber(
          invoices
        ),
      clientId:
        job?.clientId || clients[0]?.id || "",
      jobId: job?.id || "",
      issueDate: today(),
      dueDate: "",
      status: "Draft",
      description: "",
      notes: "",
      gstRate: DEFAULT_GST_RATE,
      lineItems: [
        { ...EMPTY_LINE },
      ],
    });
  }

  function startNewQuote(job = null) {
    setSelectedId("");
    setError("");
    setDocumentType("quote");

    const issueDate = today();

    setForm({
      type: "quote",
      number: nextQuoteNumber(quotes),
      clientId: job?.clientId || clients[0]?.id || "",
      jobId: job?.id || "",
      issueDate,
      validUntil: addDays(issueDate, 30),
      status: "Draft",
      notes: "",
      gstRate: DEFAULT_GST_RATE,
      depositPercent: financialDefaults.depositPercent,
      lineItems: [
        { ...EMPTY_LINE },
      ],
    });
  }

  function editQuote(quote) {
    setSelectedId(quote.id);
    setError("");
    setDocumentType("quote");

    setForm({
      ...quote,
      type: "quote",
      gstRate: Number(
        quote.gstRate ?? DEFAULT_GST_RATE
      ),
      depositPercent: Number(
        quote.depositPercent ??
          financialDefaults.depositPercent
      ),
      lineItems:
        normaliseLineItems(
          quote.lineItems
        ),
    });
  }

  function editInvoice(invoice) {
    setSelectedId(invoice.id);
    setDocumentType("invoice");
    setError("");

    setForm({
      ...invoice,
      description: invoice.description || "",
      gstRate: Number(
        invoice.gstRate ?? DEFAULT_GST_RATE
      ),
      lineItems:
        normaliseLineItems(
          invoice.lineItems
        ),
    });
  }

  function updateField(
    field,
    value
  ) {
    setForm((current) => ({
      ...current,
      [field]: value,
    }));
  }

  function updateLine(
    index,
    field,
    value
  ) {
    setForm((current) => ({
      ...current,
      lineItems:
        current.lineItems.map(
          (
            item,
            itemIndex
          ) =>
            itemIndex === index
              ? {
                  ...item,
                  [field]: value,
                }
              : item
        ),
    }));
  }

  function addLine() {
    setForm((current) => ({
      ...current,
      lineItems: [
        ...current.lineItems,
        { ...EMPTY_LINE },
      ],
    }));
  }

  function removeLine(index) {
    setForm((current) => ({
      ...current,
      lineItems:
        current.lineItems.length ===
        1
          ? [{ ...EMPTY_LINE }]
          : current.lineItems.filter(
              (
                _,
                itemIndex
              ) =>
                itemIndex !== index
            ),
    }));
  }

  const subtotal =
    useMemo(
      () =>
        (
          form?.lineItems || []
        ).reduce(
          (sum, item) =>
            sum +
            (item.lineTotalOverride != null && item.lineTotalOverride !== ""
              ? Number(item.lineTotalOverride || 0)
              : Number(item.quantity || 0) * Number(item.rate || 0)),
          0
        ),
      [form]
    );

  const gst =
    subtotal *
    (Number(
      form?.gstRate || 0
    ) /
      100);

  const total =
    subtotal + gst;

  const selectedJob =
    jobs.find(
      (job) =>
        String(job.id) ===
        String(form?.jobId)
    );

  const paid =
    useMemo(() => {
      if (!selectedJob) {
        return 0;
      }

      const payments =
        jobPayments[
          String(selectedJob.id)
        ] ||
        selectedJob.payments ||
        [];

      if (!form?.id) {
        return 0;
      }

      return payments
        .filter(
          (payment) =>
            String(payment.invoiceId || "") === String(form.id)
        )
        .reduce((sum, payment) => {
          const amount = Number(payment.amount || 0);
          const isRefund =
            String(payment.paymentType || "").toLowerCase() === "refund";
          return sum + (isRefund ? -amount : amount);
        }, 0);
    }, [
      selectedJob,
      jobPayments,
      form?.id,
    ]);

  const balance =
    total - paid;

  const depositRequired =
    total *
    (Number(
      form?.depositPercent ??
        financialDefaults.depositPercent
    ) / 100);

  async function save() {
    if (!form?.clientId) {
      setError(
        "Please select a client."
      );
      return;
    }

    if (!String(form.number || "").trim()) {
      setError(
        `Please enter a ${
          documentType === "quote"
            ? "quote"
            : "invoice"
        } number.`
      );
      return;
    }

    setSaving(true);
    setError("");

    try {
      const payload = {
        ...form,
        amount: total,
        subtotal,
        gst,
        total,
        lineItems:
          form.lineItems.map(
            (item) => ({
              ...item,
              quantity:
                Number(
                  item.quantity || 0
                ),
              rate:
                Number(
                  item.rate || 0
                ),
              lineTotal:
                item.lineTotalOverride != null && item.lineTotalOverride !== ""
                  ? Number(item.lineTotalOverride || 0)
                  : Number(item.quantity || 0) * Number(item.rate || 0),
              ...(item.lineTotalOverride != null && item.lineTotalOverride !== ""
                ? { lineTotalOverride: Number(item.lineTotalOverride) }
                : {}),
            })
          ),
      };

      if (documentType === "quote") {
        payload.depositRequired =
          depositRequired;

        const saved = form.id
          ? await updateQuote(payload)
          : await createQuote(payload);

        await loadQuotes();

        setSelectedId(saved.id);
        editQuote(saved);
      } else {
        payload.amountPaid = paid;
        payload.balance = balance;

        const saved = form.id
          ? await updateInvoice(payload)
          : await createInvoice(payload);

        await loadInvoices();

        setSelectedId(saved.id);
        editInvoice(saved);
      }
    } catch (err) {
      setError(
        err.message ||
          `Unable to save ${documentType}.`
      );
    } finally {
      setSaving(false);
    }
  }

  async function removeDocument() {
    if (!form?.id) return;

    const documentLabel =
      documentType === "quote" ? "Quote" : "Invoice";

    setError("");

    const confirmed = await confirm({
      title:
        documentType === "invoice"
          ? `Delete invoice ${form.number}?`
          : `Delete quote ${form.number}?`,
      message:
        documentType === "invoice"
          ? `Warning: invoices with recorded payments or payment activity cannot be deleted. If this invoice has any payment history, BizziBuddi will refuse deletion and preserve the invoice and its payment records. Only continue if you understand this restriction. This action cannot be undone for invoices without payment history.`
          : `This will permanently delete quote ${form.number}. This action cannot be undone.`,
      confirmLabel:
        documentType === "invoice" ? "Delete invoice" : "Delete quote",
      danger: true,
    });

    if (!confirmed) return;

    setSaving(true);

    try {
      if (documentType === "quote") {
        await deleteQuote(form.id);
        await loadQuotes();
      } else {
        await deleteInvoice(form.id);
        await loadInvoices();
      }

      setForm(null);
      setSelectedId("");
    } catch (err) {
      setError(
        err.message ||
          `Unable to delete ${documentType}.`
      );

      if (documentType === "invoice") {
        window.requestAnimationFrame(() => {
          document
            .getElementById("finance-error-message")
            ?.scrollIntoView({
              behavior: "smooth",
              block: "center",
            });
        });
      }
    } finally {
      setSaving(false);
    }
  }

  return (
    <div
      style={{
        padding: 30,
        maxWidth: 1400,
        margin: "0 auto",
      }}
    >
      <div
        style={{
          display: "flex",
          justifyContent: "space-between",
          alignItems: "flex-start",
          marginBottom: 22,
        }}
      >
        <div>
          <div
            style={{
              fontSize: 13,
              fontWeight: 700,
              letterSpacing: 1,
              textTransform: "uppercase",
              color: "#8B1E3F",
            }}
          >
            Finance
          </div>

          <h1
            style={{
              margin: "6px 0 8px",
              color: "#2F3A3F",
            }}
          >
            {financeTab === "overview"
              ? "Finance Overview"
              : financeTab === "quotes"
                ? "Quotes"
                : financeTab === "invoices"
                  ? "Invoices"
                  : "Payments"}
          </h1>

          <p
            style={{
              margin: 0,
              color: "#777",
            }}
          >
            {financeTab === "overview"
              ? "Track payments, deposits, balances and invoices across the studio."
              : financeTab === "quotes"
                ? "Create, manage and print client quotes."
                : financeTab === "invoices"
                  ? "Create, manage and print client invoices."
                  : "Review outstanding balances and recent payment activity."}
          </p>
        </div>

        <div
          style={{
            display: "flex",
            gap: 8,
          }}
        >
          {financeTab === "quotes" && (
            <button
              onClick={startNewQuote}
              style={secondaryButton}
            >
              + New Quote
            </button>
          )}

          {financeTab === "invoices" && (
            form && documentType === "invoice" ? (
              <button
                type="button"
                onClick={() => {
                  setForm(null);
                  setSelectedId("");
                  setError("");
                }}
                style={secondaryButton}
                disabled={saving}
              >
                Cancel
              </button>
            ) : (
              <button
                type="button"
                onClick={startNew}
                style={primaryButton}
              >
                + New Invoice
              </button>
            )
          )}

          {financeTab === "payments" && (
            <button
              onClick={() => startNewPayment()}
              style={primaryButton}
            >
              + Record Payment
            </button>
          )}
        </div>
      </div>

      {error && (
        <div
          id="finance-error-message"
          role="alert"
          aria-live="assertive"
          style={errorBox}
        >
          {error}
        </div>
      )}

      <div
        style={{
          display: "flex",
          gap: 4,
          padding: 5,
          marginBottom: 24,
          background: "#F3F4F6",
          borderRadius: 12,
          border: "1px solid #E5E7EB",
          overflowX: "auto",
        }}
      >
        {[
          ["overview", "Overview"],
          ["quotes", "Quotes"],
          ["invoices", "Invoices"],
          ["payments", "Payments"],
        ].map(([id, label]) => (
          <button
            key={id}
            type="button"
            onClick={() => setFinanceTab(id)}
            style={{
              border: "none",
              borderRadius: 9,
              padding: "12px 14px",
              background:
                financeTab === id ? "#FFFFFF" : "transparent",
              color:
                financeTab === id ? "#8B1E3F" : "#555",
              fontWeight:
                financeTab === id ? 800 : 700,
              flex: "1 1 0",
              minWidth: 120,
              whiteSpace: "nowrap",
              fontSize: 14,
              cursor: "pointer",
              boxShadow:
                financeTab === id
                  ? "0 2px 8px rgba(0,0,0,.08)"
                  : "none",
            }}
          >
            {label}
          </button>
        ))}
      </div>

      {/* FINANCE SUMMARY */}

      {financeTab === "overview" && (
        <>

      <section
        style={{
          display: "grid",
          gridTemplateColumns:
            "repeat(4, minmax(0, 1fr))",
          gap: 14,
          marginBottom: 22,
        }}
      >
        <FinanceMetric
          label="Total Received"
          value={
            financeSummary.totalPaid
          }
          detail="Payments received"
        />

        <FinanceMetric
          label="Total Outstanding"
          value={
            financeSummary.totalOutstanding
          }
          detail={`${financeSummary.jobsOutstanding.length} job${
            financeSummary.jobsOutstanding
              .length === 1
              ? ""
              : "s"
          } owing`}
          highlight={
            financeSummary.totalOutstanding >
            0
          }
        />

        <FinanceMetric
          label="Deposits Received"
          value={
            financeSummary.totalDeposits
          }
          detail="Recorded deposits"
        />

        <FinanceMetric
          label="Awaiting Deposit"
          value={
            financeSummary.jobsAwaitingDeposit
              .length
          }
          detail="Jobs requiring deposit"
          count
          highlight={
            financeSummary.jobsAwaitingDeposit
              .length > 0
          }
        />
      </section>

        </>
      )}

            {/* FINANCE DETAIL */}

      {financeTab === "payments" && (
        <>

      <section
        style={{
          display: "grid",
          gridTemplateColumns:
            "1.15fr 0.85fr",
          gap: 22,
          marginBottom: 26,
        }}
      >
        <section style={panel}>
          <div style={sectionTitle}>
            Outstanding Jobs
          </div>

          {paymentsLoading ? (
            <div style={muted}>
              Loading payment
              information…
            </div>
          ) : financeSummary
              .jobsOutstanding
              .length === 0 ? (
            <div
              style={{
                padding: 30,
                textAlign:
                  "center",
                color: "#777",
              }}
            >
              <div
                style={{
                  fontSize: 34,
                  marginBottom: 8,
                }}
              >
                ✓
              </div>

              <strong>
                No outstanding
                balances
              </strong>

              <div
                style={{
                  marginTop: 5,
                  fontSize: 13,
                }}
              >
                All jobs are
                currently paid.
              </div>
            </div>
          ) : (
            <div>
              {financeSummary.jobsOutstanding
                .slice(0, 8)
                .map((item) => (
                  <div
                    key={item.job.id}
                    style={
                      financeJobRow
                    }
                  >
                    <div
                      style={{
                        minWidth: 0,
                        flex: 1,
                      }}
                    >
                      <div
                        style={{
                          fontWeight: 800,
                          color:
                            "#2F3A3F",
                        }}
                      >
                        {item.client
                          ? clientName(
                              clients,
                              item.client
                                .id
                            )
                          : "Unknown client"}
                      </div>

                      <div
                        style={{
                          marginTop: 3,
                          color: "#777",
                          fontSize: 12,
                        }}
                      >
                        {item.job.title ||
                          item.job.name ||
                          item.job.reference ||
                          "Job"}
                      </div>
                    </div>

                    <div
                      style={{
                        textAlign:
                          "right",
                      }}
                    >
                      <div
                        style={{
                          fontWeight: 800,
                          color:
                            "#8B1E3F",
                        }}
                      >
                        {money(
                          item.outstanding
                        )}
                      </div>

                      <div
                        style={{
                          marginTop: 3,
                          fontSize: 11,
                          color: "#888",
                        }}
                      >
                        {money(
                          item.totalPaid
                        )}{" "}
                        paid of{" "}
                        {money(
                          item.quote
                        )}
                      </div>
                    </div>
                  </div>
                ))}
            </div>
          )}
        </section>

        <section style={panel}>
          <div style={sectionTitle}>
            Recent Payments
          </div>

          {paymentsLoading ? (
            <div style={muted}>
              Loading payments…
            </div>
          ) : recentPayments.length ===
            0 ? (
            <div style={empty}>
              No payments recorded
              yet.
            </div>
          ) : (
            <div>
              {recentPayments.map(
                (
                  payment,
                  index
                ) => (
                  <div
                    key={
                      payment.id ||
                      `${payment.job?.id}-${index}`
                    }
                    style={
                      recentPaymentRow
                    }
                  >
                    <div
                      style={{
                        minWidth: 0,
                        flex: 1,
                      }}
                    >
                      <div
                        style={{
                          fontWeight: 800,
                          color:
                            "#2F3A3F",
                        }}
                      >
                        {payment.client
                          ? clientName(
                              clients,
                              payment.client
                                .id
                            )
                          : "Unknown client"}
                      </div>

                      <div
                        style={{
                          marginTop: 3,
                          fontSize: 12,
                          color: "#777",
                        }}
                      >
                        {payment.job?.title ||
                          payment.job?.name ||
                          payment.job?.reference ||
                          "Job"}
                        {" • "}
                        {isDepositPayment(
                          payment
                        )
                          ? "Deposit"
                          : "Payment"}
                      </div>

                      {formatPaymentDate(
                        payment
                      ) && (
                        <div
                          style={{
                            marginTop: 2,
                            fontSize: 11,
                            color: "#999",
                          }}
                        >
                          {formatPaymentDate(
                            payment
                          )}
                        </div>
                      )}
                    </div>

                    <div
                      style={{
                        display: "flex",
                        alignItems: "center",
                        gap: 10,
                        flexShrink: 0,
                      }}
                    >
                      <div
                        style={{
                          fontWeight: 800,
                          color:
                            "#2F3A3F",
                          whiteSpace:
                            "nowrap",
                        }}
                      >
                        {money(
                          payment.amount
                        )}
                      </div>

                      <button
                        type="button"
                        onClick={() => startNewPayment(payment, payment.job)}
                        style={activityActionButton}
                        disabled={paymentSaving}
                      >
                        Edit
                      </button>

                      <button
                        type="button"
                        onClick={() => deletePaymentRecord(payment)}
                        style={activityDeleteButton}
                        disabled={paymentSaving}
                      >
                        Delete
                      </button>
                    </div>
                  </div>
                )
              )}
            </div>
          )}
        </section>

        <section style={paymentActivityPanelStyle}>
          <button
            type="button"
            onClick={() => setActivityExpanded((current) => !current)}
            style={paymentActivityHeaderButtonStyle}
            aria-expanded={activityExpanded}
          >
            <span style={paymentActivityHeaderContentStyle}>
              <span style={paymentActivityChevronStyle}>{activityExpanded ? "▾" : "▸"}</span>
              <span>
                <span style={paymentActivityTitleStyle}>Payment Activity</span>
                <span style={paymentActivitySubtitleStyle}>
                  {paymentActivity.length === 0
                    ? "No payment events yet"
                    : paymentActivity.length + " " + (paymentActivity.length === 1 ? "event" : "events") + " recorded"}
                </span>
              </span>
            </span>
            <span style={paymentActivityCountBadgeStyle}>{paymentActivity.length}</span>
          </button>

          {activityExpanded && (
            <div style={paymentActivityListStyle}>
              {paymentActivity.length === 0 ? (
                <div style={paymentActivityEmptyStyle}>
                  Payment events such as recorded, edited and removed payments will appear here.
                </div>
              ) : (
                paymentActivity.map((event, index) => (
                  <div key={event.id || event.date + "-" + index} style={paymentActivityEventStyle}>
                    <div style={paymentActivityDotStyle} />
                    <div style={{ minWidth: 0, flex: 1 }}>
                      <div style={paymentActivityEventTopStyle}>
                        <strong style={paymentActivityEventTitleStyle}>{event.title || "Payment activity"}</strong>
                        <span style={paymentActivityEventDateStyle}>{formatActivityDate(event.date)}</span>
                      </div>
                      {event.description && (
                        <div style={paymentActivityEventDescriptionStyle}>{event.description}</div>
                      )}
                    </div>
                  </div>
                ))
              )}
            </div>
          )}
        </section>
      </section>

        </>
      )}

      {financeTab === "payments" && paymentForm && (
        <section style={{ ...panel, marginBottom: 26 }}>
          <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 18 }}>
            <div>
              <div style={eyebrow}>Payments</div>
              <h2 style={{ margin: "4px 0 0", color: "#2F3A3F" }}>
                {paymentForm.id ? "Edit Payment" : "Record Payment"}
              </h2>
            </div>
            <div style={{ display: "flex", gap: 8 }}>
              {paymentForm.id && <button onClick={removeRecordedPayment} style={dangerButton} disabled={paymentSaving}>Delete</button>}
              <button onClick={() => setPaymentForm(null)} style={secondaryButton} disabled={paymentSaving}>Cancel</button>
              <button onClick={saveRecordedPayment} style={primaryButton} disabled={paymentSaving}>
                {paymentSaving ? "Saving…" : "Save Payment"}
              </button>
            </div>
          </div>
          <div style={grid2}>
            <Field label="Client">
              <select value={paymentForm.clientId || ""} onChange={(e) => updatePaymentField("clientId", e.target.value)} style={input}>
                <option value="">Select client…</option>
                {clients.map((client) => <option key={client.id} value={client.id}>{client.name || `${client.firstName || ""} ${client.lastName || ""}`.trim()}</option>)}
              </select>
            </Field>
            <Field label="Job">
              <select value={paymentForm.jobId || ""} onChange={(e) => { const job = jobs.find((item) => String(item.id) === String(e.target.value)); updatePaymentField("jobId", e.target.value); updatePaymentField("invoiceId", ""); if (job?.clientId) updatePaymentField("clientId", job.clientId); }} style={input}>
                <option value="">Select job…</option>
                {jobs.map((job) => <option key={job.id} value={job.id}>{job.reference ? `${job.reference} — ` : ""}{job.name || job.title || "Job"}</option>)}
              </select>
            </Field>
            <Field label="Allocate to Invoice">
              <select
                value={paymentForm.invoiceId || ""}
                onChange={(e) => updatePaymentField("invoiceId", e.target.value)}
                style={input}
                disabled={!paymentForm.jobId}
              >
                <option value="">Unallocated — Job-level payment</option>
                {invoices
                  .filter((invoice) =>
                    String(invoice.jobId || "") === String(paymentForm.jobId || "") &&
                    String(invoice.status || invoice.paymentStatus || "").toLowerCase() !== "draft"
                  )
                  .map((invoice) => (
                    <option key={invoice.id} value={invoice.id}>
                      {invoice.number || "Invoice"} — {money(Number(invoice.total ?? invoice.amount ?? 0))}
                    </option>
                  ))}
              </select>
            </Field>
            <Field label="Amount (AUD)"><input type="number" min="0.01" step="0.01" value={paymentForm.amount} onChange={(e) => updatePaymentField("amount", e.target.value)} style={input} /></Field>
            <Field label="Payment Type"><select value={paymentForm.paymentType} onChange={(e) => updatePaymentField("paymentType", e.target.value)} style={input}><option>Deposit</option><option>Part Payment</option><option>Final Payment</option><option>Refund</option><option>Other</option></select></Field>
            <Field label="Payment Method"><select value={paymentForm.paymentMethod} onChange={(e) => updatePaymentField("paymentMethod", e.target.value)} style={input}><option>Bank Transfer</option><option>Cash</option><option>Card</option><option>Direct Debit</option><option>Other</option></select></Field>
            <Field label="Payment Date"><input type="date" value={paymentForm.date || ""} onChange={(e) => updatePaymentField("date", e.target.value)} style={input} /></Field>
          </div>
          <div style={{ marginTop: 16 }}><Field label="Notes"><textarea rows={3} value={paymentForm.notes || ""} onChange={(e) => updatePaymentField("notes", e.target.value)} style={{ ...input, resize: "vertical" }} placeholder="Optional payment notes" /></Field></div>
        </section>
      )}

            {/* QUOTE MANAGEMENT */}

      {financeTab === "quotes" && (
        <>

      <section
        style={{
          marginBottom: 30,
        }}
      >
        <div
          style={{
            display: "flex",
            alignItems: "center",
            justifyContent: "space-between",
            marginBottom: 14,
          }}
        >
          <div>
            <div style={eyebrow}>
              Finance
            </div>

            <h2
              style={{
                margin: "4px 0 0",
                color: "#2F3A3F",
              }}
            >
              Quote Management
            </h2>
          </div>

          <button
            onClick={startNewQuote}
            style={secondaryButton}
          >
            + New Quote
          </button>
        </div>

        <div
          style={{
            display: "grid",
            gridTemplateColumns: "340px 1fr",
            gap: 22,
            alignItems: "start",
          }}
        >
          <section style={panel}>
            <div style={sectionTitle}>
              Quotes ({quotes.length})
            </div>

            {quotesLoading ? (
              <div style={muted}>
                Loading quotes…
              </div>
            ) : quotes.length === 0 ? (
              <div style={empty}>
                No quotes yet.
                <br />
                <span>
                  Create the first quote above.
                </span>
              </div>
            ) : (
              quotes.map((quote) => (
                <button
                  key={quote.id}
                  onClick={() =>
                    editQuote(quote)
                  }
                  style={{
                    ...invoiceRow,
                    background:
                      selectedId === quote.id &&
                      documentType === "quote"
                        ? "#FFF7E0"
                        : "white",
                  }}
                >
                  <div
                    style={{
                      display: "flex",
                      justifyContent:
                        "space-between",
                      gap: 10,
                    }}
                  >
                    <strong>
                      {quote.number ||
                        "Draft Quote"}
                    </strong>

                    <span
                      style={statusBadge(
                        quote.status
                      )}
                    >
                      {quote.status ||
                        "Draft"}
                    </span>
                  </div>

                  <div
                    style={{
                      marginTop: 6,
                      color: "#555",
                    }}
                  >
                    {clientName(
                      clients,
                      quote.clientId
                    )}
                  </div>

                  <div
                    style={{
                      marginTop: 4,
                      fontWeight: 700,
                    }}
                  >
                    {money(
                      quote.total ??
                        quote.amount ??
                        0
                    )}
                  </div>

                  {quote.validUntil && (
                    <div
                      style={{
                        marginTop: 4,
                        fontSize: 11,
                        color: "#888",
                      }}
                    >
                      Valid until{" "}
                      {quote.validUntil}
                    </div>
                  )}
                </button>
              ))
            )}
          </section>

          <section style={panel}>
            {!form ||
            documentType !== "quote" ? (
              <div
                style={{
                  padding: 50,
                  textAlign: "center",
                }}
              >
                <div
                  style={{
                    fontSize: 48,
                  }}
                >
                  Quote
                </div>

                <h2
                  style={{
                    color: "#2F3A3F",
                  }}
                >
                  Quote Management
                </h2>

                <p
                  style={{
                    color: "#777",
                  }}
                >
                  Select a quote or create
                  a new one.
                </p>
              </div>
            ) : (
              <>
                <div
                  style={{
                    display: "flex",
                    justifyContent:
                      "space-between",
                    alignItems: "center",
                    marginBottom: 22,
                  }}
                >
                  <div>
                    <div style={eyebrow}>
                      Quote
                    </div>

                    <h2
                      style={{
                        margin: "4px 0",
                        color: "#2F3A3F",
                      }}
                    >
                      {form.number}
                    </h2>
                  </div>

                  <div
                    style={{
                      display: "flex",
                      gap: 8,
                    }}
                  >
                    <button
                      onClick={() =>
                        window.print()
                      }
                      style={secondaryButton}
                      disabled={saving}
                    >
                      Print / PDF
                    </button>

                    {form.id && (
                      <button
                        onClick={
                          removeDocument
                        }
                        style={dangerButton}
                        disabled={saving}
                      >
                        Delete
                      </button>
                    )}

                    <button
                      onClick={save}
                      style={primaryButton}
                      disabled={saving}
                    >
                      {saving
                        ? "Saving…"
                        : "Save Quote"}
                    </button>
                  </div>
                </div>

                <div style={grid2}>
                  <Field label="Quote Number">
                    <input
                      value={
                        form.number || ""
                      }
                      onChange={(e) =>
                        updateField(
                          "number",
                          e.target.value
                        )
                      }
                      style={input}
                    />
                  </Field>

                  <Field label="Status">
                    <select
                      value={
                        form.status ||
                        "Draft"
                      }
                      onChange={(e) =>
                        updateField(
                          "status",
                          e.target.value
                        )
                      }
                      style={input}
                    >
                      <option>
                        Draft
                      </option>
                      <option>
                        Sent
                      </option>
                      <option>
                        Accepted
                      </option>
                      <option>
                        Declined
                      </option>
                      <option>
                        Expired
                      </option>
                    </select>
                  </Field>

                  <Field label="Client">
                    <select
                      value={
                        form.clientId ||
                        ""
                      }
                      onChange={(e) =>
                        updateField(
                          "clientId",
                          e.target.value
                        )
                      }
                      style={input}
                    >
                      <option value="">
                        Select client…
                      </option>

                      {clients.map(
                        (client) => (
                          <option
                            key={
                              client.id
                            }
                            value={
                              client.id
                            }
                          >
                            {client.name ||
                              `${client.firstName || ""} ${
                                client.lastName || ""
                              }`.trim()}
                          </option>
                        )
                      )}
                    </select>
                  </Field>

                  <Field label="Job">
                    <select
                      value={
                        form.jobId ||
                        ""
                      }
                      onChange={(e) =>
                        updateField(
                          "jobId",
                          e.target.value
                        )
                      }
                      style={input}
                    >
                      <option value="">
                        No job linked
                      </option>

                      {jobs
                        .filter(
                          (job) =>
                            !form.clientId ||
                            String(
                              job.clientId
                            ) ===
                              String(
                                form.clientId
                              )
                        )
                        .map((job) => (
                          <option
                            key={job.id}
                            value={job.id}
                          >
                            {job.reference
                              ? `${job.reference} — `
                              : ""}
                            {job.name ||
                              job.title ||
                              "Job"}
                          </option>
                        ))}
                    </select>
                  </Field>

                  <Field label="Issue Date">
                    <input
                      type="date"
                      value={
                        form.issueDate ||
                        ""
                      }
                      onChange={(e) =>
                        updateField(
                          "issueDate",
                          e.target.value
                        )
                      }
                      style={input}
                    />
                  </Field>

                  <Field label="Valid Until">
                    <input
                      type="date"
                      value={
                        form.validUntil ||
                        ""
                      }
                      onChange={(e) =>
                        updateField(
                          "validUntil",
                          e.target.value
                        )
                      }
                      style={input}
                    />
                  </Field>
                </div>

                <div
                  style={{
                    marginTop: 28,
                  }}
                >
                  <div
                    style={sectionTitle}
                  >
                    Line Items
                  </div>

                  {documentType === "quote" && (
                    <div style={{ margin: "0 0 14px", padding: 14, border: "1px solid rgba(0,180,219,.28)", borderRadius: 10, background: "rgba(0,180,219,.06)" }}>
                      <div style={{ fontWeight: 700, marginBottom: 5 }}>Recorded labour</div>
                      <div style={{ fontSize: 12, opacity: 0.78, marginBottom: 10 }}>
                        Add completed time for the selected job as one editable quote line, priced using its customer charge-out rate.
                      </div>
                      <button
                        type="button"
                        onClick={addRecordedLabourToQuote}
                        style={secondaryButton}
                        disabled={
                          !form.jobId ||
                          String(form.status || "Draft").trim().toLowerCase() !== "draft" ||
                          (form.lineItems || []).some((item) =>
                            String(item.recordedLabourJobId || "") === String(form.jobId) ||
                            (!item.recordedLabourJobId &&
                              /^Labour\s*[–-].*recorded hours$/i.test(String(item.description || "").trim()))
                          )
                        }
                      >
                        + Add labour from recorded time
                      </button>
                    </div>
                  )}

                  <div
                    style={{
                      display: "grid",
                      gridTemplateColumns:
                        "170px 1fr 100px 130px 120px 40px",
                      gap: 8,
                      padding:
                        "0 0 8px",
                      color: "#888",
                      fontSize: 12,
                      fontWeight: 700,
                    }}
                  >
                    <span>
                      Garment Type
                    </span>
                    <span>
                      Description
                    </span>
                    <span>Qty</span>
                    <span>Rate</span>
                    <span>Total</span>
                    <span />
                  </div>

                  {form.lineItems.map(
                    (item, index) => (
                      <div
                        key={index}
                        style={{
                          display: "grid",
                          gridTemplateColumns:
                            "170px 1fr 100px 130px 120px 40px",
                          gap: 8,
                          marginBottom: 8,
                        }}
                      >
                        <select
                          value={
                            item.garmentType || "Wedding Dress"
                          }
                          onChange={(e) =>
                            updateLine(
                              index,
                              "garmentType",
                              e.target.value
                            )
                          }
                          style={input}
                          aria-label="Garment type"
                        >
                          {GARMENT_TYPES.map(
                            ([value, label]) => (
                              <option
                                key={value}
                                value={value}
                              >
                                {label}
                              </option>
                            )
                          )}
                        </select>

                        <input
                          value={
                            item.description
                          }
                          placeholder={
                            item.garmentType === "Other"
                              ? "Enter garment or service"
                              : "Description or details"
                          }
                          onChange={(e) =>
                            updateLine(
                              index,
                              "description",
                              e.target
                                .value
                            )
                          }
                          style={input}
                        />

                        <input
                          type="number"
                          min="0"
                          step="1"
                          value={
                            item.quantity
                          }
                          onChange={(e) =>
                            updateLine(
                              index,
                              "quantity",
                              e.target
                                .value
                            )
                          }
                          style={input}
                        />

                        <input
                          type="number"
                          min="0"
                          step="0.01"
                          value={item.rate}
                          onChange={(e) =>
                            updateLine(
                              index,
                              "rate",
                              e.target
                                .value
                            )
                          }
                          style={input}
                        />

                        <div
                          style={
                            totalCell
                          }
                        >
                          {money(
                            Number(
                              item.quantity ||
                                0
                            ) *
                              Number(
                                item.rate ||
                                  0
                              )
                          )}
                        </div>

                        <button
                          onClick={() =>
                            removeLine(
                              index
                            )
                          }
                          style={
                            iconButton
                          }
                          title="Remove line"
                        >
                          ×
                        </button>
                      </div>
                    )
                  )}

                  <button
                    onClick={addLine}
                    style={
                      secondaryButton
                    }
                  >
                    + Add Line Item
                  </button>
                </div>

                <div
                  style={{
                    marginTop: 28,
                    display: "grid",
                    gridTemplateColumns:
                      "1fr 340px",
                    gap: 30,
                  }}
                >
                  <Field label="Notes">
                    <textarea
                      value={
                        form.notes || ""
                      }
                      onChange={(e) =>
                        updateField(
                          "notes",
                          e.target.value
                        )
                      }
                      rows={6}
                      style={{
                        ...input,
                        resize:
                          "vertical",
                      }}
                      placeholder="Scope, inclusions, exclusions or client notes"
                    />
                  </Field>

                  <div style={summary}>
                    <SummaryRow
                      label="Subtotal"
                      value={money(
                        subtotal
                      )}
                    />

                    <div
                      style={{
                        display: "flex",
                        justifyContent:
                          "space-between",
                        alignItems:
                          "center",
                        padding:
                          "10px 0",
                      }}
                    >
                      <span>
                        GST
                      </span>

                      <div
                        style={{
                          display:
                            "flex",
                          alignItems:
                            "center",
                          gap: 5,
                        }}
                      >
                        <select
                          value={
                            Number(form.gstRate ?? DEFAULT_GST_RATE)
                          }
                          onChange={(e) =>
                            updateField(
                              "gstRate",
                              Number(e.target.value)
                            )
                          }
                          style={{
                            ...input,
                            width: 175,
                          }}
                        >
                          <option value="0">0% — No GST</option>
                          <option value="10">10% — GST</option>
                        </select>
                      </div>
                    </div>

                    <SummaryRow
                      label="GST Amount"
                      value={money(gst)}
                    />

                    <div
                      style={{
                        borderTop:
                          "1px solid #ddd",
                        marginTop: 6,
                        paddingTop: 12,
                      }}
                    >
                      <SummaryRow
                        label="Total"
                        value={money(
                          total
                        )}
                        strong
                      />
                    </div>

                    <div
                      style={{
                        display: "flex",
                        justifyContent:
                          "space-between",
                        alignItems:
                          "center",
                        padding:
                          "10px 0",
                      }}
                    >
                      <span>
                        Deposit
                      </span>

                      <div
                        style={{
                          display:
                            "flex",
                          alignItems:
                            "center",
                          gap: 5,
                        }}
                      >
                        <input
                          type="number"
                          min="0"
                          max="100"
                          step="1"
                          value={
                            form.depositPercent ??
                            financialDefaults.depositPercent
                          }
                          onChange={(e) =>
                            updateField(
                              "depositPercent",
                              e.target
                                .value
                            )
                          }
                          style={{
                            ...input,
                            width: 105,
                            textAlign:
                              "right",
                          }}
                        />
                        <span>%</span>
                      </div>
                    </div>

                    <SummaryRow
                      label="Deposit Required"
                      value={money(
                        depositRequired
                      )}
                      strong
                    />
                  </div>
                </div>

                <QuotePrintView
                  quote={{
                    ...form,
                    subtotal,
                    gst,
                    total,
                    depositRequired,
                  }}
                  client={clients.find(
                    (client) =>
                      String(
                        client.id
                      ) ===
                      String(
                        form.clientId
                      )
                  )}
                  job={
                    jobs.find(
                      (job) =>
                        String(job.id) ===
                        String(form.jobId)
                    )
                  }
                />
              </>
            )}
          </section>
        </div>
      </section>

        </>
      )}

            {/* INVOICE MANAGEMENT */}

      {financeTab === "invoices" && (
        <>

      <section
        style={{
          display: "flex",
          alignItems:
            "center",
          justifyContent:
            "space-between",
          marginBottom: 14,
        }}
      >
        <div>
          <div
            style={eyebrow}
          >
            Finance
          </div>

          <h2
            style={{
              margin:
                "4px 0 0",
              color: "#2F3A3F",
            }}
          >
            Invoice Management
          </h2>
        </div>
      </section>

      <div
        style={{
          display: "grid",
          gridTemplateColumns:
            form && documentType === "invoice"
              ? "minmax(0, 1fr)"
              : "340px minmax(0, 1fr)",
          gridTemplateAreas:
            form && documentType === "invoice"
              ? '"editor" "list"'
              : '"list editor"',
          gap: 22,
          alignItems:
            "start",
        }}
      >
        <section
          style={{
            ...panel,
            gridArea: "list",
          }}
        >
          <div style={sectionTitle}>
            Invoices ({invoices.length})
          </div>

          {loading ? (
            <div style={muted}>
              Loading invoices…
            </div>
          ) : invoices.length ===
            0 ? (
            <div style={empty}>
              No invoices yet.
              <br />
              <span>
                Create the first
                invoice above.
              </span>
            </div>
          ) : (
            invoices.map(
              (invoice) => (
                <button
                  key={invoice.id}
                  onClick={() =>
                    editInvoice(
                      invoice
                    )
                  }
                  style={{
                    ...invoiceRow,
                    background:
                      selectedId ===
                      invoice.id
                        ? "#FFF7E0"
                        : "white",
                  }}
                >
                  <div
                    style={{
                      display:
                        "flex",
                      justifyContent:
                        "space-between",
                      gap: 10,
                    }}
                  >
                    <strong>
                      {invoice.number ||
                        "Draft Invoice"}
                    </strong>

                    <span
                      style={statusBadge(
                        invoice.status
                      )}
                    >
                      {invoice.status}
                    </span>
                  </div>

                  <div
                    style={{
                      marginTop: 6,
                      color: "#555",
                    }}
                  >
                    {clientName(
                      clients,
                      invoice.clientId
                    )}
                  </div>

                  <div
                    style={{
                      marginTop: 4,
                      fontWeight: 700,
                    }}
                  >
                    {money(
                      invoice.amount
                    )}
                  </div>
                </button>
              )
            )
          )}
        </section>

        <section
          style={{
            ...panel,
            gridArea: "editor",
          }}
        >
          {!form ? (
            <div
              style={{
                padding: 50,
                textAlign:
                  "center",
              }}
            >
              <div
                style={{
                  fontSize: 48,
                }}
              >
                Invoice
              </div>

              <h2
                style={{
                  color:
                    "#2F3A3F",
                }}
              >
                Invoice Management
              </h2>

              <p
                style={{
                  color: "#777",
                }}
              >
                Select an invoice
                or create a new
                one.
              </p>
            </div>
          ) : (
            <>
              <div
                style={{
                  display:
                    "flex",
                  justifyContent:
                    "space-between",
                  alignItems:
                    "center",
                  marginBottom: 22,
                }}
              >
                <div>
                  <div
                    style={eyebrow}
                  >
                    Invoice
                  </div>

                  <h2
                    style={{
                      margin:
                        "4px 0",
                      color:
                        "#2F3A3F",
                    }}
                  >
                    {form.number}
                  </h2>
                </div>

                <div
                  style={{
                    display:
                      "flex",
                    gap: 8,
                  }}
                >
                  <button
                    onClick={() =>
                      window.print()
                    }
                    style={
                      secondaryButton
                    }
                    disabled={
                      saving
                    }
                  >
                    Print / PDF
                  </button>

                  {form.id && (
                    <button
                      onClick={
                        removeDocument
                      }
                      style={
                        dangerButton
                      }
                      disabled={
                        saving
                      }
                    >
                      Delete
                    </button>
                  )}

                  <button
                    onClick={save}
                    style={
                      primaryButton
                    }
                    disabled={
                      saving
                    }
                  >
                    {saving
                      ? "Saving…"
                      : "Save Invoice"}
                  </button>
                </div>
              </div>

              <div
                style={grid2}
              >
                <Field label="Invoice Number">
                  <input
                    value={
                      form.number
                    }
                    onChange={(e) =>
                      updateField(
                        "number",
                        e.target.value
                      )
                    }
                    style={input}
                  />
                </Field>

                <Field label="Status">
                  <select
                    value={
                      form.status
                    }
                    onChange={(e) =>
                      updateField(
                        "status",
                        e.target.value
                      )
                    }
                    style={input}
                  >
                    <option>
                      Draft
                    </option>
                    <option>
                      Issued
                    </option>
                    <option>
                      Paid
                    </option>
                    <option>
                      Overdue
                    </option>
                  </select>
                </Field>

                <Field label="Client">
                  <select
                    value={
                      form.clientId
                    }
                    onChange={(e) =>
                      updateField(
                        "clientId",
                        e.target.value
                      )
                    }
                    style={input}
                  >
                    <option value="">
                      Select client…
                    </option>

                    {clients.map(
                      (client) => (
                        <option
                          key={
                            client.id
                          }
                          value={
                            client.id
                          }
                        >
                          {client.name ||
                            `${client.firstName || ""} ${
                              client.lastName || ""
                            }`.trim()}
                        </option>
                      )
                    )}
                  </select>
                </Field>

                <Field label="Job">
                  <select
                    value={
                      form.jobId ||
                      ""
                    }
                    onChange={(e) =>
                      updateField(
                        "jobId",
                        e.target.value
                      )
                    }
                    style={input}
                  >
                    <option value="">
                      No job linked
                    </option>

                    {jobs
                      .filter(
                        (job) =>
                          !form.clientId ||
                          String(
                            job.clientId
                          ) ===
                            String(
                              form.clientId
                            )
                      )
                      .map(
                        (job) => (
                          <option
                            key={
                              job.id
                            }
                            value={
                              job.id
                            }
                          >
                            {job.reference
                              ? `${job.reference} — `
                              : ""}
                            {job.name ||
                              job.title ||
                              "Job"}
                          </option>
                        )
                      )}
                  </select>
                </Field>

                <Field label="Description">
                  <input
                    value={form.description || ""}
                    onChange={(e) =>
                      updateField("description", e.target.value)
                    }
                    style={input}
                    placeholder="Brief description of this invoice"
                  />
                </Field>

                <Field label="Issue Date">
                  <input
                    type="date"
                    value={
                      form.issueDate ||
                      ""
                    }
                    onChange={(e) =>
                      updateField(
                        "issueDate",
                        e.target.value
                      )
                    }
                    style={input}
                  />
                </Field>

                <Field label="Due Date">
                  <input
                    type="date"
                    value={
                      form.dueDate ||
                      ""
                    }
                    onChange={(e) =>
                      updateField(
                        "dueDate",
                        e.target.value
                      )
                    }
                    style={input}
                  />
                </Field>
              </div>

              <div
                style={{
                  marginTop: 28,
                }}
              >
                <div
                  style={
                    sectionTitle
                  }
                >
                  Line Items
                </div>

                {documentType === "invoice" && (
                  <div style={{ margin: "0 0 14px", padding: 14, border: "1px solid rgba(0,180,219,.28)", borderRadius: 10, background: "rgba(0,180,219,.06)" }}>
                    <div style={{ fontWeight: 700, marginBottom: 5 }}>Recorded labour</div>
                    <div style={{ fontSize: 12, opacity: 0.78, marginBottom: 10 }}>
                      Add completed time from the linked job. You can override the customer-facing labour total without changing the recorded hours or hourly rate.
                    </div>
                    <button
                      type="button"
                      onClick={addRecordedLabourToInvoice}
                      style={secondaryButton}
                      disabled={
                        !form.jobId ||
                        String(form.status || "Draft").trim().toLowerCase() !== "draft" ||
                        (form.lineItems || []).some((item) =>
                          String(item.recordedLabourJobId || "") === String(form.jobId) ||
                          /^Labour\s*[–-].*recorded hours$/i.test(String(item.description || "").trim())
                        )
                      }
                    >
                      + Add labour from recorded time
                    </button>
                  </div>
                )}

                <div
                  style={{
                    display:
                      "grid",
                    gridTemplateColumns:
                      "170px 1fr 100px 130px 120px 40px",
                    gap: 8,
                    padding:
                      "0 0 8px",
                    color: "#888",
                    fontSize: 12,
                    fontWeight: 700,
                  }}
                >
                  <span>
                    Garment Type
                  </span>
                  <span>
                    Description
                  </span>
                  <span>
                    Qty
                  </span>
                  <span>
                    Rate
                  </span>
                  <span>
                    Total
                  </span>
                  <span />
                </div>

                {form.lineItems.map(
                  (
                    item,
                    index
                  ) => (
                    <div
                      key={index}
                      style={{
                        display:
                          "grid",
                        gridTemplateColumns:
                          "170px 1fr 100px 130px 120px 40px",
                        gap: 8,
                        marginBottom:
                          8,
                      }}
                    >
                      <select
                        value={
                          item.garmentType || "Wedding Dress"
                        }
                        onChange={(e) =>
                          updateLine(
                            index,
                            "garmentType",
                            e.target.value
                          )
                        }
                        style={input}
                        aria-label="Garment type"
                      >
                        {GARMENT_TYPES.map(
                          ([value, label]) => (
                            <option
                              key={value}
                              value={value}
                            >
                              {label}
                            </option>
                          )
                        )}
                      </select>

                      <input
                        value={
                          item.description
                        }
                        placeholder={
                          item.garmentType === "Other"
                            ? "Enter garment or service"
                            : "Description or details"
                        }
                        onChange={(e) =>
                          updateLine(
                            index,
                            "description",
                            e.target
                              .value
                          )
                        }
                        style={input}
                      />

                      <input
                        type="number"
                        min="0"
                        step="1"
                        value={
                          item.quantity
                        }
                        onChange={(e) =>
                          updateLine(
                            index,
                            "quantity",
                            e.target
                              .value
                          )
                        }
                        style={input}
                      />

                      <input
                        type="number"
                        min="0"
                        step="0.01"
                        value={
                          item.rate
                        }
                        onChange={(e) =>
                          updateLine(
                            index,
                            "rate",
                            e.target
                              .value
                          )
                        }
                        style={input}
                      />

                      {/^Labour\s*[–-].*recorded hours$/i.test(String(item.description || "").trim()) ? (
                        <div style={{ display: "grid", gap: 3 }}>
                          <input
                            type="number"
                            min="0"
                            step="0.01"
                            aria-label="Invoice labour total override"
                            title="Customer-facing labour total. Change this to override the calculated amount."
                            value={item.lineTotalOverride ?? Number(item.quantity || 0) * Number(item.rate || 0)}
                            onChange={(e) => updateLine(index, "lineTotalOverride", e.target.value)}
                            style={input}
                          />
                          <span style={{ fontSize: 10, color: "#888" }}>Override total</span>
                        </div>
                      ) : (
                        <div style={totalCell}>
                          {money(Number(item.quantity || 0) * Number(item.rate || 0))}
                        </div>
                      )}

                      <button
                        onClick={() =>
                          removeLine(
                            index
                          )
                        }
                        style={
                          iconButton
                        }
                        title="Remove line"
                      >
                        ×
                      </button>
                    </div>
                  )
                )}

                <button
                  onClick={addLine}
                  style={
                    secondaryButton
                  }
                >
                  + Add Line Item
                </button>
              </div>

              <div
                style={{
                  marginTop: 28,
                  display:
                    "grid",
                  gridTemplateColumns:
                    "1fr 340px",
                  gap: 30,
                }}
              >
                <Field label="Notes">
                  <textarea
                    value={
                      form.notes ||
                      ""
                    }
                    onChange={(e) =>
                      updateField(
                        "notes",
                        e.target.value
                      )
                    }
                    rows={5}
                    style={{
                      ...input,
                      resize:
                        "vertical",
                    }}
                    placeholder="Payment instructions or notes"
                  />
                </Field>

                <div
                  style={
                    summary
                  }
                >
                  <SummaryRow
                    label="Subtotal"
                    value={money(
                      subtotal
                    )}
                  />

                  <div
                    style={{
                      display:
                        "flex",
                      justifyContent:
                        "space-between",
                      alignItems:
                        "center",
                      padding:
                        "10px 0",
                    }}
                  >
                    <span>
                      GST
                    </span>

                    <select
                      value={
                        Number(form.gstRate ?? DEFAULT_GST_RATE)
                      }
                      onChange={(e) =>
                        updateField(
                          "gstRate",
                          Number(e.target.value)
                        )
                      }
                      style={{
                        ...input,
                        width: 175,
                      }}
                    >
                      <option value="0">0% — No GST</option>
                      <option value="10">10% — GST</option>
                    </select>
                  </div>

                  <SummaryRow
                    label="GST Amount"
                    value={money(
                      gst
                    )}
                  />

                  <div
                    style={{
                      borderTop:
                        "1px solid #ddd",
                      marginTop: 6,
                      paddingTop: 12,
                    }}
                  >
                    <SummaryRow
                      label="Total"
                      value={money(
                        total
                      )}
                      strong
                    />
                  </div>

                  <SummaryRow
                    label="Paid"
                    value={money(
                      paid
                    )}
                  />

                  <SummaryRow
                    label="Balance Owing"
                    value={money(
                      balance
                    )}
                    strong
                  />
                </div>
              </div>

              <InvoicePrintView
                invoice={{
                  ...form,
                  subtotal,
                  gst,
                  total,
                  amountPaid:
                    paid,
                  balance,
                }}
                client={clients.find(
                  (client) =>
                    String(
                      client.id
                    ) ===
                    String(
                      form.clientId
                    )
                )}
                job={
                  selectedJob
                }
              />
            </>
          )}
        </section>
      </div>
        </>
      )}

      <ThriveDialog {...dialogProps} />
          </div>
  );
}

function FinanceMetric({
  label,
  value,
  detail,
  count = false,
  highlight = false,
}) {
  return (
    <div
      style={{
        background:
          highlight
            ? "#FFF7E6"
            : "#FFFFFF",
        border:
          highlight
            ? "1px solid #F3D38A"
            : "1px solid #E5E7EB",
        borderRadius: 14,
        padding:
          "18px 18px 16px",
        boxShadow:
          "0 2px 8px rgba(0,0,0,0.03)",
      }}
    >
      <div
        style={{
          fontSize: 11,
          fontWeight: 800,
          letterSpacing: 0.6,
          textTransform:
            "uppercase",
          color: "#888",
          marginBottom: 8,
        }}
      >
        {label}
      </div>

      <div
        style={{
          fontSize: 24,
          fontWeight: 800,
          color:
            highlight
              ? "#8A5A00"
              : "#2F3A3F",
        }}
      >
        {count
          ? value
          : money(value)}
      </div>

      <div
        style={{
          marginTop: 5,
          fontSize: 12,
          color: "#888",
        }}
      >
        {detail}
      </div>
    </div>
  );
}

function Field({
  label,
  children,
}) {
  return (
    <label
      style={{
        display: "flex",
        flexDirection:
          "column",
        gap: 7,
        fontSize: 12,
        fontWeight: 700,
        color: "#666",
      }}
    >
      {label}
      {children}
    </label>
  );
}

function SummaryRow({
  label,
  value,
  strong = false,
}) {
  return (
    <div
      style={{
        display: "flex",
        justifyContent:
          "space-between",
        padding: "7px 0",
        color: strong
          ? "#2F3A3F"
          : "#666",
        fontWeight:
          strong ? 800 : 500,
      }}
    >
      <span>
        {label}
      </span>

      <span>
        {value}
      </span>
    </div>
  );
}

const panel = {
  background: "#fff",
  border:
    "1px solid #E5E7EB",
  borderRadius: 18,
  padding: 22,
  boxShadow:
    "0 2px 10px rgba(0,0,0,0.03)",
};

const sectionTitle = {
  fontSize: 13,
  fontWeight: 800,
  letterSpacing: 0.8,
  textTransform:
    "uppercase",
  color: "#8B1E3F",
  marginBottom: 14,
};

const eyebrow = {
  fontSize: 12,
  fontWeight: 800,
  textTransform:
    "uppercase",
  letterSpacing: 1,
  color: "#8B1E3F",
};

const grid2 = {
  display: "grid",
  gridTemplateColumns:
    "1fr 1fr",
  gap: 16,
};

const input = {
  width: "100%",
  boxSizing: "border-box",
  border:
    "1px solid #D9DEE2",
  borderRadius: 8,
  padding:
    "10px 11px",
  fontSize: 14,
  background: "#fff",
  color: "#2F3A3F",
};

const totalCell = {
  display: "flex",
  alignItems: "center",
  justifyContent:
    "flex-end",
  fontWeight: 700,
  color: "#2F3A3F",
};

const summary = {
  background: "#F8F9FA",
  border:
    "1px solid #E8EAED",
  borderRadius: 12,
  padding: 16,
};

const muted = {
  color: "#888",
  fontSize: 13,
};

const empty = {
  padding: "35px 10px",
  textAlign: "center",
  color: "#777",
  lineHeight: 1.7,
};

const invoiceRow = {
  width: "100%",
  border:
    "1px solid #E8EAED",
  borderRadius: 10,
  padding: 13,
  marginBottom: 9,
  textAlign: "left",
  cursor: "pointer",
  color: "#2F3A3F",
};

const financeJobRow = {
  display: "flex",
  alignItems: "center",
  gap: 14,
  padding:
    "13px 0",
  borderBottom:
    "1px solid #ECEEEF",
};

const paymentActivityPanelStyle = {
  marginTop: 18,
  border: "1px solid #E5E7EB",
  borderRadius: 12,
  background: "#FAFAFA",
  overflow: "hidden",
};

const paymentActivityHeaderButtonStyle = {
  width: "100%",
  border: 0,
  background: "transparent",
  padding: "13px 15px",
  display: "flex",
  alignItems: "center",
  justifyContent: "space-between",
  gap: 12,
  cursor: "pointer",
  textAlign: "left",
};

const paymentActivityHeaderContentStyle = {
  display: "flex",
  alignItems: "center",
  gap: 10,
  minWidth: 0,
};

const paymentActivityChevronStyle = {
  width: 20,
  color: "#8B1E3F",
  fontSize: 16,
  fontWeight: 800,
  textAlign: "center",
};

const paymentActivityTitleStyle = {
  display: "block",
  fontSize: 12,
  fontWeight: 800,
  letterSpacing: 0.8,
  textTransform: "uppercase",
  color: "#8B1E3F",
};

const paymentActivitySubtitleStyle = {
  display: "block",
  marginTop: 3,
  fontSize: 11,
  color: "#888",
};

const paymentActivityCountBadgeStyle = {
  minWidth: 24,
  height: 24,
  padding: "0 7px",
  boxSizing: "border-box",
  borderRadius: 999,
  background: "#F3E8ED",
  color: "#8B1E3F",
  display: "inline-flex",
  alignItems: "center",
  justifyContent: "center",
  fontSize: 11,
  fontWeight: 800,
};

const paymentActivityListStyle = {
  borderTop: "1px solid #E8EAED",
  padding: "8px 15px 12px",
};

const paymentActivityEventStyle = {
  display: "flex",
  gap: 10,
  padding: "10px 0",
  borderBottom: "1px solid #ECEEEF",
};

const paymentActivityDotStyle = {
  width: 7,
  height: 7,
  marginTop: 6,
  borderRadius: "50%",
  background: "#8B1E3F",
  flexShrink: 0,
};

const paymentActivityEventTopStyle = {
  display: "flex",
  alignItems: "flex-start",
  justifyContent: "space-between",
  gap: 12,
};

const paymentActivityEventTitleStyle = {
  color: "#2F3A3F",
  fontSize: 12,
};

const paymentActivityEventDateStyle = {
  color: "#999",
  fontSize: 10,
  whiteSpace: "nowrap",
};

const paymentActivityEventDescriptionStyle = {
  marginTop: 3,
  color: "#666",
  fontSize: 11,
  lineHeight: 1.45,
};

const paymentActivityEmptyStyle = {
  padding: "12px 0 5px",
  color: "#888",
  fontSize: 11,
  lineHeight: 1.5,
};

const recentPaymentRow = {
  display: "flex",
  alignItems: "center",
  gap: 14,
  padding:
    "11px 0",
  borderBottom:
    "1px solid #ECEEEF",
};

const activityActionButton = {
  border: "1px solid #D9DEE2",
  borderRadius: 7,
  padding: "6px 9px",
  background: "#FFFFFF",
  color: "#2F3A3F",
  fontSize: 11,
  fontWeight: 800,
  cursor: "pointer",
};

const activityDeleteButton = {
  ...activityActionButton,
  color: "#B42318",
  borderColor: "#F0B4B4",
  background: "#FFF8F8",
};

const primaryButton = {
  border: "none",
  borderRadius: 9,
  padding:
    "11px 16px",
  background: "#8B1E3F",
  color: "white",
  fontWeight: 800,
  cursor: "pointer",
};

const secondaryButton = {
  border:
    "1px solid #D9DEE2",
  borderRadius: 8,
  padding:
    "8px 12px",
  background: "white",
  color: "#2F3A3F",
  fontWeight: 700,
  cursor: "pointer",
};

const dangerButton = {
  border:
    "1px solid #F0B4B4",
  borderRadius: 9,
  padding:
    "10px 14px",
  background: "#FFF5F5",
  color: "#B42318",
  fontWeight: 800,
  cursor: "pointer",
};

const iconButton = {
  border:
    "1px solid #ddd",
  borderRadius: 8,
  background: "white",
  fontSize: 20,
  cursor: "pointer",
  color: "#888",
};

const errorBox = {
  marginBottom: 18,
  padding: 12,
  borderRadius: 9,
  background: "#FFF1F1",
  border:
    "1px solid #F2B8B8",
  color: "#A21D1D",
  fontSize: 13,
};

function statusBadge(status) {
  return {
    fontSize: 10,
    fontWeight: 800,
    textTransform:
      "uppercase",
    padding:
      "4px 7px",
    borderRadius: 999,
    background:
      status === "Paid"
        ? "#DCFCE7"
        : status === "Overdue"
        ? "#FEE2E2"
        : "#F3F4F6",
    color:
      status === "Paid"
        ? "#166534"
        : status === "Overdue"
        ? "#991B1B"
        : "#555",
  };
}