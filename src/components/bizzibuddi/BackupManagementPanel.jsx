
import { useCallback, useEffect, useMemo, useState } from "react";

const API = "/api/bizzibuddi/auth/backup-schedules";
const BORDER = "rgba(255,255,255,.16)";
const MUTED = "#B8C6D6";
const TEXT = "#FFFFFF";
const ACCENT = "var(--workspace-accent, #2563EB)";
const DEFAULT_TIMEZONE = "Australia/Brisbane";

function getBrowserTimezone() {
  try {
    const timezone = Intl.DateTimeFormat().resolvedOptions().timeZone;

    if (timezone) {
      new Intl.DateTimeFormat("en-AU", { timeZone: timezone });
      return timezone;
    }
  } catch {
    // Use Brisbane when browser timezone detection is unavailable.
  }

  return DEFAULT_TIMEZONE;
}

const FALLBACK_TIMEZONES = [
  "Australia/Brisbane",
  "Australia/Sydney",
  "Australia/Melbourne",
  "Australia/Adelaide",
  "Australia/Perth",
  "Pacific/Auckland",
  "Pacific/Chatham",
  "UTC",
];

const TIMEZONES = (() => {
  try {
    if (typeof Intl.supportedValuesOf === "function") {
      return [
        ...new Set([
          "UTC",
          ...Intl.supportedValuesOf("timeZone"),
        ]),
      ].sort();
    }
  } catch {
    // Fall back to the common timezone list.
  }

  return FALLBACK_TIMEZONES;
})();

const WEEKDAYS = [
  "Sunday",
  "Monday",
  "Tuesday",
  "Wednesday",
  "Thursday",
  "Friday",
  "Saturday",
];

function describeSchedule(schedule) {
  if (schedule.scheduleType === "daily") {
    return `Daily at ${schedule.timeOfDay}`;
  }

  if (schedule.scheduleType === "weekly") {
    return `Every ${WEEKDAYS[schedule.weekday]} at ${schedule.timeOfDay}`;
  }

  if (schedule.scheduleType === "monthly") {
    return `Day ${schedule.dayOfMonth} of each month at ${schedule.timeOfDay}`;
  }

  return `Once: ${schedule.scheduledAt?.replace("T", " ")}`;
}

function formatBackupSize(value) {
  const bytes = Number(value);
  if (!Number.isFinite(bytes) || bytes < 0) return "Size unavailable";
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  if (bytes < 1024 * 1024 * 1024) {
    return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
  }
  return `${(bytes / (1024 * 1024 * 1024)).toFixed(2)} GB`;
}

function formatBackupDate(value, timezone) {
  if (!value) return "Date unavailable";

  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return "Date unavailable";

  try {
    return new Intl.DateTimeFormat(undefined, {
      dateStyle: "medium",
      timeStyle: "short",
      timeZone: timezone,
    }).format(date);
  } catch {
    return date.toLocaleString();
  }
}

function formatInTimezone(value, timezone) {
  if (!value) return "Not scheduled";

  try {
    return new Intl.DateTimeFormat(undefined, {
      dateStyle: "medium",
      timeStyle: "short",
      timeZone: timezone,
    }).format(new Date(value));
  } catch {
    return new Date(value).toLocaleString();
  }
}

const fieldStyle = {
  width: "100%",
  minHeight: 42,
  boxSizing: "border-box",
  padding: "9px 11px",
  borderRadius: 8,
  border: `1px solid ${BORDER}`,
  background: "#09243A",
  color: TEXT,
  font: "inherit",
};

const buttonStyle = {
  minHeight: 36,
  padding: "0 13px",
  borderRadius: 8,
  border: `1px solid ${BORDER}`,
  background: "transparent",
  color: TEXT,
  fontWeight: 700,
  cursor: "pointer",
};

const primaryStyle = {
  ...buttonStyle,
  background: ACCENT,
  borderColor: ACCENT,
};

