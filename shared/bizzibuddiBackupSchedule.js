const DEFAULT_TIMEZONE = "Australia/Brisbane";

function getFormatter(timezone) {
  try {
    return new Intl.DateTimeFormat("en-GB", {
      timeZone: timezone,
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
      hour: "2-digit",
      minute: "2-digit",
      second: "2-digit",
      hourCycle: "h23",
    });
  } catch {
    throw new Error(`Invalid timezone: ${timezone}`);
  }
}

function getZonedParts(date, timezone) {
  const parts = getFormatter(timezone).formatToParts(date);
  const values = Object.fromEntries(
    parts
      .filter((part) => part.type !== "literal")
      .map((part) => [part.type, Number(part.value)])
  );

  return {
    year: values.year,
    month: values.month,
    day: values.day,
    hour: values.hour,
    minute: values.minute,
    second: values.second,
  };
}

function pad(value) {
  return String(value).padStart(2, "0");
}

function formatLocalDateTime(parts) {
  return `${parts.year}-${pad(parts.month)}-${pad(parts.day)}T${pad(
    parts.hour
  )}:${pad(parts.minute)}`;
}

function parseDateTime(value, fieldName) {
  if (
    typeof value !== "string" ||
    !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/.test(value)
  ) {
    throw new Error(`${fieldName} must use YYYY-MM-DDTHH:mm format.`);
  }

  const [datePart, timePart] = value.split("T");
  const [year, month, day] = datePart.split("-").map(Number);
  const [hour, minute] = timePart.split(":").map(Number);

  const check = new Date(Date.UTC(year, month - 1, day, hour, minute));

  if (
    check.getUTCFullYear() !== year ||
    check.getUTCMonth() + 1 !== month ||
    check.getUTCDate() !== day ||
    hour > 23 ||
    minute > 59
  ) {
    throw new Error(`${fieldName} is not a valid date and time.`);
  }

  return { year, month, day, hour, minute, second: 0 };
}

function validateTimezone(timezone) {
  if (typeof timezone !== "string" || !timezone.trim()) {
    throw new Error("A valid timezone is required.");
  }

  getFormatter(timezone);
  return timezone;
}

/**
 * Converts a local wall-clock date/time into a UTC Date.
 *
 * The final comparison rejects local times that do not exist because of a
 * daylight-saving clock change. The configured Brisbane timezone does not
 * observe daylight saving.
 */
function localDateTimeToUtc(parts, timezone) {
  const target = Date.UTC(
    parts.year,
    parts.month - 1,
    parts.day,
    parts.hour,
    parts.minute,
    parts.second || 0
  );

  let candidate = target;

  for (let attempt = 0; attempt < 6; attempt += 1) {
    const actual = getZonedParts(new Date(candidate), timezone);
    const represented = Date.UTC(
      actual.year,
      actual.month - 1,
      actual.day,
      actual.hour,
      actual.minute,
      actual.second
    );

    const difference = target - represented;

    if (difference === 0) break;
    candidate += difference;
  }

  const result = new Date(candidate);
  const actual = getZonedParts(result, timezone);

  if (
    actual.year !== parts.year ||
    actual.month !== parts.month ||
    actual.day !== parts.day ||
    actual.hour !== parts.hour ||
    actual.minute !== parts.minute
  ) {
    throw new Error(
      `The selected local time does not exist in timezone ${timezone}.`
    );
  }

  return result;
}

function daysInMonth(year, month) {
  return new Date(Date.UTC(year, month, 0)).getUTCDate();
}

function addLocalDays(parts, amount) {
  const date = new Date(
    Date.UTC(parts.year, parts.month - 1, parts.day + amount)
  );

  return {
    year: date.getUTCFullYear(),
    month: date.getUTCMonth() + 1,
    day: date.getUTCDate(),
    hour: parts.hour,
    minute: parts.minute,
    second: 0,
  };
}

function addLocalMonths(year, month, amount) {
  const date = new Date(Date.UTC(year, month - 1 + amount, 1));

  return {
    year: date.getUTCFullYear(),
    month: date.getUTCMonth() + 1,
  };
}

function makeOccurrence(parts, timezone) {
  const runAt = localDateTimeToUtc(parts, timezone);
  const localDateTime = formatLocalDateTime(parts);

  return {
    runAt: runAt.toISOString(),
    localDateTime,
    occurrenceKey: `${localDateTime}[${timezone}]`,
  };
}

