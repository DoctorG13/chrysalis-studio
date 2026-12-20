import assert from "node:assert/strict";
import {
  DEFAULT_TIMEZONE,
  getNextBackupOccurrence,
} from "../shared/bizzibuddiBackupSchedule.js";

const timezone = DEFAULT_TIMEZONE;

function next(schedule, after) {
  return getNextBackupOccurrence(
    { timezone, ...schedule },
    new Date(after)
  );
}

// Daily: use the next occurrence when today's time has passed.
assert.equal(
  next(
    { scheduleType: "daily", timeOfDay: "09:00" },
    "2026-12-17T22:00:00.000Z"
  ).localDateTime,
  "2026-12-18T09:00"
);

// Weekly: Sunday is weekday 0.
assert.equal(
  next(
    { scheduleType: "weekly", weekday: 1, timeOfDay: "10:30" },
    "2026-12-18T00:00:00.000Z"
  ).localDateTime,
  "2026-12-21T10:30"
);

// Once-off: returns the selected local date/time.
assert.equal(
  next(
    {
      scheduleType: "once",
      scheduledAt: "2026-12-20T14:15",
    },
    "2026-12-18T00:00:00.000Z"
  ).localDateTime,
  "2026-12-20T14:15"
);

// Once-off: returns null after the scheduled time.
assert.equal(
  next(
    {
      scheduleType: "once",
      scheduledAt: "2026-12-17T14:15",
    },
    "2026-12-18T00:00:00.000Z"
  ),
  null
);

// Monthly: January 31 clamps to February 28.
assert.equal(
  next(
    { scheduleType: "monthly", dayOfMonth: 31, timeOfDay: "09:00" },
    "2027-01-01T00:00:00.000Z"
  ).localDateTime,
  "2027-01-31T09:00"
);

assert.equal(
  next(
    { scheduleType: "monthly", dayOfMonth: 31, timeOfDay: "09:00" },
    "2027-01-31T00:00:00.000Z"
  ).localDateTime,
  "2027-02-28T09:00"
);

// The original day is retained: March returns to the 31st.
assert.equal(
  next(
    { scheduleType: "monthly", dayOfMonth: 31, timeOfDay: "09:00" },
    "2027-02-28T00:00:00.000Z"
  ).localDateTime,
  "2027-03-31T09:00"
);

// Leap year: February 29 is supported.
assert.equal(
  next(
    { scheduleType: "monthly", dayOfMonth: 29, timeOfDay: "09:00" },
    "2028-02-01T00:00:00.000Z"
  ).localDateTime,
  "2028-02-29T09:00"
);

// Occurrence keys include the timezone to make occurrences unambiguous.
const occurrence = next(
  { scheduleType: "daily", timeOfDay: "09:00" },
  "2026-12-18T00:00:00.000Z"
);

assert.ok(occurrence.occurrenceKey.includes("[Australia/Brisbane]"));

// Invalid inputs are rejected.
assert.throws(
  () =>
    getNextBackupOccurrence({
      scheduleType: "daily",
      timeOfDay: "25:00",
      timezone,
    }),
  /timeOfDay/
);

assert.throws(
  () =>
    getNextBackupOccurrence({
      scheduleType: "weekly",
      weekday: 7,
      timeOfDay: "09:00",
      timezone,
    }),
  /weekday/
);

console.log("BizziBuddi backup schedule tests passed.");