export default function BackupManagementPanel() {
  const [schedules, setSchedules] = useState([]);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [editingId, setEditingId] = useState("");
  const [confirmRemoveId, setConfirmRemoveId] = useState("");
  const [removingId, setRemovingId] = useState("");

  const [cloudBackups, setCloudBackups] = useState([]);
  const [cloudBackupsLoading, setCloudBackupsLoading] = useState(true);
  const [cloudBackupsError, setCloudBackupsError] = useState("");
  const [validatingBackupId, setValidatingBackupId] = useState("");
  const [validationResults, setValidationResults] = useState({});
  const [confirmRestoreId, setConfirmRestoreId] = useState("");
  const [restoringBackupId, setRestoringBackupId] = useState("");
  const [restoreResults, setRestoreResults] = useState({});

  const [scheduleType, setScheduleType] = useState("daily");
  const [scheduledAt, setScheduledAt] = useState("");
  const [timeOfDay, setTimeOfDay] = useState("02:00");
  const [weekday, setWeekday] = useState("1");
  const [dayOfMonth, setDayOfMonth] = useState("1");
  const [timezone, setTimezone] = useState(getBrowserTimezone);
  const [retentionDays, setRetentionDays] = useState("30");
  const [minimumRestorePoints, setMinimumRestorePoints] = useState("5");

  const request = useCallback(async (url = API, options = {}) => {
    const response = await fetch(url, {
      credentials: "same-origin",
      cache: "no-store",
      ...options,
      headers: {
        ...(options.headers || {}),
        ...(options.body
          ? { "Content-Type": "application/json" }
          : {}),
      },
    });

    const payload = await response.json().catch(() => ({}));

    if (!response.ok) {
      throw new Error(
        payload?.error || `Request failed (${response.status})`
      );
    }

    return payload;
  }, []);

  const loadCloudBackups = useCallback(async () => {
    setCloudBackupsLoading(true);
    setCloudBackupsError("");

    try {
      const payload = await request("/api/bizzibuddi/auth/cloud-backups");
      setCloudBackups(
        Array.isArray(payload.backups) ? payload.backups : []
      );
    } catch (loadError) {
      setCloudBackupsError(
        loadError.message || "Unable to load cloud backups."
      );
    } finally {
      setCloudBackupsLoading(false);
    }
  }, [request]);

  async function validateCloudBackup(backup) {
    setValidatingBackupId(backup.id);
    setValidationResults((current) => ({
      ...current,
      [backup.id]: { status: "running" },
    }));

    try {
      const payload = await request(
        `/api/bizzibuddi/auth/cloud-backups/${encodeURIComponent(backup.id)}/validate`,
        { method: "POST" }
      );

      setValidationResults((current) => ({
        ...current,
        [backup.id]: {
          status: payload.validated ? "passed" : "failed",
          payload,
        },
      }));
    } catch (validationError) {
      setValidationResults((current) => ({
        ...current,
        [backup.id]: {
          status: "failed",
          error: validationError.message || "Backup validation failed.",
        },
      }));
    } finally {
      setValidatingBackupId("");
    }
  }

  async function restoreCloudBackup(backup) {
    setRestoringBackupId(backup.id);
    setConfirmRestoreId("");
    setRestoreResults((current) => ({
      ...current,
      [backup.id]: { status: "running" },
    }));

    try {
      const payload = await request(
        `/api/bizzibuddi/auth/cloud-backups/${encodeURIComponent(backup.id)}/restore`,
        { method: "POST" }
      );

      setRestoreResults((current) => ({
        ...current,
        [backup.id]: {
          status: "passed",
          payload,
        },
      }));
    } catch (restoreError) {
      setRestoreResults((current) => ({
        ...current,
        [backup.id]: {
          status: "failed",
          error: restoreError.message || "Cloud backup restore failed.",
        },
      }));
    } finally {
      setRestoringBackupId("");
    }
  }

  const loadSchedules = useCallback(async () => {
    setLoading(true);
    setError("");

    try {
      const payload = await request();
      setSchedules(
        Array.isArray(payload.schedules) ? payload.schedules : []
      );
    } catch (loadError) {
      setError(
        loadError.message || "Unable to load backup schedules."
      );
    } finally {
      setLoading(false);
    }
  }, [request]);

  useEffect(() => {
    loadSchedules();
  }, [loadSchedules]);

  useEffect(() => {
    loadCloudBackups();
  }, [loadCloudBackups]);

  // Return to Create mode without discarding the user's selected settings.
  function resetForm() {
    setEditingId("");
  }

  function beginEdit(schedule) {
    setEditingId(schedule.id);
    setScheduleType(schedule.scheduleType);
    setScheduledAt(schedule.scheduledAt || "");
    setTimeOfDay(schedule.timeOfDay || "02:00");
    setWeekday(String(schedule.weekday ?? 1));
    setDayOfMonth(String(schedule.dayOfMonth ?? 1));
    setTimezone(schedule.timezone || DEFAULT_TIMEZONE);
    setRetentionDays(String(schedule.retentionDays || 30));
    setMinimumRestorePoints(
      String(schedule.minimumRestorePoints || 5)
    );
    setError("");
    setNotice("");
  }

  async function saveSchedule(event) {
    event.preventDefault();
    setSaving(true);
    setError("");
    setNotice("");

    const payload = {
      scheduleType,
      ...(scheduleType === "once"
        ? { scheduledAt }
        : { timeOfDay }),
      timezone,
      retentionDays: Number(retentionDays),
      minimumRestorePoints: Number(minimumRestorePoints),
      ...(scheduleType === "weekly"
        ? { weekday: Number(weekday) }
        : {}),
      ...(scheduleType === "monthly"
        ? { dayOfMonth: Number(dayOfMonth) }
        : {}),
    };

    try {
      const wasEditing = Boolean(editingId);

      await request(
        wasEditing
          ? `${API}/${encodeURIComponent(editingId)}`
          : API,
        {
          method: wasEditing ? "PUT" : "POST",
          body: JSON.stringify(payload),
        }
      );

      setNotice(
        wasEditing
          ? "Backup schedule updated."
          : "Backup schedule created."
      );

      resetForm();
      await loadSchedules();
    } catch (saveError) {
      setError(
        saveError.message || "Unable to save backup schedule."
      );
    } finally {
      setSaving(false);
    }
  }

  async function changeScheduleState(schedule) {
    setSaving(true);
    setError("");
    setNotice("");

    try {
      const action = schedule.enabled ? "pause" : "resume";

      await request(
        `${API}/${encodeURIComponent(schedule.id)}/${action}`,
        { method: "POST" }
      );

      setNotice(
        schedule.enabled
          ? "Backup schedule paused."
          : "Backup schedule resumed."
      );

      await loadSchedules();
    } catch (actionError) {
      setError(
        actionError.message || "Unable to update backup schedule."
      );
    } finally {
      setSaving(false);
    }
  }

  async function removeSchedule(schedule) {
    setRemovingId(schedule.id);
    setError("");
    setNotice("");

    try {
      await request(`${API}/${encodeURIComponent(schedule.id)}`, {
        method: "DELETE",
      });

      if (editingId === schedule.id) {
        resetForm();
      }

      setConfirmRemoveId("");
      setNotice("Backup schedule removed. Existing backups and history have been kept.");
      await loadSchedules();
    } catch (removeError) {
      setError(
        removeError.message || "Unable to remove backup schedule."
      );
    } finally {
      setRemovingId("");
    }
  }

  const activeCount = useMemo(
    () =>
      schedules.filter(
        (item) => item.enabled && item.status === "active"
      ).length,
    [schedules]
  );

  const nextScheduledRun = useMemo(() => {
    const upcoming = schedules
      .filter(
        (item) =>
          item.enabled &&
          item.status === "active" &&
          item.nextRunAt &&
          !Number.isNaN(new Date(item.nextRunAt).getTime())
      )
      .sort(
        (a, b) =>
          new Date(a.nextRunAt).getTime() -
          new Date(b.nextRunAt).getTime()
      );

    return upcoming[0] || null;
  }, [schedules]);

  const availableTimezones = useMemo(
    () => [...new Set([...TIMEZONES, timezone])].sort(),
    [timezone]
  );

  return (
    <article
      id="settings-backup-schedules"
      style={{
        marginTop: 22,
        padding: "20px 22px",
        border: `1px solid ${BORDER}`,
        borderRadius: 14,
        background: "rgba(255,255,255,.025)",
      }}
    >
      <div
        style={{
          display: "flex",
          alignItems: "flex-start",
          justifyContent: "space-between",
          gap: 14,
          flexWrap: "wrap",
        }}
      >
        <div>
          <small
            style={{
              color: MUTED,
              fontSize: 10,
              fontWeight: 800,
              letterSpacing: ".12em",
            }}
          >
            BACKUPS & RECOVERY
          </small>

          <h3
            style={{
              margin: "6px 0",
              color: TEXT,
              fontSize: 19,
            }}
          >
            Protect your business data
          </h3>

          <p
            style={{
              margin: 0,
              color: MUTED,
              lineHeight: 1.6,
              fontSize: 13,
            }}
          >
            Manage automatic backups, secure cloud storage and recovery
            options for this business workspace.
          </p>
        </div>


      </div>

      <section
        aria-label="Backup protection overview"
        style={{
          display: "grid",
          gridTemplateColumns: "repeat(auto-fit, minmax(160px, 1fr))",
          gap: 10,
          marginTop: 18,
          marginBottom: 22,
        }}
      >
        <div style={{ padding: 14, border: `1px solid ${BORDER}`, borderRadius: 10 }}>
          <small style={{ color: MUTED, fontSize: 11 }}>Automatic schedules</small>
          <div style={{ color: TEXT, fontSize: 23, fontWeight: 800, marginTop: 5 }}>
            {activeCount}
          </div>
          <small style={{ color: MUTED, fontSize: 11 }}>
            {activeCount === 1 ? "Active schedule" : "Active schedules"}
          </small>
        </div>

        <div style={{ padding: 14, border: `1px solid ${BORDER}`, borderRadius: 10 }}>
          <small style={{ color: MUTED, fontSize: 11 }}>Next scheduled backup</small>
          <div style={{ color: TEXT, fontSize: 14, fontWeight: 700, marginTop: 9 }}>
            {nextScheduledRun
              ? formatInTimezone(
                  nextScheduledRun.nextRunAt,
                  nextScheduledRun.timezone
                )
              : "Not scheduled"}
          </div>
          {nextScheduledRun && (
            <small style={{ color: MUTED, fontSize: 11 }}>
              {nextScheduledRun.timezone}
            </small>
          )}
        </div>

        <div style={{ padding: 14, border: `1px solid ${BORDER}`, borderRadius: 10 }}>
          <small style={{ color: MUTED, fontSize: 11 }}>Cloud backups</small>
          <div style={{ color: TEXT, fontSize: 23, fontWeight: 800, marginTop: 5 }}>
            {cloudBackupsLoading ? "—" : cloudBackups.length}
          </div>
          <small style={{ color: MUTED, fontSize: 11 }}>
            {cloudBackupsLoading ? "Loading stored copies" : "Available cloud copies"}
          </small>
        </div>
      </section>

      <h4 style={{ color: TEXT, fontSize: 15, margin: "0 0 12px" }}>
        Automatic Backups
      </h4>

      {notice && (
        <p
          role="status"
          style={{
            color: "#6EE7B7",
            fontSize: 13,
            margin: "14px 0 0",
          }}
        >
          {notice}
        </p>
      )}

      {error && (
        <p
          role="alert"
          style={{
            color: "#FCA5A5",
            fontSize: 13,
            margin: "14px 0 0",
          }}
        >
          {error}
        </p>
      )}

      <form
        onSubmit={saveSchedule}
        style={{
          display: "grid",
          gridTemplateColumns: "repeat(auto-fit, minmax(165px, 1fr))",
          gap: 12,
          marginTop: 18,
          padding: 15,
          borderRadius: 10,
          background: "rgba(0,0,0,.14)",
          border: `1px solid ${BORDER}`,
        }}
      >
        <div
          style={{
            gridColumn: "1 / -1",
            color: TEXT,
            fontWeight: 700,
            fontSize: 14,
          }}
        >
          {editingId ? "Edit schedule" : "Create a schedule"}
        </div>

        <label style={{ color: MUTED, fontSize: 12 }}>
          Frequency
          <select
            value={scheduleType}
            onChange={(event) =>
              setScheduleType(event.target.value)
            }
            style={{
              ...fieldStyle,
              display: "block",
              marginTop: 6,
            }}
          >
            <option value="daily">Daily</option>
            <option value="weekly">Weekly</option>
            <option value="monthly">Monthly</option>
            <option value="once">Once-Off</option>
          </select>
        </label>

        {scheduleType === "weekly" && (
          <label style={{ color: MUTED, fontSize: 12 }}>
            Day of week
            <select
              value={weekday}
              onChange={(event) => setWeekday(event.target.value)}
              style={{
                ...fieldStyle,
                display: "block",
                marginTop: 6,
              }}
            >
              {WEEKDAYS.map((day, index) => (
                <option key={day} value={index}>
                  {day}
                </option>
              ))}
            </select>
          </label>
        )}

        {scheduleType === "monthly" && (
          <label style={{ color: MUTED, fontSize: 12 }}>
            Day of month
            <select
              value={dayOfMonth}
              onChange={(event) =>
                setDayOfMonth(event.target.value)
              }
              style={{
                ...fieldStyle,
                display: "block",
                marginTop: 6,
              }}
            >
              {Array.from(
                { length: 31 },
                (_, index) => index + 1
              ).map((day) => (
                <option key={day} value={day}>
                  {day}
                </option>
              ))}
            </select>
          </label>
        )}

        {scheduleType === "once" ? (
          <label style={{ color: MUTED, fontSize: 12 }}>
            Backup date and time
            <input
              type="datetime-local"
              value={scheduledAt}
              onChange={(event) =>
                setScheduledAt(event.target.value)
              }
              required
              style={{
                ...fieldStyle,
                display: "block",
                marginTop: 6,
              }}
            />
          </label>
        ) : (
          <label style={{ color: MUTED, fontSize: 12 }}>
            Backup time
            <input
              type="time"
              value={timeOfDay}
              onChange={(event) =>
                setTimeOfDay(event.target.value)
              }
              required
              style={{
                ...fieldStyle,
                display: "block",
                marginTop: 6,
              }}
            />
          </label>
        )}

        <label style={{ color: MUTED, fontSize: 12 }}>
          Timezone
          <select
            value={timezone}
            onChange={(event) => setTimezone(event.target.value)}
            style={{
              ...fieldStyle,
              display: "block",
              marginTop: 6,
            }}
          >
            {availableTimezones.map((zone) => (
              <option key={zone} value={zone}>
                {zone.replaceAll("_", " ")}
              </option>
            ))}
          </select>
        </label>

        <label style={{ color: MUTED, fontSize: 12 }}>
          Keep backups (days)
          <input
            type="number"
            min="1"
            max="3650"
            value={retentionDays}
            onChange={(event) =>
              setRetentionDays(event.target.value)
            }
            required
            style={{
              ...fieldStyle,
              display: "block",
              marginTop: 6,
            }}
          />
        </label>

        <label style={{ color: MUTED, fontSize: 12 }}>
          Minimum restore points
          <input
            type="number"
            min="1"
            max="100"
            value={minimumRestorePoints}
            onChange={(event) =>
              setMinimumRestorePoints(event.target.value)
            }
            required
            style={{
              ...fieldStyle,
              display: "block",
              marginTop: 6,
            }}
          />
        </label>

        <div
          style={{
            gridColumn: "1 / -1",
            display: "flex",
            justifyContent: "flex-end",
            gap: 8,
            flexWrap: "wrap",
          }}
        >
          {editingId && (
            <button
              type="button"
              onClick={resetForm}
              disabled={saving}
              style={buttonStyle}
            >
              Cancel edit
            </button>
          )}

          <button
            type="submit"
            disabled={saving}
            style={primaryStyle}
          >
            {saving
              ? "Saving…"
              : editingId
                ? "Save changes"
                : "Create schedule"}
          </button>
        </div>
      </form>

      <div style={{ marginTop: 18 }}>
        <div
          style={{
            display: "flex",
            justifyContent: "space-between",
            alignItems: "center",
            gap: 10,
          }}
        >
          <strong style={{ color: TEXT, fontSize: 14 }}>
            Your schedules
          </strong>

          <button
            type="button"
            onClick={loadSchedules}
            disabled={loading || saving}
            style={{
              ...buttonStyle,
              minHeight: 30,
              fontSize: 12,
            }}
          >
            Refresh
          </button>
        </div>

        {loading ? (
          <p style={{ color: MUTED, fontSize: 13 }}>
            Loading schedules…
          </p>
        ) : schedules.length === 0 ? (
          <p style={{ color: MUTED, fontSize: 13 }}>
            No automated schedules yet. Create one above to get
            started.
          </p>
        ) : (
          <div
            style={{
              display: "grid",
              gap: 9,
              marginTop: 10,
            }}
          >
            {schedules.map((schedule) => (
              <div
                key={schedule.id}
                style={{
                  display: "flex",
                  alignItems: "center",
                  justifyContent: "space-between",
                  gap: 14,
                  flexWrap: "wrap",
                  padding: "12px 13px",
                  border: `1px solid ${BORDER}`,
                  borderRadius: 9,
                }}
              >
                <div
                  style={{
                    minWidth: 0,
                    flex: "1 1 250px",
                  }}
                >
                  <div
                    style={{
                      display: "flex",
                      alignItems: "center",
                      gap: 8,
                      flexWrap: "wrap",
                    }}
                  >
                    <strong
                      style={{ color: TEXT, fontSize: 13 }}
                    >
                      {describeSchedule(schedule)}
                    </strong>

                    <span
                      style={{
                        color:
                          schedule.status === "active"
                            ? "#6EE7B7"
                            : schedule.status === "paused"
                              ? "#FCD34D"
                              : MUTED,
                        fontSize: 10,
                        fontWeight: 800,
                        textTransform: "uppercase",
                      }}
                    >
                      {schedule.status}
                    </span>
                  </div>

                  <small
                    style={{
                      display: "block",
                      color: MUTED,
                      marginTop: 5,
                      fontSize: 11,
                    }}
                  >
                    {schedule.timezone} · Next:{" "}
                    {formatInTimezone(
                      schedule.nextRunAt,
                      schedule.timezone
                    )}
                  </small>

                  <small
                    style={{
                      display: "block",
                      color: MUTED,
                      marginTop: 3,
                      fontSize: 11,
                    }}
                  >
                    Retention {schedule.retentionDays} days ·
                    Minimum {schedule.minimumRestorePoints} restore
                    points
                    {schedule.lastRunAt
                      ? ` · Last run ${formatInTimezone(
                          schedule.lastRunAt,
                          schedule.timezone
                        )}`
                      : ""}
                  </small>
                </div>

<div
  style={{
    display: "flex",
    alignItems: "center",
    gap: 7,
    flexWrap: "wrap",
    justifyContent: "flex-end",
    flex: "0 1 auto",
  }}
>
  {schedule.status !== "completed" && (
    <>
      <button
        type="button"
        onClick={() => beginEdit(schedule)}
        disabled={saving || Boolean(removingId)}
        style={buttonStyle}
      >
        Edit
      </button>

      <button
        type="button"
        onClick={() => changeScheduleState(schedule)}
        disabled={saving || Boolean(removingId)}
        style={buttonStyle}
      >
        {schedule.enabled ? "Pause" : "Resume"}
      </button>
    </>
  )}

  {confirmRemoveId === schedule.id ? (
    <>
      <strong style={{ color: TEXT, fontSize: 12 }}>
        Remove this backup schedule?
      </strong>

      <span style={{ color: MUTED, fontSize: 11 }}>
        Existing backups and history will be kept. Future scheduled
        backups will stop.
      </span>

      <button
        type="button"
        onClick={() => setConfirmRemoveId("")}
        disabled={removingId === schedule.id}
        style={buttonStyle}
      >
        Cancel
      </button>

      <button
        type="button"
        onClick={() => removeSchedule(schedule)}
        disabled={removingId === schedule.id}
        style={buttonStyle}
      >
        {removingId === schedule.id ? "Removing..." : "Confirm Removal"}
      </button>
    </>
  ) : (
    <button
      type="button"
      onClick={() => setConfirmRemoveId(schedule.id)}
      disabled={saving || Boolean(removingId)}
      style={buttonStyle}
    >
      Remove Schedule
    </button>
  )}
</div>
              </div>
            ))}
          </div>
        )}
      </div>

      <p
        style={{
          color: MUTED,
          fontSize: 11,
          lineHeight: 1.5,
          margin: "14px 0 0",
        }}
      >
        Backups run on the server, even when you are signed out.
        Times are interpreted in the timezone shown. Detailed
        execution history will be added separately.
      </p>

      <section
        aria-labelledby="cloud-backups-heading"
        style={{
          marginTop: 22,
          paddingTop: 18,
          borderTop: `1px solid ${BORDER}`,
        }}
      >
        <div
          style={{
            display: "flex",
            alignItems: "center",
            justifyContent: "space-between",
            gap: 10,
            flexWrap: "wrap",
          }}
        >
          <div>
            <h4
              id="cloud-backups-heading"
              style={{ color: TEXT, fontSize: 15, margin: 0 }}
            >
              Cloud Backups & Recovery
            </h4>
            <p style={{ color: MUTED, fontSize: 12, margin: "5px 0 0" }}>
              Review encrypted backups stored off-site and validate that
              they can be read and checked against this workspace.
            </p>
          </div>

          <button
            type="button"
            onClick={loadCloudBackups}
            disabled={cloudBackupsLoading || Boolean(validatingBackupId) || Boolean(restoringBackupId)}
            style={{ ...buttonStyle, minHeight: 30, fontSize: 12 }}
          >
            {cloudBackupsLoading ? "Refreshing…" : "Refresh backups"}
          </button>
        </div>

        {cloudBackupsError && (
          <p role="alert" style={{ color: "#FCA5A5", fontSize: 12 }}>
            {cloudBackupsError}
          </p>
        )}

        {cloudBackupsLoading ? (
          <p style={{ color: MUTED, fontSize: 13 }}>
            Loading cloud backups…
          </p>
        ) : cloudBackups.length === 0 ? (
          <p style={{ color: MUTED, fontSize: 13 }}>
            No cloud backups were found for this account.
          </p>
        ) : (
          <div style={{ display: "grid", gap: 9, marginTop: 12 }}>
            {cloudBackups.map((backup) => {
              const result = validationResults[backup.id];
              const validating = validatingBackupId === backup.id;

              return (
                <div
                  key={backup.id}
                  style={{
                    display: "flex",
                    alignItems: "center",
                    justifyContent: "space-between",
                    gap: 12,
                    flexWrap: "wrap",
                    padding: "12px 13px",
                    border: `1px solid ${BORDER}`,
                    borderRadius: 9,
                  }}
                >
                  <div style={{ minWidth: 0, flex: "1 1 260px" }}>
                    <strong
                      style={{
                        display: "block",
                        color: TEXT,
                        fontSize: 12,
                        overflowWrap: "anywhere",
                      }}
                    >
                      {backup.id}
                    </strong>
                    <small
                      style={{
                        display: "block",
                        color: MUTED,
                        fontSize: 11,
                        marginTop: 5,
                      }}
                    >
                      Created {formatBackupDate(backup.createdAt, getBrowserTimezone())} ({getBrowserTimezone()})
                      {" · "}
                      {formatBackupSize(backup.encryptedSize)}
                    </small>
                    <small
                      style={{
                        display: "block",
                        color: backup.metadataValid ? "#6EE7B7" : "#FCD34D",
                        fontSize: 11,
                        fontWeight: 700,
                        marginTop: 4,
                      }}
                    >
                      {backup.metadataValid
                        ? "Cloud metadata verified"
                        : "Cloud metadata warning — validation recommended"}
                    </small>

                    {result?.status === "running" && (
                      <p role="status" style={{ color: MUTED, fontSize: 12 }}>
                        Validating backup against this workspace…
                      </p>
                    )}

                    {result?.status === "passed" && (
                      <p
                        role="status"
                        style={{ color: "#6EE7B7", fontSize: 12, marginBottom: 0 }}
                      >
                        Validation successful. The backup passed validation.
                      </p>
                    )}

                    {result?.status === "failed" && (
                      <p
                        role="alert"
                        style={{ color: "#FCA5A5", fontSize: 12, marginBottom: 0 }}
                      >
                        Validation failed: {result.error || "The backup did not pass validation."}
                      </p>
                    )}

                    {restoreResults[backup.id]?.status === "running" && (
                      <p role="status" style={{ color: MUTED, fontSize: 12, marginBottom: 0 }}>
                        Restoring this cloud backup and creating a safety backup first…
                      </p>
                    )}

                    {restoreResults[backup.id]?.status === "passed" && (
                      <p role="status" style={{ color: "#6EE7B7", fontSize: 12, marginBottom: 0 }}>
                        Cloud restore completed. Reload the workspace to load the restored data.
                      </p>
                    )}

                    {restoreResults[backup.id]?.status === "failed" && (
                      <p role="alert" style={{ color: "#FCA5A5", fontSize: 12, marginBottom: 0 }}>
                        Restore failed: {restoreResults[backup.id].error}
                      </p>
                    )}
                  </div>

                  <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
                    <button
                      type="button"
                      onClick={() => validateCloudBackup(backup)}
                      disabled={Boolean(validatingBackupId) || Boolean(restoringBackupId)}
                      style={result?.status === "passed" ? buttonStyle : primaryStyle}
                    >
                      {validating
                        ? "Validating…"
                        : result?.status === "passed"
                          ? "Validate again"
                          : "Validate Backup"}
                    </button>

                    <button
                      type="button"
                      onClick={() => setConfirmRestoreId(
                        confirmRestoreId === backup.id ? "" : backup.id
                      )}
                      disabled={Boolean(validatingBackupId) || Boolean(restoringBackupId)}
                      style={buttonStyle}
                    >
                      Restore
                    </button>
                  </div>

                  {confirmRestoreId === backup.id && (
                    <div
                      role="group"
                      aria-label={`Confirm restore of ${backup.id}`}
                      style={{
                        flex: "1 0 100%",
                        padding: 13,
                        border: "1px solid rgba(252,211,77,.45)",
                        borderRadius: 8,
                        background: "rgba(120,80,0,.12)",
                      }}
                    >
                      <strong style={{ display: "block", color: TEXT, fontSize: 13 }}>
                        Restore this cloud backup?
                      </strong>
                      <p style={{ color: MUTED, fontSize: 12, lineHeight: 1.5, margin: "7px 0" }}>
                        This will replace the current workspace data with the selected backup. A safety backup of the current workspace will be created automatically before restoration.
                      </p>
                      <p style={{ color: "#FCD34D", fontSize: 12, fontWeight: 700, margin: "0 0 10px" }}>
                        This action changes your current workspace and cannot be undone from this confirmation.
                      </p>
                      <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
                        <button
                          type="button"
                          onClick={() => setConfirmRestoreId("")}
                          style={buttonStyle}
                        >
                          Cancel
                        </button>
                        <button
                          type="button"
                          onClick={() => restoreCloudBackup(backup)}
                          disabled={Boolean(validatingBackupId) || Boolean(restoringBackupId)}
                          style={{
                            ...primaryStyle,
                            background: "#B45309",
                            borderColor: "#B45309",
                          }}
                        >
                          {restoringBackupId === backup.id ? "Restoring…" : "Confirm restore"}
                        </button>
                      </div>
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        )}

        <p style={{ color: MUTED, fontSize: 11, lineHeight: 1.5, margin: "12px 0 0" }}>
          Validation checks a cloud backup without restoring it or changing
          workspace data.
        </p>
      </section>
    </article>
  );
}