function validateTimeOfDay(value) {
  if (
    typeof value !== "string" ||
    !/^(?:[01]\d|2[0-3]):[0-5]\d$/.test(value)
  ) {
    throw new Error("timeOfDay must use HH:mm format.");
  }

  const [hour, minute] = value.split(":").map(Number);
  return { hour, minute, second: 0 };
}

function validateSchedule(schedule) {
  if (!schedule || typeof schedule !== "object") {
    throw new Error("A backup schedule is required.");
  }

  const timezone = validateTimezone(
    schedule.timezone || DEFAULT_TIMEZONE
  );

  if (!["once", "daily", "weekly", "monthly"].includes(schedule.scheduleType)) {
    throw new Error("Unsupported backup schedule type.");
  }

  if (schedule.scheduleType === "once") {
    return {
      scheduleType: "once",
      timezone,
      scheduledAt: parseDateTime(schedule.scheduledAt, "scheduledAt"),
    };
  }

  const time = validateTimeOfDay(schedule.timeOfDay);

  if (schedule.scheduleType === "weekly") {
    if (
      !Number.isInteger(schedule.weekday) ||
      schedule.weekday < 0 ||
      schedule.weekday > 6
    ) {
      throw new Error("weekday must be a number from 0 (Sunday) to 6 (Saturday).");
    }
  }

  if (schedule.scheduleType === "monthly") {
    if (
      !Number.isInteger(schedule.dayOfMonth) ||
      schedule.dayOfMonth < 1 ||
      schedule.dayOfMonth > 31
    ) {
      throw new Error("dayOfMonth must be a number from 1 to 31.");
    }
  }

  return {
    scheduleType: schedule.scheduleType,
    timezone,
    time,
    weekday: schedule.weekday,
    dayOfMonth: schedule.dayOfMonth,
  };
}

/**
 * Returns the next scheduled occurrence strictly after `after`.
 *
 * `after` may be a Date or a value accepted by the Date constructor.
 * Returns null when a once-off schedule has already passed.
 */
export function getNextBackupOccurrence(schedule, after = new Date()) {
  const validated = validateSchedule(schedule);
  const reference = after instanceof Date ? after : new Date(after);

  if (Number.isNaN(reference.getTime())) {
    throw new Error("The reference date is invalid.");
  }

  if (validated.scheduleType === "once") {
    const runAt = localDateTimeToUtc(
      validated.scheduledAt,
      validated.timezone
    );

    return runAt > reference
      ? makeOccurrence(validated.scheduledAt, validated.timezone)
      : null;
  }

  const localNow = getZonedParts(reference, validated.timezone);
  const today = {
    year: localNow.year,
    month: localNow.month,
    day: localNow.day,
    ...validated.time,
  };

  if (validated.scheduleType === "daily") {
    let candidate = today;
    let occurrence = makeOccurrence(candidate, validated.timezone);

    if (new Date(occurrence.runAt) <= reference) {
      candidate = addLocalDays(candidate, 1);
      occurrence = makeOccurrence(candidate, validated.timezone);
    }

    return occurrence;
  }

  if (validated.scheduleType === "weekly") {
    const currentWeekday = new Date(
      Date.UTC(localNow.year, localNow.month - 1, localNow.day)
    ).getUTCDay();

    const daysUntil = (validated.weekday - currentWeekday + 7) % 7;
    let candidate = addLocalDays(today, daysUntil);
    let occurrence = makeOccurrence(candidate, validated.timezone);

    if (new Date(occurrence.runAt) <= reference) {
      candidate = addLocalDays(candidate, 7);
      occurrence = makeOccurrence(candidate, validated.timezone);
    }

    return occurrence;
  }

  for (let monthOffset = 0; monthOffset < 24; monthOffset += 1) {
    const month = addLocalMonths(
      localNow.year,
      localNow.month,
      monthOffset
    );

    const candidate = {
      year: month.year,
      month: month.month,
      day: Math.min(
        validated.dayOfMonth,
        daysInMonth(month.year, month.month)
      ),
      ...validated.time,
    };

    const occurrence = makeOccurrence(candidate, validated.timezone);

    if (new Date(occurrence.runAt) > reference) {
      return occurrence;
    }
  }

  throw new Error("Could not calculate the next monthly backup occurrence.");
}

export { DEFAULT_TIMEZONE };