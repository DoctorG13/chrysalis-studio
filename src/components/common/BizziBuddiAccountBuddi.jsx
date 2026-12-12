import { useEffect, useRef, useMemo, useState } from "react";
import BizziBuddiLogo from "./BizziBuddiLogo";
import { buildBizziBuddiIntelligence } from "../../utils/bizzibuddiIntelligence";
import { cleanWeatherLocationCandidate, isWeeklyForecastRequest } from "../../../shared/bizzibuddiWeather.js";



function getLiveInfoRequest(question, conversation = []) {
  const value = String(question || "").trim();
  const normalisedValue = value
    .toLowerCase()
    .replace(/[’‘]/g, "'")
    .replace(/\s+/g, " ");

  const weatherTerm =
    /\b(weather|wheather|weahter|wether|waether|wheater|forcast|forecast|temperature|temp|rain|raining|rainy|windy|precipitation|warm|hot|weekend|weekends)\b/i;
  const dateTerm =
    /\b(?:what day is it(?: today)?|what(?:'s| is) today's date|today's date|what date is it|what(?:'s| is) the date|current date|local date|date today|day today)\b/i;
  const timeTerm =
    /\b(what time|current time|time is it|local time|world clock|time in|what is the time)\b/i;

  const locationPattern =
    /\b(?:weather|wheather|weahter|wether|waether|wheater|forcast|forecast|temperature|temp|rain|raining|rainy|windy|precipitation|warm|hot|weekend|weekends)\b.*?\b(?:in|for|at)\s+(.+?)\s*[?.!]*$/i;
  const timeLocationPattern =
    /\b(?:what time is it|what is the time|current time|local time|world clock|time in)\s+(?:in|for|at)\s+(.+?)\s*[?.!]*$/i;
  const dateLocationPattern =
    /\b(?:what day is it(?: today)?|what(?:'s| is) today's date|today's date|what date is it|what(?:'s| is) the date|current date|local date|date today|day today)\s+(?:in|for|at)\s+(.+?)\s*[?.!]*$/i;
  const generalLocationPattern =
    /\b(?:how is it|how's it|hows it|what is it like|what's it like|whats it like|how is the weather|how's the weather|hows the weather)\s+(?:like\s+)?(?:in|for|at)\s+(.+?)\s*[?.!]*$/i;

  function extractLocation(text) {
    const sourceText = String(text || "").trim();

    // Users may answer Buddi's location prompt conversationally, e.g.
    // "which city Brisbane" or "what city Brisbane" rather than just
    // entering the place name. Treat the trailing place as the location.
    const locationPromptReply = sourceText.match(
      /^(?:which|what)\s+(?:city|town|location)\s+(.+?)\s*[?.!]*$/i
    );
    if (locationPromptReply?.[1]) {
      return locationPromptReply[1].trim().replace(/[?.!]+$/, "");
    }

    // Do not infer a location from text quoted inside a failed lookup reply.
    // Buddi may quote an ordinary conversational response (e.g. "yes, sometimes
    // for sure"), which must never become a weather location.

    // Do not parse troubleshooting text as a location.
    if (/\btemporarily unavailable\b/i.test(sourceText)) {
      return "";
    }

    const sources = sourceText.split(/\r?\n/);

    for (const source of sources) {
      const match =
        source.match(locationPattern) ||
        source.match(timeLocationPattern) ||
        source.match(dateLocationPattern) ||
        source.match(generalLocationPattern);
      if (!match?.[1]) continue;

      const location = cleanWeatherLocationCandidate(
        match[1]
          .replace(/\*+/g, "")
          .trim()
          .replace(/[?.!]+$/, "")
          .replace(/\s+(?:today|tomorrow|tonight|right now|this week|on (?:monday|tuesday|wednesday|thursday|friday|saturday|sunday))$/i, "")
          .trim()
      );

      if (location) return location;
    }

    return "";
  }

  const locationPromptPattern =
    /\b(which city|which location|what city|what location|city or town)\b/i;

  const latestEntry = conversation[0] || {};
  const latestAnswer = String(latestEntry.answer || "");

  const contextEntry = conversation.find((entry) => {
    const priorQuestion = String(entry.question || "");
    const priorAnswer = String(entry.answer || "");

    // Ignore unresolved location-choice prompts. They do not establish
    // a location and must not replace a previously resolved city.
    if (locationPromptPattern.test(priorAnswer)) return false;

    return Boolean(extractLocation(priorAnswer)) ||
      Boolean(extractLocation(priorQuestion)) ||
      /\b(weather|forecast|rain|temperature|warm|hot|weekend|sunday|saturday|tomorrow|monday|tuesday|wednesday|thursday|friday)\b/i.test(priorQuestion) ||
      /\b(current time in|time zone:|today's date in|today is .* in)\b/i.test(priorAnswer);
  });

  const previousQuestion = String(contextEntry?.question || "");
  const previousAnswer = String(contextEntry?.answer || "");

  // A location can be supplied as a short standalone reply after Buddi asks
  // which city to use. That reply may then receive a normal conversational
  // response, so it will not necessarily be found by contextEntry above.
  // Recover the city from a nearby location-prompt / bare-place exchange.
  const isBarePlaceText = (text) => {
    const candidate = String(text || "").trim();
    return /^[A-Za-z][A-Za-z .,'-]{1,70}$/.test(candidate) &&
      !/\b(what|how|will|is|are|can|could|do|does|and|i|you|me|yes|yeah|no|nope|sometimes|sure|thanks|thank|okay|ok|good|great|well|doing|chilling|today|tomorrow|tonight|weather|wheather|forecast|time|date|day|rain|here|there|friday|saturday|sunday|monday|tuesday|wednesday|thursday|warm|hot|weekend|weekends)\b/i.test(candidate);
  };
  const recentLocationReply = conversation.find((entry, index) => {
    if (!isBarePlaceText(entry.question)) return false;
    const nearbyEntries = conversation.slice(Math.max(0, index - 3), index + 4);
    return nearbyEntries.some((candidate) =>
      locationPromptPattern.test(String(candidate.answer || ""))
    );
  });

  // Prefer the location from Buddi's resolved answer, which may include
  // the full region and country rather than the shortened user wording.
  const previousLocation =
    extractLocation(previousAnswer) ||
    extractLocation(previousQuestion) ||
    String(recentLocationReply?.question || "").trim();

  const asksCalendarRange =
    /\b(calendar|appointment|appointments|booking|bookings|events|tasks|schedule|scheduled)\b/i.test(normalisedValue);
  const priorConversationIsWeather = conversation.some((entry) =>
    /\b(weather|forecast|rain|temperature|warm|hot|precipitation)\b/i.test(String(entry.question || "")) ||
    /\b(weather in|forecast for|chance of precipitation|temperatures for)\b/i.test(String(entry.answer || ""))
  );
  const asksWeeklyForecast =
    !asksCalendarRange &&
    isWeeklyForecastRequest(normalisedValue) &&
    (weatherTerm.test(normalisedValue) || priorConversationIsWeather);
  const asksWeather = weatherTerm.test(normalisedValue) || asksWeeklyForecast;
  const asksDate = dateTerm.test(normalisedValue);
  const asksTime = timeTerm.test(normalisedValue);
  const isLocationPrompt = locationPromptPattern.test(latestAnswer);

  const bareLocation =
    /^[A-Za-z][A-Za-z .,'-]{1,70}$/.test(value) &&
    !/\b(what|how|will|is|are|can|could|do|does|and|i|you|me|yes|yeah|no|nope|sometimes|sure|thanks|thank|okay|ok|good|great|well|doing|chilling|today|tomorrow|tonight|weather|wheather|forecast|time|date|day|rain|here|there|friday|saturday|sunday|monday|tuesday|wednesday|thursday|warm|hot|weekend|weekends)\b/i.test(value);

  const refersToPreviousLocation =
    /\b(here|there|that location|that city|that town|same place|that area)\b/i.test(value);

  const soundsLikeFollowUp =
    /^(?:(?:and\s+)?(?:what|how) about|(?:what's|whats|what is|how's|hows|how is)(?:\s+(?:the\s+)?(?:weather|forecast|temperature|temperatures|warm|hot)|\s+it)?\b|will it|is it|weather|forecast|rain|raining)\b/i.test(normalisedValue);

  // A day word alone should only inherit the previous weather intent when
  // the user is making a short forecast follow-up ("what about tomorrow?").
  // Do not route ordinary conversation such as "how are you today?" to weather.
  const asksAboutAnotherDay =
    /^(?:(?:and\s+)?(?:what about\s+)?(?:today|tomorrow|tonight|monday|tuesday|wednesday|thursday|friday|saturday|sunday)|and\s+on\s+(?:today|tomorrow|tonight|monday|tuesday|wednesday|thursday|friday|saturday|sunday))[?.!]*$/i.test(value) ||
    (weatherTerm.test(normalisedValue) &&
      /\b(today|tomorrow|tonight|monday|tuesday|wednesday|thursday|friday|saturday|sunday)\b/i.test(value));

  // A bare place is a location answer only when Buddi has actually asked
  // the user to choose a city. Do not reinterpret later small-talk as a city
  // merely because an earlier message discussed weather.
  const isLocationReplyToWeather = bareLocation && isLocationPrompt;

  const isFollowUp =
    (Boolean(contextEntry) &&
      (refersToPreviousLocation || asksAboutAnotherDay || soundsLikeFollowUp || isLocationReplyToWeather)) ||
    (isLocationPrompt && bareLocation);

  if (!asksWeather && !asksDate && !asksTime && !isFollowUp) return null;

  const isDayOnlyFollowUp =
    /^(?:and\s+)?(?:what about\s+)?(?:today|tomorrow|tonight|monday|tuesday|wednesday|thursday|friday|saturday|sunday)[?.!]*$/i.test(value);
  const previousContextIsTime =
    /\b(what time|current time|time is it|local time|world clock|time in|what is the time)\b/i.test(previousQuestion) ||
    /current time in|time zone:/i.test(previousAnswer);

  // A bare day after a current-time response most naturally asks for weather
  // on that day. The time endpoint only reports the current time.
  const dayFollowUpAfterTime =
    isDayOnlyFollowUp && previousContextIsTime && !asksWeather && !asksDate && !asksTime;

  let kind;

  if (dayFollowUpAfterTime) {
    kind = "weather";
  } else if (asksDate && !asksWeather) {
    kind = "date";
  } else if (asksTime && !asksWeather) {
    kind = "time";
  } else if (asksWeather || isLocationReplyToWeather) {
    kind = "weather";
  } else {
    const priorTimeQuestion =
      /\b(what time|current time|time is it|local time|world clock|time in|what is the time)\b/i.test(previousQuestion);
    const priorTimeAnswer =
      /current time in|time zone:/i.test(previousAnswer);

    kind = priorTimeQuestion || priorTimeAnswer ? "time" : "weather";
  }

  let location = extractLocation(value);

  // If a follow-up repeats a shortened form of the already resolved city,
  // retain the full prior location (e.g. Sydney, NSW, Australia).
  const explicitLocationMatchesPrevious = Boolean(
    location && previousLocation &&
    (previousLocation.toLowerCase().startsWith(location.toLowerCase()) ||
      location.toLowerCase().startsWith(previousLocation.toLowerCase()))
  );

  if (isDayOnlyFollowUp) {
    location = previousLocation;
  } else if (isLocationReplyToWeather) {
    location = value;
  } else if (isLocationPrompt && bareLocation) {
    location = value;
  } else if (explicitLocationMatchesPrevious) {
    location = previousLocation;
  } else if (refersToPreviousLocation || !location) {
    location = previousLocation;
  }

  if (/\bhere\b/i.test(value)) {
    location = "here";
  }

  // Date questions without an explicit or remembered location use Brisbane.
  if (kind === "date" && !location) {
    location = "Brisbane";
  }

  const asksRainLikelihood =
    /\b(likely|chance|probability|will it rain|rain likely)\b/i.test(normalisedValue) &&
    /\b(rain|precipitation)\b/i.test(normalisedValue);

  // Make weekly forecast intent explicit for the server.
  let requestQuestion = asksWeeklyForecast
    ? "Show me the next seven days weather forecast" + (location ? " for " + location : "") + "."
    : value;
  const asksTemperature =
    /\b(how warm|how hot|temperature|temperatures|warm|hot)\b/i.test(normalisedValue);
  const alreadyHasForecastPeriod =
    /\b(today|tomorrow|tonight|this weekend|the weekend|weekend|monday|tuesday|wednesday|thursday|friday|saturday|sunday)\b/i.test(normalisedValue);

  if (kind === "weather" && asksTemperature && !alreadyHasForecastPeriod) {
    const priorDayEntry = conversation.find((entry) =>
      /\b(today|tomorrow|tonight|this weekend|the weekend|weekend|monday|tuesday|wednesday|thursday|friday|saturday|sunday)\b/i.test(String(entry.question || ""))
    );
    const priorDayMatch = String(priorDayEntry?.question || "").match(
      /\b(today|tomorrow|tonight|this weekend|the weekend|weekend|monday|tuesday|wednesday|thursday|friday|saturday|sunday)\b/i
    );

    if (priorDayMatch) {
      const priorDay = priorDayMatch[1].toLowerCase();
      const dayPhrase = priorDay === "this weekend" || priorDay === "the weekend"
        ? "this weekend"
        : priorDay;
      requestQuestion = value.replace(/[?.!]*$/, "") + " on " + dayPhrase + "?";
    }
  }

  if (dayFollowUpAfterTime) {
    const dayMatch = value.match(/\b(today|tomorrow|tonight|monday|tuesday|wednesday|thursday|friday|saturday|sunday)\b/i);
    if (dayMatch) {
      requestQuestion = "What will the weather be like on " + dayMatch[1].toLowerCase() + "?";
    }
  }

  return {
    kind,
    location,
    question: requestQuestion,
    asksRainLikelihood,
  };
}
function normalise(value) {
  return String(value || "").trim().toLowerCase();
}

function formatCurrency(amount) {
  return new Intl.NumberFormat("en-AU", { style: "currency", currency: "AUD" }).format(Number(amount) || 0);
}

function getClientName(person) {
  return person?.name || "Unnamed person";
}

function getJobTitle(job) {
  return job?.title || "Untitled job";
}

function getUpcomingAppointments(appointments) {
  const now = new Date();
  return appointments
    .filter((appointment) => {
      if (!appointment?.date) return false;
      const value = new Date(appointment.date + "T" + (appointment.time || "23:59"));
      return !Number.isNaN(value.getTime()) && value >= now;
    })
    .sort((a, b) => (a.date + "T" + (a.time || "")).localeCompare(b.date + "T" + (b.time || "")));
}

function renderAnswer(text) {
  return String(text || "").split("\n").map((line, index) => {
    const trimmed = line.trim();
    const bullet = /^[-*]\s+/.test(trimmed);
    const content = bullet ? trimmed.replace(/^[-*]\s+/, "") : line;
    const parts = content.split(/(\*\*[^*]+\*\*)/g);

    return (
      <div key={index} style={bullet ? bulletLineStyle : answerLineStyle}>
        {bullet && <span style={bulletMarkerStyle}>•</span>}
        <span>
          {parts.map((part, partIndex) =>
            part.startsWith("**") && part.endsWith("**")
              ? <strong key={partIndex}>{part.slice(2, -2)}</strong>
              : <span key={partIndex}>{part}</span>
          )}
        </span>
      </div>
    );
  });
}

function getProposedProductionActions(context) {
  const jobs = context?.intelligence?.workload?.jobs || [];
  const records = context?.productionRecords || [];
  const proposals = [];

  for (const job of jobs) {
    const record = records.find((item) => String(item.jobId) === String(job.jobId));
    if (!record) continue;

    if (job.stage === "Not started") {
      proposals.push({
        key: "start-production-" + job.jobId,
        type: "production-stage",
        jobId: job.jobId,
        title: "Start production",
        detail: job.title + " is not started. Buddi can move it to In production.",
        nextStage: "In production",
        urgency: job.dueDays !== null && job.dueDays < 0 ? "overdue" : job.dueDays === 0 ? "due-today" : job.pressure === "Overloaded" || job.pressure === "Heavy" ? "high" : "normal",
      });
    }

    const incompleteTask = (record.tasks || []).find((task) => !task.complete && String(task.title || "").trim());

    if (incompleteTask && (job.pressure === "Overloaded" || job.pressure === "Heavy" || job.dueDays !== null && job.dueDays <= 0)) {
      proposals.push({
        key: "complete-task-" + job.jobId + "-" + String(incompleteTask.id),
        type: "production-task",
        jobId: job.jobId,
        taskId: String(incompleteTask.id),
        taskTitle: String(incompleteTask.title).trim(),
        title: "Mark task complete",
        detail: job.title + " has an outstanding task: " + String(incompleteTask.title).trim() + ".",
        urgency: job.dueDays !== null && job.dueDays < 0 ? "overdue" : job.dueDays === 0 ? "due-today" : job.pressure === "Overloaded" || job.pressure === "Heavy" ? "high" : "normal",
      });
    }

    if (job.stage === "Ready" && job.remainingTasks === 0) {
      proposals.push({
        key: "complete-production-" + job.jobId,
        type: "production-stage",
        jobId: job.jobId,
        title: "Mark production complete",
        detail: job.title + " is Ready with all production tasks complete.",
        nextStage: "Complete",
        urgency: "normal",
      });
    }

    if (proposals.length >= 2) break;
  }

  return proposals;
}

function getSuggestedActions(question, context, handlers) {
  const value = String(question || "").trim().toLowerCase();
  const items = context?.dashboardAttention?.items || [];
  const actions = [];

  const add = (key, label, onClick) => {
    if (!onClick || actions.some((action) => action.key === key)) return;
    actions.push({ key, label, onClick });
  };

  if (
    value.includes("attention") ||
    value.includes("urgent") ||
    value.includes("today") ||
    value.includes("focus") ||
    value.includes("next")
  ) {
    const priorityItems = context?.intelligence?.priorityItemsTop || [];
    for (const item of priorityItems) {
      if (item.actionKey === "finance") add("finance", "Review payments →", handlers.onFinance);
      if (item.actionKey === "calendar") add("calendar", "Open today's calendar →", handlers.onCalendar);
      if (item.actionKey === "jobs") add("jobs", "Review jobs →", handlers.onJobs);
      if (item.actionKey === "production") add("production", "Open production →", handlers.onProduction);
      if (actions.length >= 4) break;
    }
  }

  if (value.includes("owe") || value.includes("invoice") || value.includes("payment") || value.includes("money")) add("finance", "Open finance →", handlers.onFinance);
  if (value.includes("coming up") || value.includes("calendar") || value.includes("appointment") || value.includes("booking")) add("calendar", "Open calendar →", handlers.onCalendar);
  if (value.includes("job") || value.includes("work") || value.includes("in progress") || value.includes("waiting")) add("jobs", "Open jobs →", handlers.onJobs);
  if (
    value.includes("production") ||
    value.includes("ready") ||
    value.includes("workload") ||
    value.includes("pressure") ||
    value.includes("capacity") ||
    value.includes("tasks remaining")
  ) add("production", "Open production →", handlers.onProduction);

  return actions.slice(0, 4);
}

function getLocalDateKey(date = new Date()) {
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, "0");
  const day = String(date.getDate()).padStart(2, "0");
  return year + "-" + month + "-" + day;
}

function parseNaturalDate(value) {
  const text = normalise(value);
  if (!text) return "";

  const today = new Date();

  if (text === "today") return getLocalDateKey(today);

  if (text === "tomorrow") {
    const date = new Date(today);
    date.setDate(date.getDate() + 1);
    return getLocalDateKey(date);
  }

  const weekdayMatch = text.match(/^(?:next\s+)?(monday|tuesday|wednesday|thursday|friday|saturday|sunday)$/i);
  if (weekdayMatch) {
    const weekdays = ["sunday", "monday", "tuesday", "wednesday", "thursday", "friday", "saturday"];
    const target = weekdays.indexOf(weekdayMatch[1].toLowerCase());
    const current = today.getDay();
    let offset = (target - current + 7) % 7;
    if (offset === 0 || /^next\s+/i.test(text)) offset += 7;
    const date = new Date(today);
    date.setDate(date.getDate() + offset);
    return getLocalDateKey(date);
  }

  const numericMatch = text.match(/^(\d{1,2})[\/.-](\d{1,2})(?:[\/.-](\d{2,4}))?$/);
  if (numericMatch) {
    const day = Number(numericMatch[1]);
    const month = Number(numericMatch[2]) - 1;
    let year = numericMatch[3] ? Number(numericMatch[3]) : today.getFullYear();
    if (year < 100) year += 2000;
    const date = new Date(year, month, day);
    if (date.getFullYear() === year && date.getMonth() === month && date.getDate() === day) {
      return getLocalDateKey(date);
    }
  }

  const monthMatch = text.match(/^(\d{1,2})\s+(january|february|march|april|may|june|july|august|september|october|november|december)(?:\s+(\d{4}))?$/i);
  if (monthMatch) {
    const months = ["january", "february", "march", "april", "may", "june", "july", "august", "september", "october", "november", "december"];
    const day = Number(monthMatch[1]);
    const month = months.indexOf(monthMatch[2].toLowerCase());
    let year = monthMatch[3] ? Number(monthMatch[3]) : today.getFullYear();
    let date = new Date(year, month, day);

    if (!monthMatch[3] && date < new Date(today.getFullYear(), today.getMonth(), today.getDate())) {
      year += 1;
      date = new Date(year, month, day);
    }

    if (date.getFullYear() === year && date.getMonth() === month && date.getDate() === day) {
      return getLocalDateKey(date);
    }
  }

  return "";
}

function parseNaturalPrice(value) {
  const match = String(value || "").match(/(?:\$\s*|(?:price|priced|cost)(?:\s+(?:is|of|at))?\s*\$?\s*)(\d[\d,]*(?:\.\d+)?)\s*(k)?/i);
  if (!match) return "";

  let amount = Number(match[1].replace(/,/g, ""));
  if (!Number.isFinite(amount)) return "";
  if (match[2]) amount *= 1000;

  return String(Math.round(amount * 100) / 100);
}

function getPersonName(person) {
  return person?.name || [person?.firstName, person?.lastName].filter(Boolean).join(" ") || "Unnamed person";
}

function findPersonMatch(people, requestedName) {
  const target = normalise(requestedName);
  if (!target) return null;
  const exact = people.filter((person) => normalise(getPersonName(person)) === target);
  if (exact.length === 1) return exact[0];
  const partial = people.filter((person) => {
    const name = normalise(getPersonName(person));
    return name.startsWith(target + " ") || target.startsWith(name + " ");
  });
  return partial.length === 1 ? partial[0] : null;
}

function titleCaseJobTitle(value) {
  return String(value || "")
    .trim()
    .replace(/\s+/g, " ")
    .replace(/(^|[\s-])([A-Za-zÀ-ÖØ-öø-ÿ])/g, (_, prefix, letter) => prefix + letter.toUpperCase())
    .replace(/([A-Za-zÀ-ÖØ-öø-ÿ])([A-ZÀ-ÖØ-öø-ÿ]+)/g, (_, first, rest) => first + rest.toLowerCase());
}

function parseNaturalTime(value) {
  const raw = String(value || "").trim().toLowerCase().replace(/\s+/g, "");
  const match = raw.match(/^(\d{1,2})(?::(\d{2}))?(am|pm)$/);
  if (match) {
    let hour = Number(match[1]);
    const minute = Number(match[2] || 0);
    if (hour < 1 || hour > 12 || minute > 59) return "";
    if (match[3] === "am" && hour === 12) hour = 0;
    if (match[3] === "pm" && hour !== 12) hour += 12;
    return String(hour).padStart(2, "0") + ":" + String(minute).padStart(2, "0");
  }

  const twentyFour = raw.match(/^(\d{1,2}):(\d{2})$/);
  if (twentyFour) {
    const hour = Number(twentyFour[1]);
    const minute = Number(twentyFour[2]);
    if (hour > 23 || minute > 59) return "";
    return String(hour).padStart(2, "0") + ":" + String(minute).padStart(2, "0");
  }

  return "";
}

function parseNaturalInvoiceRequest(rawQuestion, people) {
  const value = String(rawQuestion || "").trim();
  const issueDate = getLocalDateKey();
  const defaultDue = new Date();
  defaultDue.setDate(defaultDue.getDate() + 7);

  const draft = {
    personId: "",
    requestedPersonName: "",
    description: "",
    amount: "",
    issueDate,
    dueDate: getLocalDateKey(defaultDue),
  };

  let remainder = valueForParsing
    .replace(/^(?:please\s+)?(?:create|make|raise|add|generate)\s+(?:an?\s+)?invoice\b[,:]?\s*/i, "")
    .trim();

  const amountMatch = remainder.match(/(?:\$\s*)?(\d{1,3}(?:,\d{3})*(?:\.\d{1,2})?|\d+(?:\.\d{1,2})?|\d+(?:\.\d+)?k)\b/i);
  if (amountMatch) {
    draft.amount = parseNaturalPrice(amountMatch[0]);
    remainder = remainder.replace(amountMatch[0], " ");
  }

  const dueMatch = remainder.match(/\b(?:due|payable|by)\s+(today|tomorrow|(?:next\s+)?(?:monday|tuesday|wednesday|thursday|friday|saturday|sunday)|\d{1,2}[\/.-]\d{1,2}(?:[\/.-]\d{2,4})?|\d{1,2}\s+(?:january|february|march|april|may|june|july|august|september|october|november|december)(?:\s+\d{4})?)\b/i);
  if (dueMatch) {
    draft.dueDate = parseNaturalDate(dueMatch[1]) || draft.dueDate;
    remainder = remainder.replace(dueMatch[0], " ");
  }

  const lowerRemainder = remainder.toLowerCase();
  const person = people.find((item) => {
    const name = getPersonName(item).trim().toLowerCase();
    return name && lowerRemainder.includes(name);
  });

  if (person) {
    draft.personId = person.id;
    draft.requestedPersonName = getPersonName(person);
    const nameLower = draft.requestedPersonName.trim().toLowerCase();
    const personIndex = lowerRemainder.indexOf(nameLower);
    remainder = remainder.slice(0, personIndex) + " " + remainder.slice(personIndex + nameLower.length);
  } else {
    const personMatch = remainder.match(/\b(?:for|from|to)\s+([^,;]+?)(?=\s+for\s+|\s+(?:due|by|payable)\b|[,;]|$)/i);
    if (personMatch) {
      draft.requestedPersonName = personMatch[1].trim();
      const matched = findPersonMatch(people, draft.requestedPersonName);
      if (matched) draft.personId = matched.id;
      remainder = remainder.replace(personMatch[0], " ");
    }
  }

  draft.description = remainder
    .replace(/^\s*(?:for|from|to)\s+/i, "")
    .replace(/\b(?:invoice|please|create|make|raise|generate)\b/gi, "")
    .replace(/\s+/g, " ")
    .trim()
    .replace(/^[,;:.-]+\s*/g, "")
    .replace(/\s*[,;:.-]+$/g, "")
    .replace(/[,;:\s]+$/g, "")
    .trim();

  if (!draft.description) draft.description = "Invoice";

  return draft;
}

function parseNaturalPaymentRequest(rawQuestion, people) {
  const value = String(rawQuestion || "").trim();
  const normalizedValue = value.replace(
    /^(?:please\s+)?(?:a\s+)?payment\s+received\s+from\s+(.+?)\s+of\s+((?:\$\s*)?[\d,.]+(?:k)?)(?:\s+(.*))?$/i,
    (_, personName, amount, trailing) =>
      "record a " + amount + " payment from " + personName + (trailing ? " " + trailing : "")
  );
  const normalizedValueWithoutReceived = normalizedValue.replace(
    /^(?:please\s+)?(?:a\s+)?payment\s+received\s+from\s+(.+?)\s+((?:\$\s*)?[\d,.]+(?:k)?)(?:\s+(.*))?$/i,
    (_, personName, amount, trailing) =>
      "record a " + amount + " payment from " + personName + (trailing ? " " + trailing : "")
  );
  const valueForParsing = normalizedValueWithoutReceived;
  const draft = {
    amount: "",
    date: getLocalDateKey(),
    method: "Other",
    personId: "",
    requestedPersonName: "",
    description: "Payment",
    invoiceId: "",
  };

  let remainder = value
    .replace(/^(?:please\s+)?(?:record|take|add|log)\s+(?:a\s+)((?:\$\s*)?[\d,.]+(?:k)?)\s+(?:payment|deposit)\b[,:]?\s*/i, "$1 ")
    .replace(/^(?:please\s+)?(?:record|take|add|log)\s+(?:a\s+)?(?:payment|deposit)\b[,:]?\s*/i, "")
    .trim();

  const amountMatch = remainder.match(/(?:\$\s*)?(\d{1,3}(?:,\d{3})*(?:\.\d{1,2})?|\d+(?:\.\d{1,2})?|\d+(?:\.\d+)?k)\b/i);
  if (amountMatch) {
    draft.amount = parseNaturalPrice(amountMatch[0]);
    remainder = remainder.replace(amountMatch[0], " ");
  }

  const dateMatch = remainder.match(/\b(?:on\s+|for\s+)?(today|yesterday|tomorrow|(?:next\s+)?(?:monday|tuesday|wednesday|thursday|friday|saturday|sunday)|\d{1,2}[\/.-]\d{1,2}(?:[\/.-]\d{2,4})?|\d{1,2}\s+(?:january|february|march|april|may|june|july|august|september|october|november|december)(?:\s+\d{4})?)\b/i);
  if (dateMatch) {
    const parsed = dateMatch[1].toLowerCase() === "yesterday"
      ? getLocalDateKey(new Date(Date.now() - 86400000))
      : parseNaturalDate(dateMatch[1]);
    draft.date = parsed || draft.date;
    remainder = remainder.replace(dateMatch[0], " ");
  }

  const methodMatch = remainder.match(/\b(?:via|by|method)\s+(cash|card|eftpos|bank\s+transfer|transfer|direct\s+debit|other)\b/i);
  if (methodMatch) {
    draft.method = methodMatch[1].replace(/\b\w/g, (letter) => letter.toUpperCase());
    remainder = remainder.replace(methodMatch[0], " ");
  }

  const personMatch = remainder.match(/\b(?:from|for|by)\s+([^,;]+?)(?=\s+(?:for|on|via|by|method)\b|[,;]|$)/i);
  if (personMatch) {
    const requestedPersonName = personMatch[1].trim();
    draft.requestedPersonName = requestedPersonName;
    const person = findPersonMatch(people, requestedPersonName);
    if (person) draft.personId = person.id;
    remainder = remainder.replace(personMatch[0], " ");
  }

  draft.description = remainder
    .replace(/\b(?:payment|deposit)\b/gi, "")
    .replace(/^\s*(?:for|from|by|on|via)\s+/i, "")
    .replace(/\s+/g, " ")
    .trim()
    .replace(/^[,;:.-]+\s*/g, "")
    .replace(/\s*[,;:.-]+$/g, "")
    .trim() || "Payment";

  return draft;
}

function formatFinanceCurrency(value) {
  return new Intl.NumberFormat("en-AU", {
    style: "currency",
    currency: "AUD",
    maximumFractionDigits: 2,
  }).format(Number(value || 0));
}

function getFinanceIntelligence(rawQuestion, invoices, people) {
  const value = String(rawQuestion || "").trim().toLowerCase();

  // Only handle questions that clearly concern finance. In particular,
  // "overdue" or "late" on its own must not divert production, job, or
  // appointment questions away from the subscriber Buddi AI endpoint.
  const hasFinanceContext =
    /\b(?:invoice|invoices|payment|payments|deposit|deposits|money|owe|owing|outstanding|balance|balances|receivable|paid|unpaid)\b/.test(value);

  if (!hasFinanceContext) return null;

  const today = getLocalDateKey();
  const outstanding = invoices.filter((invoice) => Number(invoice.balance || 0) > 0);
  const overdue = outstanding.filter((invoice) => invoice.dueDate && invoice.dueDate < today);

  const namedPerson = people.find((person) => {
    const name = getPersonName(person).trim().toLowerCase();
    return name && value.includes(name);
  });

  if (/\b(?:who|which clients?|customers?)\b.*\b(?:owe|owing)\b|\b(?:who|which clients?)\b.*\b(?:money|outstanding)\b/.test(value)) {
    if (!outstanding.length) {
      return "No invoices currently have an outstanding balance.";
    }

    const grouped = new Map();
    outstanding.forEach((invoice) => {
      const name = invoice.personName || "Unassigned";
      grouped.set(name, (grouped.get(name) || 0) + Number(invoice.balance || 0));
    });

    const rows = [...grouped.entries()].sort((a, b) => b[1] - a[1]);
    const total = rows.reduce((sum, [, amount]) => sum + amount, 0);
    return [
      "There is " + formatFinanceCurrency(total) + " currently outstanding across " + rows.length + " client" + (rows.length === 1 ? "" : "s") + ".",
      "",
      ...rows.map(([name, amount]) => "• " + name + " — " + formatFinanceCurrency(amount)),
    ].join("\n");
  }

  if (namedPerson && /\b(?:owe|owing|outstanding|balance|due)\b/.test(value)) {
    const personInvoices = outstanding.filter(
      (invoice) => String(invoice.personId) === String(namedPerson.id)
    );
    const total = personInvoices.reduce((sum, invoice) => sum + Number(invoice.balance || 0), 0);

    if (!personInvoices.length) {
      return namedPerson.name + " has no outstanding invoice balance.";
    }

    return [
      namedPerson.name + " currently owes " + formatFinanceCurrency(total) + ".",
      "",
      ...personInvoices.map((invoice) =>
        "• " + invoice.number +
        (invoice.description ? " — " + invoice.description : "") +
        " — " + formatFinanceCurrency(invoice.balance) +
        " due " + invoice.dueDate
      ),
    ].join("\n");
  }

  if (/\b(?:overdue|late)\b/.test(value)) {
    if (!overdue.length) return "There are no overdue invoices with an outstanding balance.";

    const total = overdue.reduce((sum, invoice) => sum + Number(invoice.balance || 0), 0);
    return [
      overdue.length + " overdue invoice" + (overdue.length === 1 ? "" : "s") +
        " totalling " + formatFinanceCurrency(total) + ":",
      "",
      ...overdue.map((invoice) =>
        "• " + invoice.personName +
        (invoice.description ? " — " + invoice.description : "") +
        " — " + formatFinanceCurrency(invoice.balance) +
        " (due " + invoice.dueDate + ")"
      ),
    ].join("\n");
  }

  if (/\b(?:outstanding|unpaid|unpaid invoices?|balances?)\b/.test(value)) {
    const total = outstanding.reduce((sum, invoice) => sum + Number(invoice.balance || 0), 0);
    return outstanding.length
      ? "There is " + formatFinanceCurrency(total) + " outstanding across " + outstanding.length + " invoice" + (outstanding.length === 1 ? "" : "s") + "."
      : "There are no outstanding invoice balances.";
  }

  return null;
}

function autoMatchPaymentInvoice(draft, invoices) {
  if (!draft?.personId || !Array.isArray(invoices)) return draft;

  const outstanding = invoices.filter(
    (invoice) =>
      String(invoice.personId) === String(draft.personId) &&
      Number(invoice.balance || 0) > 0
  );

  if (outstanding.length === 0) return draft;
  if (outstanding.length === 1) return { ...draft, invoiceId: outstanding[0].id };

  const description = String(draft.description || "").trim().toLowerCase();
  if (!description || description === "payment") return draft;

  const matching = outstanding.filter((invoice) => {
    const invoiceDescription = String(invoice.description || "").trim().toLowerCase();
    return invoiceDescription && (
      invoiceDescription.includes(description) ||
      description.includes(invoiceDescription)
    );
  });

  return matching.length === 1
    ? { ...draft, invoiceId: matching[0].id }
    : draft;
}

function parseNaturalAppointmentRequest(rawQuestion, people, jobs = []) {
  const value = String(rawQuestion || "").trim();
  const draft = {
    title: "",
    date: "",
    time: "",
    personId: "",
    requestedPersonName: "",
    jobId: "",
    duration: "60",
    status: "Booked",
    notes: "",
  };

  let remainder = value
    .replace(/^(?:please\s+)?(?:book|schedule|arrange|create|add)\s+(?:an?\s+)?(?:appointment\b)?[,:]?\s*/i, "")
    .trim();

  const timeMatch = remainder.match(/\bat\s+(\d{1,2}(?::\d{2})?\s*(?:am|pm)|\d{1,2}:\d{2})\b/i);
  if (timeMatch) {
    draft.time = parseNaturalTime(timeMatch[1]);
    remainder = remainder.replace(timeMatch[0], " ");
  }

  const dateMatch = remainder.match(/\b(?:on\s+|for\s+)?(today|tomorrow|(?:next\s+)?(?:monday|tuesday|wednesday|thursday|friday|saturday|sunday)|\d{1,2}[\/.-]\d{1,2}(?:[\/.-]\d{2,4})?|\d{1,2}\s+(?:january|february|march|april|may|june|july|august|september|october|november|december)(?:\s+\d{4})?)\b/i);
  if (dateMatch) {
    draft.date = parseNaturalDate(dateMatch[1]);
    remainder = remainder.replace(dateMatch[0], " ");
  }

  const durationMatch = remainder.match(/\b(?:for|lasting)\s+(\d{1,3})\s*(minutes?|mins?|hours?|hrs?)\b/i);
  if (durationMatch) {
    const amount = Number(durationMatch[1]);
    draft.duration = /hour/i.test(durationMatch[2]) ? String(amount * 60) : String(amount);
    remainder = remainder.replace(durationMatch[0], " ");
  }

  const statusMatch = remainder.match(/\bstatus\s+(booked|confirmed|pending|cancelled)\b/i);
  if (statusMatch) {
    draft.status = statusMatch[1].replace(/^./, (letter) => letter.toUpperCase());
    remainder = remainder.replace(statusMatch[0], " ");
  }

  let personMatch = remainder.match(/^(?:for\s+)?([A-Za-z][A-Za-z.'-]*(?:\s+[A-Za-z][A-Za-z.'-]*){0,4})\s+in\s+for\s+/i);
  if (personMatch) {
    const requestedPersonName = personMatch[1].trim();
    draft.requestedPersonName = requestedPersonName;
    const person = findPersonMatch(people, requestedPersonName);
    if (person) draft.personId = person.id;
    remainder = remainder.replace(personMatch[0], "");
  } else {
    personMatch = remainder.match(/\b(?:for|with)\s+([^,;]+?)(?=\s+(?:for|on|at|in)\b|[,;]|$)/i);
    if (personMatch) {
      const requestedPersonName = personMatch[1].trim();
      draft.requestedPersonName = requestedPersonName;
      const person = findPersonMatch(people, requestedPersonName);
      if (person) draft.personId = person.id;
      remainder = remainder.replace(personMatch[0], " ");
    }
  }

  draft.title = remainder
    .replace(/^for\s+/i, "")
    .replace(/^a\s+/i, "")
    .replace(/^an\s+/i, "")
    .replace(/^the\s+/i, "")
    .replace(/\b(?:appointment|in|for|on|at|with)\s*$/i, "")
    .replace(/\s+/g, " ")
    .trim()
    .replace(/^[,;:.-]+\s*/g, "")
    .replace(/\s*[,;:.-]+$/g, "")
    .replace(/[,;:\s]+$/g, "")
    .trim();

  draft.title = titleCaseJobTitle(draft.title);

  if (draft.personId) {
    const personJobs = jobs.filter((job) => String(job.personId) === String(draft.personId));
    if (personJobs.length === 1) draft.jobId = personJobs[0].id;
  }

  return draft;
}


function parseNaturalJobRequest(rawQuestion, people) {
  const value = String(rawQuestion || "").trim();
  const draft = { title: "", personId: "", requestedPersonName: "", status: "New", dueDate: "", price: "" };
  let remainder = value
    .replace(/^(?:please\s+)?(?:create|add|new)\s+(?:a\s+|an\s+)?(?:new\s+)?job\b[,:]?\s*/i, "")
    .trim();

  const dateMatch = remainder.match(/\b(?:due|by|on)\s+(today|tomorrow|(?:next\s+)?(?:monday|tuesday|wednesday|thursday|friday|saturday|sunday)|\d{1,2}[\/.-]\d{1,2}(?:[\/.-]\d{2,4})?|\d{1,2}\s+(?:january|february|march|april|may|june|july|august|september|october|november|december)(?:\s+\d{4})?)/i);
  if (dateMatch) {
    draft.dueDate = parseNaturalDate(dateMatch[1]);
    remainder = remainder.replace(dateMatch[0], " ");
  }

  const priceMatch = remainder.match(/(?:\$\s*\d[\d,]*(?:\.\d+)?\s*k?|\b(?:price|priced|cost)(?:\s+(?:is|of|at))?\s*\$?\s*\d[\d,]*(?:\.\d+)?\s*k?)/i);
  if (priceMatch) {
    draft.price = parseNaturalPrice(priceMatch[0]);
    remainder = remainder.replace(priceMatch[0], " ");
  }

  const personMatch = remainder.match(/\bfor\s+([^,;]+?)(?=\s+(?:for|with|as|status)\b|[,;]|$)/i);
  if (personMatch) {
    const requestedPersonName = personMatch[1].trim();
    const person = findPersonMatch(people, requestedPersonName);
    draft.requestedPersonName = requestedPersonName;

    if (person) {
      draft.personId = person.id;
    }

    remainder = remainder.replace(personMatch[0], " ");
  }

  const statusMatch = remainder.match(/\b(?:status|stage)\s+(new|in\s+progress|waiting|complete)\b/i);
  if (statusMatch) {
    const statusMap = { new: "New", "in progress": "In progress", waiting: "Waiting", complete: "Complete" };
    draft.status = statusMap[statusMatch[1].toLowerCase()] || "New";
    remainder = remainder.replace(statusMatch[0], " ");
  }

  draft.title = remainder
    .replace(/\b(?:due|by|on|for|with|as)\s*$/i, "")
    .replace(/\s+/g, " ")
    .trim()
    .replace(/^[,;:.-]+\s*/g, "")
    .replace(/\s*[,;:.-]+$/g, "")
    .replace(/\s*[,;]\s*[,;]+/g, ", ")
    .replace(/[,;:\s]+$/g, "")
    .trim();

  draft.title = titleCaseJobTitle(draft.title);

  return draft;
}

function ThinkingIndicator() {
  return (
    <div style={thinkingStyle} role="status" aria-live="polite">
      <strong>Buddi is thinking</strong>
      <span style={thinkingDotsStyle} aria-hidden="true">
        <i style={{ ...thinkingDotStyle, animationDelay: "0s" }} />
        <i style={{ ...thinkingDotStyle, animationDelay: "0.14s" }} />
        <i style={{ ...thinkingDotStyle, animationDelay: "0.28s" }} />
      </span>
    </div>
  );
}

export default function BizziBuddiAccountBuddi({ account, people, jobs, appointments, invoices, automationEvents, productionRecords, initialPrompt = "", onFinance, onCalendar, onJobs, onProduction, onSaveProduction, onAddJob, onAddPerson, onAddAppointment, onRecordPayment, onCreateInvoice, onBack }) {
  const questionInputRef = useRef(null);
  const recognitionRef = useRef(null);
  const lastSpokenAnswerRef = useRef("");
  const continuousConversationRef = useRef(false);
  const restartRecognitionTimerRef = useRef(null);
  const pendingVoiceTranscriptRef = useRef("");
  const [question, setQuestion] = useState("");
  const [voiceSupported, setVoiceSupported] = useState(false);
  const [isListening, setIsListening] = useState(false);
  const [speakResponses, setSpeakResponses] = useState(false);
  const [continuousConversation, setContinuousConversation] = useState(false);
  const [drivingMode, setDrivingMode] = useState(false);
  const previousSpeakResponsesRef = useRef(false);
  const [voiceMessage, setVoiceMessage] = useState("");
  const [suggestionsOpen, setSuggestionsOpen] = useState(false);
  const [conversation, setConversation] = useState([]);
  const [isLoading, setIsLoading] = useState(false);
  const [actionBusy, setActionBusy] = useState("");
  const [actionMessage, setActionMessage] = useState("");
  const [jobDraft, setJobDraft] = useState(null);
  const [appointmentDraft, setAppointmentDraft] = useState(null);
  const [paymentDraft, setPaymentDraft] = useState(null);
  const [invoiceDraft, setInvoiceDraft] = useState(null);
  const [newClientDraft, setNewClientDraft] = useState(null);
  const [jobSaving, setJobSaving] = useState(false);
  const [jobMessage, setJobMessage] = useState("");

  useEffect(() => {
    const SpeechRecognition =
      typeof window !== "undefined" &&
      (window.SpeechRecognition || window.webkitSpeechRecognition);
    setVoiceSupported(Boolean(SpeechRecognition));
  }, []);

  function startVoiceRecognition() {
    const SpeechRecognition =
      typeof window !== "undefined" &&
      (window.SpeechRecognition || window.webkitSpeechRecognition);

    if (!SpeechRecognition) {
      setVoiceMessage("Voice input is not supported by this browser. Try the latest Chrome or Edge.");
      setContinuousConversation(false);
      continuousConversationRef.current = false;
      return;
    }

    if (recognitionRef.current) return;

    const recognition = new SpeechRecognition();
    recognition.lang = "en-AU";
    recognition.interimResults = true;
    recognition.continuous = false;
    recognitionRef.current = recognition;
    let finalTranscript = "";

    recognition.onstart = () => {
      setIsListening(true);
      setVoiceMessage(
        continuousConversationRef.current
          ? "Continuous conversation is on. I'm listening…"
          : "Listening… speak naturally, then pause."
      );
    };

    recognition.onresult = (event) => {
      let interimTranscript = "";
      for (let index = event.resultIndex; index < event.results.length; index += 1) {
        const transcript = event.results[index][0]?.transcript || "";
        if (event.results[index].isFinal) finalTranscript += transcript;
        else interimTranscript += transcript;
      }
      setQuestion((finalTranscript + " " + interimTranscript).trim());
    };

    recognition.onerror = (event) => {
      setIsListening(false);
      if (event.error === "not-allowed" || event.error === "service-not-allowed") {
        continuousConversationRef.current = false;
        setContinuousConversation(false);
        setVoiceMessage("Microphone access was blocked. Allow microphone access in your browser settings.");
      } else {
        setVoiceMessage("I couldn't hear that clearly. Please try again.");
      }
    };

    recognition.onend = () => {
      if (recognitionRef.current === recognition) recognitionRef.current = null;
      setIsListening(false);

      const transcript = finalTranscript.trim();
      if (transcript) {
        setQuestion("");
        setVoiceMessage("Sending your question to Buddi…");
        askBuddi(transcript);
      } else if (continuousConversationRef.current) {
        setVoiceMessage("I didn't catch that. I'll listen again in a moment…");
        restartRecognitionTimerRef.current = window.setTimeout(() => {
          restartRecognitionTimerRef.current = null;
          if (continuousConversationRef.current && !recognitionRef.current) {
            startVoiceRecognition();
          }
        }, 900);
      } else {
        setVoiceMessage((current) =>
          current === "Listening… speak naturally, then pause."
            ? "I didn't catch that. Tap the microphone and try again."
            : current
        );
      }
    };

    try {
      recognition.start();
    } catch {
      recognitionRef.current = null;
      setIsListening(false);
      setVoiceMessage("The microphone couldn't start. Please try again.");
    }
  }

  useEffect(() => {
    if (!speakResponses || !conversation.length || typeof window === "undefined" || !window.speechSynthesis) return;

    const latest = conversation[0];
    const answer = String(latest?.answer || "").trim();
    const key = String(latest?.question || "") + "::" + answer;
    if (!answer || key === lastSpokenAnswerRef.current) return;

    lastSpokenAnswerRef.current = key;
    window.speechSynthesis.cancel();

    const utterance = new SpeechSynthesisUtterance(answer.replace(/[*#•]/g, " "));
    utterance.lang = "en-AU";
    utterance.rate = 1;

    utterance.onstart = () => {
      setVoiceMessage("Buddi is speaking…");
    };

    utterance.onend = () => {
      if (continuousConversationRef.current) {
        setVoiceMessage("Buddi has finished. Listening again…");
        restartRecognitionTimerRef.current = window.setTimeout(() => {
          restartRecognitionTimerRef.current = null;
          if (continuousConversationRef.current && !recognitionRef.current) {
            startVoiceRecognition();
          }
        }, 500);
      } else {
        setVoiceMessage((current) => current === "Buddi is speaking…" ? "" : current);
      }
    };

    utterance.onerror = () => {
      if (continuousConversationRef.current) {
        setVoiceMessage("Spoken playback stopped. Listening again…");
        restartRecognitionTimerRef.current = window.setTimeout(() => {
          restartRecognitionTimerRef.current = null;
          if (continuousConversationRef.current && !recognitionRef.current) {
            startVoiceRecognition();
          }
        }, 700);
      }
    };

    window.speechSynthesis.speak(utterance);
  }, [conversation, speakResponses]);

  useEffect(() => () => {
    continuousConversationRef.current = false;
    if (restartRecognitionTimerRef.current) {
      window.clearTimeout(restartRecognitionTimerRef.current);
    }
    recognitionRef.current?.stop?.();
    if (typeof window !== "undefined" && window.speechSynthesis) {
      window.speechSynthesis.cancel();
    }
  }, []);

  function toggleVoiceInput() {
    if (isListening) {
      recognitionRef.current?.stop?.();
      return;
    }

    // Pressing the microphone while Buddi is speaking stops playback
    // and gives the user the floor.
    if (typeof window !== "undefined" && window.speechSynthesis) {
      window.speechSynthesis.cancel();
    }
    if (restartRecognitionTimerRef.current) {
      window.clearTimeout(restartRecognitionTimerRef.current);
      restartRecognitionTimerRef.current = null;
    }
    setSpeakResponses(true);
    startVoiceRecognition();
  }

  function toggleDrivingMode() {
    if (drivingMode) {
      setDrivingMode(false);
      continuousConversationRef.current = false;
      setContinuousConversation(false);

      if (restartRecognitionTimerRef.current) {
        window.clearTimeout(restartRecognitionTimerRef.current);
        restartRecognitionTimerRef.current = null;
      }

      recognitionRef.current?.stop?.();

      if (typeof window !== "undefined" && window.speechSynthesis) {
        window.speechSynthesis.cancel();
      }

      setSpeakResponses(previousSpeakResponsesRef.current);
      setVoiceMessage("Driving Mode ended.");
      return;
    }

    if (!voiceSupported) {
      setVoiceMessage("Voice input is not supported by this browser. Try the latest Chrome or Edge.");
      return;
    }

    previousSpeakResponsesRef.current = speakResponses;
    const latestEntry = conversation[0];
    if (latestEntry) {
      lastSpokenAnswerRef.current =
        String(latestEntry.question || "") + "::" + String(latestEntry.answer || "").trim();
    }
    setDrivingMode(true);
    setSpeakResponses(true);
    continuousConversationRef.current = true;
    setContinuousConversation(true);
    setVoiceMessage("Driving Mode is starting. Buddi is listening.");

    if (restartRecognitionTimerRef.current) {
      window.clearTimeout(restartRecognitionTimerRef.current);
      restartRecognitionTimerRef.current = null;
    }

    if (typeof window !== "undefined" && window.speechSynthesis) {
      window.speechSynthesis.cancel();
    }

    if (!recognitionRef.current) {
      startVoiceRecognition();
    }
  }

  function toggleContinuousConversation() {
    const nextEnabled = !continuousConversationRef.current;
    continuousConversationRef.current = nextEnabled;
    setContinuousConversation(nextEnabled);

    if (restartRecognitionTimerRef.current) {
      window.clearTimeout(restartRecognitionTimerRef.current);
      restartRecognitionTimerRef.current = null;
    }

    if (!nextEnabled) {
      recognitionRef.current?.stop?.();
      if (typeof window !== "undefined" && window.speechSynthesis) {
        window.speechSynthesis.cancel();
      }
      setVoiceMessage("Continuous conversation turned off.");
      return;
    }

    setSpeakResponses(true);
    setVoiceMessage("Starting continuous conversation…");
    if (typeof window !== "undefined" && window.speechSynthesis) {
      window.speechSynthesis.cancel();
    }
    startVoiceRecognition();
  }

  function stopBuddiVoice() {
    continuousConversationRef.current = false;
    setContinuousConversation(false);
    if (restartRecognitionTimerRef.current) {
      window.clearTimeout(restartRecognitionTimerRef.current);
      restartRecognitionTimerRef.current = null;
    }
    recognitionRef.current?.stop?.();
    if (typeof window !== "undefined" && window.speechSynthesis) {
      window.speechSynthesis.cancel();
    }
    setVoiceMessage("Buddi voice conversation stopped.");
  }

  useEffect(() => {
    if (!isLoading) {
      questionInputRef.current?.focus();
    }
  }, [isLoading]);

  const businessContext = useMemo(() => {
    const today = new Date().toISOString().slice(0, 10);
    const upcomingAppointments = getUpcomingAppointments(appointments);
    const outstandingInvoices = invoices.filter((invoice) => invoice.status !== "Paid");
    const overdueInvoices = outstandingInvoices.filter((invoice) => invoice.dueDate && invoice.dueDate < today);
    const jobStatus = ["New", "In progress", "Waiting", "Complete"].map((status) => ({
      status,
      count: jobs.filter((job) => job.status === status).length,
    }));
    const productionStatus = ["Not started", "In production", "Quality check", "Ready", "Complete"].map((stage) => ({
      stage,
      count: productionRecords.filter((record) => record.stage === stage).length,
    }));
    const intelligence = buildBizziBuddiIntelligence({
      todayKey: today,
      invoices,
      appointments,
      jobs,
      productionRecords,
    });
    const dashboardAttention = intelligence.priorityItems;

    return {
      product: "BizziBuddi",
      businessName: account?.business || "Your business",
      membership: account?.plan || "Free",
      people: people.map((person) => ({
        name: getClientName(person),
        email: person?.email || "",
        phone: person?.phone || "",
      })),
      jobs: jobs.map((job) => ({
        title: getJobTitle(job),
        client: job?.clientName || "",
        status: job?.status || "",
      })),
      calendar: {
        upcomingCount: upcomingAppointments.length,
        upcoming: upcomingAppointments.slice(0, 10).map((appointment) => ({
          title: appointment?.title || "Untitled appointment",
          date: appointment?.date || "",
          time: appointment?.time || "",
          person: appointment?.personName || "",
          status: appointment?.status || "Booked",
        })),
      },
      finance: {
        invoiceCount: invoices.length,
        outstandingCount: outstandingInvoices.length,
        outstandingAmount: outstandingInvoices.reduce((sum, invoice) => sum + Math.max(0, (Number(invoice.amount) || 0) - (Number(invoice.amountPaid) || 0)), 0),
        overdueCount: overdueInvoices.length,
      },
      workflow: people.slice(0, 20).map((person) => {
        const personJobs = jobs.filter((job) => String(job.personId) === String(person.id));
        const personAppointments = appointments.filter((appointment) => String(appointment.personId) === String(person.id));
        const personInvoices = invoices.filter((invoice) => String(invoice.personId) === String(person.id));
        return {
          person: getPersonName(person),
          personId: person.id,
          jobs: personJobs.map((job) => ({ id: job.id, title: job.title, status: job.status })),
          appointments: personAppointments.slice(0, 5).map((appointment) => ({
            id: appointment.id,
            title: appointment.title,
            date: appointment.date,
            time: appointment.time,
            jobId: appointment.jobId || null,
          })),
          invoices: personInvoices.slice(0, 5).map((invoice) => ({
            id: invoice.id,
            number: invoice.number,
            amount: invoice.amount,
            amountPaid: invoice.amountPaid,
            balance: Math.max(0, (Number(invoice.amount) || 0) - (Number(invoice.amountPaid) || 0)),
          })),
        };
      }),
      jobsByStatus: jobStatus,
      production: productionStatus,
      dashboardAttention: {
        count: dashboardAttention.length,
        items: dashboardAttention,
      },
      automation: {
        eventCount: automationEvents.length,
        recentEvents: automationEvents.slice(0, 8).map((event) => ({
          title: event?.title || "",
          detail: event?.detail || "",
        })),
      },
      productionRecords,
      intelligence: {
        ...intelligence,
        attentionCount: intelligence.priorityCount,
        attentionSummary: intelligence.priorityItemsTop.map((item) => ({
          type: item.type,
          title: item.title,
          detail: item.detail,
        })),
        workloadSummary: {
          jobs: jobs.length,
          openJobs: intelligence.openJobs,
          waitingJobs: intelligence.waitingJobs,
          productionRecords: productionRecords.length,
          activeProduction: intelligence.activeProduction,
          readyProduction: intelligence.readyProduction,
          upcomingAppointments: intelligence.upcomingAppointments,
          pressure: intelligence.workload.level,
          activeJobs: intelligence.workload.activeJobs,
          tasksRemaining: intelligence.workload.tasksRemaining,
          loggedSeconds: intelligence.workload.loggedSeconds,
          overloadedJobs: intelligence.workload.overloadedJobs,
          heavyJobs: intelligence.workload.heavyJobs,
          topJobs: intelligence.workload.jobs.slice(0, 5).map((job) => ({
            title: job.title,
            clientName: job.clientName,
            stage: job.stage,
            dueDate: job.dueDate,
            dueDays: job.dueDays,
            remainingTasks: job.remainingTasks,
            loggedSeconds: job.loggedSeconds,
            pressure: job.pressure,
          })),
        },
        financeSummary: {
          invoiceCount: invoices.length,
          outstandingCount: outstandingInvoices.length,
          overdueCount: intelligence.overdueInvoices,
          outstandingAmount: intelligence.outstandingAmount,
        },
      },
    };
  }, [account, people, jobs, appointments, invoices, automationEvents, productionRecords]);

  const proposedProductionActions = getProposedProductionActions(businessContext);
  const productionAttentionJobs = (businessContext.intelligence?.workload?.jobs || [])
    .filter((job) => (job.dueDays !== null && job.dueDays <= 0) || job.pressure === "Overloaded" || job.pressure === "Heavy")
    .slice(0, 4);

  const financeAttentionInvoices = invoices
    .filter((invoice) => {
      if (invoice.status === "Paid" || !invoice.dueDate) return false;
      const due = new Date(invoice.dueDate + "T00:00:00");
      const today = new Date(new Date().toISOString().slice(0, 10) + "T00:00:00");
      if (Number.isNaN(due.getTime()) || Number.isNaN(today.getTime())) return false;
      const days = Math.ceil((due - today) / 86400000);
      return invoice.status === "Overdue" || days <= 7;
    })
    .sort((a, b) => {
      const aDue = a.status === "Overdue" ? -1 : new Date(a.dueDate + "T00:00:00").getTime();
      const bDue = b.status === "Overdue" ? -1 : new Date(b.dueDate + "T00:00:00").getTime();
      return aDue - bDue;
    })
    .slice(0, 4);

  const prompts = (() => {
    const outstandingAmount = invoices.reduce(
      (sum, invoice) => sum + Math.max(0, (Number(invoice.amount) || 0) - (Number(invoice.amountPaid) || 0)),
      0
    );
    const overdueCount = invoices.filter(
      (invoice) => invoice.status !== "Paid" && invoice.dueDate && invoice.dueDate < getLocalDateKey()
    ).length;
    const next = [];

    if (people.length === 0) next.push("Help me add my first person");
    if (jobs.length === 0) next.push("What should I put in my first job?");
    if (appointments.length === 0) next.push("Help me plan my first appointment");
    if (invoices.length === 0) next.push("How should I set up my first invoice?");
    if (overdueCount > 0) next.push("What invoices are overdue?");
    if (outstandingAmount > 0) next.push("Who owes me money?");
    if (productionRecords.length > 0) next.push("How is my production workload looking?");
    next.push("What should I focus on next?");
    return [...new Set(next)].slice(0, 5);
  })();

  useEffect(() => {
    const prompt = String(initialPrompt || "").trim();
    if (!prompt) return;
    askBuddi(prompt);
  }, [initialPrompt]);

  async function confirmProductionAction(action) {
    if (!action || !onSaveProduction || actionBusy) return;

    const record = productionRecords.find((item) => String(item.jobId) === String(action.jobId));
    if (!record) {
      setActionMessage("The production record is no longer available. Please open Production and refresh the job.");
      return;
    }

    setActionBusy(action.key);
    setActionMessage("");

    try {
      if (action.type === "production-task") {
        const tasks = (record.tasks || []).map((task) =>
          String(task.id) === String(action.taskId)
            ? { ...task, complete: true }
            : task
        );

        await onSaveProduction({
          ...record,
          tasks,
        });
      } else {
        await onSaveProduction({
          ...record,
          stage: action.nextStage,
        });
      }

      setActionMessage(action.title + " completed for " + (record.jobTitle || "the production job") + ".");
    } catch (error) {
      setActionMessage(error.message || "Buddi could not complete that action.");
    } finally {
      setActionBusy("");
    }
  }

  async function confirmCreateJob() {
    if (!jobDraft?.title?.trim() || (!jobDraft?.personId && !newClientDraft?.name?.trim()) || !onAddJob) {
      if (!onAddJob) {
        setJobMessage("Job creation is not available in this workspace yet.");
      } else if (!jobDraft?.personId && jobDraft?.requestedPersonName && !newClientDraft?.name?.trim()) {
        setJobMessage("Please select an existing person or create a new client before saving.");
      } else {
        setJobMessage("Please select a person and enter a job title.");
      }
      return;
    }

    setJobSaving(true);
    setJobMessage("");

    try {
      let personId = jobDraft.personId;
      let personName = "";

      if (!personId && newClientDraft?.name?.trim() && onAddPerson) {
        const createdPerson = await onAddPerson({
          name: newClientDraft.name.trim(),
          email: newClientDraft.email.trim(),
          phone: newClientDraft.phone.trim(),
        });
        personId = createdPerson.id;
        personName = getPersonName(createdPerson);
      } else {
        const person = people.find((item) => String(item.id) === String(personId));
        personName = getPersonName(person);
      }

      const savedJob = await onAddJob({
        title: jobDraft.title.trim(),
        personId,
        status: jobDraft.status || "New",
        dueDate: jobDraft.dueDate || "",
        price: Number(jobDraft.price) || 0,
      });

      setJobDraft(null);
      setNewClientDraft(null);
      setConversation((current) => [
        {
          question: "Create a new job",
          answer: "Created " + (savedJob?.title || jobDraft.title) + " for " + (personName || "the selected person") + " successfully.",
          actions: [],
        },
        ...current,
      ].slice(0, 8));
      onJobs?.();
    } catch (error) {
      setJobMessage(error.message || "The job could not be saved.");
    } finally {
      setJobSaving(false);
    }
  }

  async function confirmCreateAppointment() {
    if (!appointmentDraft?.title?.trim() || !appointmentDraft?.date || !appointmentDraft?.time || (!appointmentDraft?.personId && !newClientDraft?.name?.trim()) || !onAddAppointment) {
      if (!onAddAppointment) {
        setJobMessage("Appointment creation is not available in this workspace yet.");
      } else if (!appointmentDraft?.personId && appointmentDraft?.requestedPersonName && !newClientDraft?.name?.trim()) {
        setJobMessage("Please select an existing person or create a new client before saving.");
      } else if (!appointmentDraft?.date || !appointmentDraft?.time) {
        setJobMessage("Please enter an appointment date and time before saving.");
      } else {
        setJobMessage("Please select a person and enter an appointment title.");
      }
      return;
    }

    setJobSaving(true);
    setJobMessage("");

    try {
      let personId = appointmentDraft.personId;
      let personName = "";

      if (!personId && newClientDraft?.name?.trim() && onAddPerson) {
        const createdPerson = await onAddPerson({
          name: newClientDraft.name.trim(),
          email: newClientDraft.email.trim(),
          phone: newClientDraft.phone.trim(),
        });
        personId = createdPerson.id;
        personName = getPersonName(createdPerson);
      } else {
        const person = people.find((item) => String(item.id) === String(personId));
        personName = getPersonName(person);
      }

      const savedAppointment = await onAddAppointment({
        title: appointmentDraft.title.trim(),
        date: appointmentDraft.date,
        time: appointmentDraft.time,
        personId,
        jobId: appointmentDraft.jobId || "",
        duration: Number(appointmentDraft.duration) || 60,
        buffer: 0,
        status: appointmentDraft.status || "Booked",
        notes: appointmentDraft.notes || "",
      });

      setAppointmentDraft(null);
      setNewClientDraft(null);
      setConversation((current) => [
        {
          question: "Create a new appointment",
          answer: "Booked " + (savedAppointment?.title || appointmentDraft.title) + " for " + (personName || "the selected person") + " on " + savedAppointment.date + " at " + savedAppointment.time + ".",
          actions: [],
        },
        ...current,
      ].slice(0, 8));
      onCalendar?.();
    } catch (error) {
      setJobMessage(error.message || "The appointment could not be saved.");
    } finally {
      setJobSaving(false);
    }
  }

  async function confirmCreateInvoice() {
    if (!invoiceDraft?.personId || !invoiceDraft?.amount || !invoiceDraft?.issueDate || !invoiceDraft?.dueDate || !onCreateInvoice) {
      setJobMessage(!onCreateInvoice
        ? "Invoice creation is not available in this workspace yet."
        : "Please select a client, enter an invoice amount, and set the invoice dates.");
      return;
    }

    const amount = Number(invoiceDraft.amount);
    if (!Number.isFinite(amount) || amount <= 0) {
      setJobMessage("Invoice amount must be greater than zero.");
      return;
    }

    setJobSaving(true);
    setJobMessage("");

    try {
      const savedInvoice = await onCreateInvoice({
        personId: invoiceDraft.personId,
        amount,
        issueDate: invoiceDraft.issueDate,
        dueDate: invoiceDraft.dueDate,
        description: invoiceDraft.description || "Invoice",
      });

      setInvoiceDraft(null);
      setConversation((current) => [
        {
          question: "Create an invoice",
          answer: "Created " + (savedInvoice?.number || "invoice") + " for " + (savedInvoice?.personName || getPersonName(people.find((item) => String(item.id) === String(invoiceDraft.personId)))) + " for $" + Number(savedInvoice?.amount || amount).toFixed(2) + ".",
          actions: [],
        },
        ...current,
      ].slice(0, 8));
      onFinance?.(savedInvoice?.id);
    } catch (error) {
      setJobMessage(error.message || "The invoice could not be created.");
    } finally {
      setJobSaving(false);
    }
  }

  async function confirmRecordPayment() {
    if (!paymentDraft?.personId || !paymentDraft?.amount || !onRecordPayment) {
      setJobMessage(!onRecordPayment
        ? "Payment recording is not available in this workspace yet."
        : "Please select a client and enter a payment amount.");
      return;
    }

    const matchingInvoices = invoices
      .filter((invoice) => String(invoice.personId) === String(paymentDraft.personId) && Number(invoice.balance || 0) > 0);

    if (!paymentDraft.invoiceId) {
      if (matchingInvoices.length === 1) {
        setPaymentDraft((draft) => ({ ...draft, invoiceId: matchingInvoices[0].id }));
      } else {
        setJobMessage(
          matchingInvoices.length
            ? "Please select the invoice to apply this payment to."
            : "No outstanding invoice was found for this client. Create an invoice first, then record the payment."
        );
        return;
      }
    }

    const invoice = matchingInvoices.find((item) => String(item.id) === String(paymentDraft.invoiceId));
    if (!invoice) {
      setJobMessage("Please select a valid outstanding invoice.");
      return;
    }

    const amount = Number(paymentDraft.amount);
    if (!Number.isFinite(amount) || amount <= 0 || amount > Number(invoice.balance || 0)) {
      setJobMessage("Payment amount must be greater than zero and no more than the selected invoice balance.");
      return;
    }

    setJobSaving(true);
    setJobMessage("");

    try {
      const savedInvoice = await onRecordPayment(invoice.id, {
        amount,
        date: paymentDraft.date || getLocalDateKey(),
        method: paymentDraft.method || "Other",
        description: paymentDraft.description || "Payment",
      });

      setPaymentDraft(null);
      setConversation((current) => [
        {
          question: "Record payment",
          answer: "Recorded $" + amount.toFixed(2) + " from " + (savedInvoice?.personName || getPersonName(people.find((item) => String(item.id) === String(paymentDraft.personId)))) + ".",
          actions: [],
        },
        ...current,
      ].slice(0, 8));
      onFinance?.(savedInvoice?.id);
    } catch (error) {
      setJobMessage(error.message || "The payment could not be recorded.");
    } finally {
      setJobSaving(false);
    }
  }

  async function askBuddi(rawQuestion) {
    const value = String(rawQuestion || "").trim();
    if (!value || isLoading) return;

    setQuestion("");

    const liveInfoRequest = getLiveInfoRequest(value, conversation);

    if (liveInfoRequest) {
      setIsLoading(true);
      setJobDraft(null); setAppointmentDraft(null); setPaymentDraft(null); setInvoiceDraft(null); setNewClientDraft(null); setJobMessage("");
      try {
        const response = await fetch("/api/bizzibuddi/auth/live-info", { method: "POST", credentials: "same-origin", headers: { "Content-Type": "application/json" }, body: JSON.stringify(liveInfoRequest) });
        const payload = await response.json().catch(() => ({}));
        
if (!response.ok) throw new Error(payload?.error || "Live information is temporarily unavailable.");

if (payload.needsLocationChoice && Array.isArray(payload.locations) && payload.locations.length > 0) {
  const choices = payload.locations.map((place, index) => ({
    key: `location-${index}`,
    label: place.location,
    onClick: () => askBuddi(
      `${liveInfoRequest.kind === "time"
        ? "What time is it in"
        : liveInfoRequest.kind === "date"
          ? "What's today's date in"
          : "What's the weather in"} ${place.location}?`
    ),
  }));

  setConversation((current) => [{
    question: value,
    answer: payload.answer || "Which location do you mean?",
    actions: choices,
  }, ...current].slice(0, 8));
} else {
  setConversation((current) => [{
    question: value,
    answer: payload.answer || "I couldn’t retrieve that information.",
    actions: [],
  }, ...current].slice(0, 8));
}

      } catch (error) {
        setConversation((current) => [{ question: value, answer: error.message || "I couldn’t retrieve live information right now.", actions: [] }, ...current].slice(0, 8));
      } finally { setIsLoading(false); }
      return;
    }

    const isJobRequest = /^(?:please\s+)?(?:create|add|new)\s+(?:a\s+|an\s+)?(?:new\s+)?job\b/i.test(value);
    const isAppointmentRequest =
      /^(?:please\s+)?(?:book|schedule|arrange|create|add)\s+(?:an?\s+)?appointment\b/i.test(value) ||
      /^(?:please\s+)?(?:book|schedule|arrange)\s+.+\s+in\s+for\b/i.test(value);
    const isPaymentRequest =
      /^(?:please\s+)?(?:record|take|add|log)\b.*\b(?:payment|deposit)\b/i.test(value);
    const isInvoiceRequest =
      /^(?:please\s+)?(?:create|make|raise|add|generate)\s+(?:an?\s+)?invoice\b/i.test(value);

    if (isJobRequest) {
      const prefilledJob = parseNaturalJobRequest(value, people);
      setJobDraft(prefilledJob);
      setJobMessage("");
      setConversation((current) => [
        {
          question: value,
          answer: prefilledJob.requestedPersonName && !prefilledJob.personId
            ? "I found “" + prefilledJob.requestedPersonName + "” in your request, but I couldn’t match that name to a person in this account. You can select an existing person or create a new client below before saving."
            : prefilledJob.title
              ? "I’ve filled in the job details I could understand. Review them below and confirm when you’re ready to save."
              : "I’ve opened the job review form. Add the details you want, then confirm when you’re ready to save.",
          actions: [],
        },
        ...current,
      ].slice(0, 8));
      return;
    }

    if (isAppointmentRequest) {
      const prefilledAppointment = parseNaturalAppointmentRequest(value, people, jobs);
      setAppointmentDraft(prefilledAppointment);
      setJobDraft(null);
      setNewClientDraft(null);
      setJobMessage("");
      setConversation((current) => [
        {
          question: value,
          answer: prefilledAppointment.requestedPersonName && !prefilledAppointment.personId
            ? "I found “" + prefilledAppointment.requestedPersonName + "” in your request, but I couldn’t match that person in this account. Select an existing person or create a new client below before saving."
            : "I’ve filled in the appointment details I could understand. Review them below and confirm when you’re ready to save.",
          actions: [],
        },
        ...current,
      ].slice(0, 8));
      return;
    }

    if (isInvoiceRequest) {
      const prefilledInvoice = parseNaturalInvoiceRequest(value, people);
      setInvoiceDraft(prefilledInvoice);
      setPaymentDraft(null);
      setAppointmentDraft(null);
      setJobDraft(null);
      setNewClientDraft(null);
      setJobMessage("");
      setConversation((current) => [
        {
          question: value,
          answer: prefilledInvoice.requestedPersonName && !prefilledInvoice.personId
            ? "I found “" + prefilledInvoice.requestedPersonName + "” in your request, but I couldn’t match that person in this account. Select an existing person before creating the invoice."
            : "I’ve filled in the invoice details I could understand. Review them below and confirm when you’re ready to create it.",
          actions: [],
        },
        ...current,
      ].slice(0, 8));
      return;
    }

    const financeAnswer = getFinanceIntelligence(value, invoices, people);
    if (financeAnswer) {
      setInvoiceDraft(null);
      setPaymentDraft(null);
      setAppointmentDraft(null);
      setJobDraft(null);
      setNewClientDraft(null);
      setJobMessage("");
      setConversation((current) => [
        {
          question: value,
          answer: financeAnswer,
          actions: [{ key: "open-finance", label: "Open finance →", onClick: onFinance }],
        },
        ...current,
      ].slice(0, 8));
      return;
    }

    if (isPaymentRequest) {
      const prefilledPayment = autoMatchPaymentInvoice(
        parseNaturalPaymentRequest(value, people),
        invoices
      );
      setPaymentDraft(prefilledPayment);
      setAppointmentDraft(null);
      setJobDraft(null);
      setNewClientDraft(null);
      setJobMessage("");
      setConversation((current) => [
        {
          question: value,
          answer: prefilledPayment.requestedPersonName && !prefilledPayment.personId
            ? "I found “" + prefilledPayment.requestedPersonName + "” in your request, but I couldn’t match that person in this account. Please select the correct person before recording the payment."
            : "I’ve filled in the payment details I could understand. Review them below and confirm when you’re ready to record it.",
          actions: [],
        },
        ...current,
      ].slice(0, 8));
      return;
    }

    setIsLoading(true);
    const wait = new Promise((resolve) => setTimeout(resolve, 450));

    try {
      const [response] = await Promise.all([
        fetch("/api/bizzibuddi/auth/buddi/chat", {
          method: "POST",
          credentials: "same-origin",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            message: value,
            history: conversation.slice(0, 8).reverse().map((entry) => ({
              question: entry.question,
              answer: entry.answer,
            })),
          }),
        }),
        wait,
      ]);

      const payload = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(payload?.error || "Buddi could not answer right now.");

      const answer = payload.answer || "I couldn't generate an answer.";
      setConversation((current) => [
        { question: value, answer, actions: getSuggestedActions(value, businessContext, { onFinance, onCalendar, onJobs, onProduction }) },
        ...current,
      ].slice(0, 8));
    } catch (error) {
      setConversation((current) => [
        {
          question: value,
          answer: `I couldn't reach Buddi right now. ${error.message || "Please check that the assistant service is running."}`,
          actions: [],
        },
        ...current,
      ].slice(0, 8));
    } finally {
      setIsLoading(false);
    }
  }

  return (
    <section style={drivingMode ? drivingPanelStyle : panelStyle}>
      {drivingMode ? (
        <div style={drivingScreenStyle}>
          <div style={{ display: "flex", alignItems: "center", gap: 12 }}>
            <BizziBuddiLogo size={42} showWordmark={false} />
            <div>
              <div style={eyebrowStyle}>BIZZIBUDDI</div>
              <h2 style={{ margin: 0, color: "#FFFFFF", fontSize: 25 }}>Driving Mode</h2>
            </div>
          </div>

          <div style={drivingStatusStyle} role="status" aria-live="polite">
            <div style={drivingPulseStyle}>
              <span style={{ fontSize: 42 }} aria-hidden="true">
                {isListening ? "🎙" : isLoading ? "…" : "🔊"}
              </span>
            </div>
            <strong style={{ fontSize: 19 }}>
              {isListening ? "Listening" : isLoading ? "Buddi is thinking" : "Buddi is ready"}
            </strong>
            <span style={{ color: "#B8C6D6", fontSize: 14, textAlign: "center" }}>
              {voiceMessage || "Speak naturally. Buddi will respond aloud."}
            </span>
          </div>

          <div style={drivingConversationStyle}>
            {conversation[0] ? (
              <>
                <div style={{ color: "#8EA5B9", fontSize: 12, fontWeight: 700, marginBottom: 8 }}>YOUR LAST MESSAGE</div>
                <p style={{ margin: "0 0 18px", color: "#FFFFFF", fontSize: 17, lineHeight: 1.5 }}>
                  {conversation[0].question}
                </p>
                <div style={{ color: "#00B4DB", fontSize: 12, fontWeight: 700, marginBottom: 8 }}>BUDDI</div>
                <p style={{ margin: 0, color: "#FFFFFF", fontSize: 20, lineHeight: 1.55 }}>
                  {renderAnswer(conversation[0].answer)}
                </p>
              </>
            ) : (
              <p style={{ margin: 0, color: "#B8C6D6", fontSize: 17, textAlign: "center", lineHeight: 1.5 }}>
                Hello! I'm here. What would you like to talk about?
              </p>
            )}
          </div>

          <button
            type="button"
            onClick={toggleDrivingMode}
            style={drivingExitButtonStyle}
          >
            End Driving Mode
          </button>

          <p style={drivingSafetyNoteStyle}>
            Set up Driving Mode before you start moving. Keep your attention on the road and do not operate the screen while driving.
          </p>
        </div>
      ) : (
        <>
      <div style={panelHeaderStyle}>
        <button type="button" onClick={onBack} style={backButtonStyle}>← Back to business</button>
        <div style={assistantHeaderRowStyle}>
          <div style={brandRowStyle}>
            <BizziBuddiLogo size={48} showWordmark={false} />
            <div>
              <div style={eyebrowStyle}>BIZZIBUDDI ASSISTANT</div>
              <h2 style={headingStyle}>Hi, I’m Buddi<span style={{ color: "#2563EB" }}>.</span></h2>
              <p style={subheadingStyle}>Your personal assistant for business.</p>
            </div>
          </div>
          <div style={welcomeCardStyle}>
            <div style={welcomeIconStyle}><BizziBuddiLogo size={26} showWordmark={false} /></div>
            <div>
              <strong style={{ display: "block", marginBottom: 4 }}>How can I help today?</strong>
              <span>Ask me anything about your business.</span>
            </div>
          </div>
        </div>
      </div>

      <div style={contentStyle}>

      <form onSubmit={(event) => { event.preventDefault(); askBuddi(question); }} style={{ ...composerStyle, marginTop: 16 }}>
          <input
            ref={questionInputRef}
            value={question}
            onChange={(event) => setQuestion(event.target.value)}
            placeholder="Type or speak your question…"
            disabled={isLoading}
            style={inputStyle}
            aria-label="Your question for Buddi"
          />
          <button
            type="button"
            onClick={continuousConversation ? stopBuddiVoice : toggleContinuousConversation}
            disabled={!voiceSupported || isLoading}
            style={{
              ...voiceButtonStyle,
              ...(continuousConversation ? voiceEnabledButtonStyle : {}),
              width: "auto",
              minWidth: 76,
              padding: "0 12px",
              fontSize: 11,
              fontWeight: 800,
              letterSpacing: ".04em",
              opacity: voiceSupported ? 1 : 0.55,
              cursor: voiceSupported && !isLoading ? "pointer" : "not-allowed",
            }}
            aria-label={continuousConversation ? "Stop Buddi voice conversation" : "Start continuous conversation"}
            title={voiceSupported ? (continuousConversation ? "Stop voice conversation" : "Start hands-free conversation with Buddi") : "Voice input is not supported by this browser"}
          >
            {continuousConversation ? "STOP" : "TALK"}
          </button>
          <button
            type="button"
            onClick={() => {
              setSpeakResponses((enabled) => {
                if (enabled && typeof window !== "undefined" && window.speechSynthesis) window.speechSynthesis.cancel();
                return !enabled;
              });
              setVoiceMessage(speakResponses ? "Spoken replies turned off." : "Spoken replies turned on.");
            }}
            style={{
              ...voiceButtonStyle,
              ...(speakResponses ? voiceEnabledButtonStyle : {}),
              width: "auto",
              minWidth: 82,
              padding: "0 12px",
              fontSize: 11,
              fontWeight: 800,
              letterSpacing: ".04em",
            }}
            aria-label={speakResponses ? "Turn spoken replies off" : "Turn spoken replies on"}
            title={speakResponses ? "Turn spoken replies off" : "Listen to Buddi's replies aloud"}
          >
            {speakResponses ? "🔊 LISTEN" : "🔈 LISTEN"}
          </button>
          <button type="submit" disabled={!question.trim() || isLoading} style={{ ...sendButtonStyle, width: "auto", minWidth: 76, padding: "0 13px", fontSize: 11, letterSpacing: ".04em" }} aria-label="Send question to Buddi">SEND ↑</button>
        </form>
        {voiceMessage && (
          <div role="status" aria-live="polite" style={voiceStatusStyle}>{voiceMessage}</div>
        )}

        <div style={{ ...quickSectionStyle, marginTop: 12 }}>
          <button
            type="button"
            onClick={() => setSuggestionsOpen((open) => !open)}
            aria-expanded={suggestionsOpen}
            style={{ display: "inline-flex", alignItems: "center", gap: 7, border: 0, padding: 0, background: "transparent", color: "#00B4DB", fontSize: 12, fontWeight: 700, cursor: "pointer" }}
          >
            {suggestionsOpen ? "Hide frequently asked questions" : "Show frequently asked questions"}
            <span aria-hidden="true">{suggestionsOpen ? "⌃" : "⌄"}</span>
          </button>
          {suggestionsOpen && (
            <div style={quickGridStyle}>
              {prompts.map((prompt) => (
                <button key={prompt} type="button" onClick={() => askBuddi(prompt)} disabled={isLoading} style={quickButtonStyle}>
                  {prompt}
                </button>
              ))}
            </div>
          )}
        </div>
{isLoading && <ThinkingIndicator />}

        {conversation.length > 0 && (
          <div style={conversationStyle}>
            {conversation.map((entry, index) => (
              <article key={`${entry.question}-${index}`} style={conversationCardStyle}>
                <div style={questionStyle}><span style={youBadgeStyle}>You</span><span>{entry.question}</span></div>
                <div style={answerStyle}>
                  <span style={buddiBadgeStyle}><BizziBuddiLogo size={24} showWordmark={false} /></span>
                  <div style={{ minWidth: 0, flex: 1 }}>
                    <strong style={{ display: "block", marginBottom: 6 }}>Buddi</strong>
                    <div>{renderAnswer(entry.answer)}</div>
                    {entry.actions?.length > 0 && (
                      <div style={actionRowStyle}>
                        {entry.actions.map((action) => (
                          <button key={action.key} type="button" onClick={action.onClick} style={actionButtonStyle}>
                            {action.label}
                          </button>
                        ))}
                      </div>
                    )}
                  </div>
                </div>
              </article>
            ))}
          </div>
        )}
      
        
        {productionAttentionJobs.length > 0 && (
          <div style={attentionCardStyle}>
            <small style={quickLabelStyle}>PRODUCTION ATTENTION</small>
            <strong style={{ display: "block", marginTop: 5, fontSize: 16 }}>Work that needs attention.</strong>
            <p style={{ ...subheadingStyle, margin: "5px 0 0", fontSize: 12 }}>
              Buddi has highlighted overdue or high-pressure production work.
            </p>
            <div style={proposalListStyle}>
              {productionAttentionJobs.map((job) => {
                const overdue = job.dueDays !== null && job.dueDays < 0;
                const dueToday = job.dueDays === 0;
                const urgency = overdue
                  ? { border: "1px solid rgba(255,107,138,.55)", background: "rgba(220,50,50,.10)", accent: "#FF8C8C", label: "OVERDUE" }
                  : dueToday
                    ? { border: "1px solid rgba(246,196,83,.50)", background: "rgba(245,158,11,.09)", accent: "#F6C453", label: "DUE TODAY" }
                    : { border: "1px solid rgba(246,196,83,.38)", background: "rgba(245,158,11,.055)", accent: "#F6C453", label: "HIGH PRESSURE" };
                return (
                  <div key={job.jobId} style={{ ...proposalItemStyle, border: urgency.border, background: urgency.background }}>
                    <div style={{ minWidth: 0 }}>
                      <div style={{ display: "flex", gap: 8, alignItems: "center", flexWrap: "wrap" }}>
                        <strong style={{ fontSize: 13 }}>{job.title}</strong>
                        <span style={{ ...urgencyBadgeStyle, color: urgency.accent, borderColor: urgency.accent }}>{urgency.label}</span>
                      </div>
                      <span style={{ display: "block", marginTop: 4, color: "#B8C6D6", fontSize: 12 }}>
                        {job.remainingTasks} task{job.remainingTasks === 1 ? "" : "s"} remaining{job.stage ? " · " + job.stage : ""}
                      </span>
                    </div>
                    <button type="button" onClick={() => onProduction?.(job.jobId)} style={{ ...actionButtonStyle, borderColor: urgency.accent, whiteSpace: "nowrap" }}>
                      Open production →
                    </button>
                  </div>
                );
              })}
            </div>
          </div>
        )}

        {financeAttentionInvoices.length > 0 && (
          <div style={financeAttentionCardStyle}>
            <small style={quickLabelStyle}>FINANCE ATTENTION</small>
            <strong style={{ display: "block", marginTop: 5, fontSize: 16 }}>Payments that need attention.</strong>
            <p style={{ ...subheadingStyle, margin: "5px 0 0", fontSize: 12 }}>
              Buddi has highlighted overdue and upcoming unpaid invoices.
            </p>
            <div style={proposalListStyle}>
              {financeAttentionInvoices.map((invoice) => {
                const today = new Date().toISOString().slice(0, 10);
                const due = new Date(invoice.dueDate + "T00:00:00");
                const current = new Date(today + "T00:00:00");
                const days = Math.ceil((due - current) / 86400000);
                const overdue = invoice.status === "Overdue" || days < 0;
                const dueToday = !overdue && days === 0;
                const urgency = overdue
                  ? { border: "1px solid rgba(255,107,138,.55)", background: "rgba(220,50,50,.10)", accent: "#FF8C8C", label: "OVERDUE" }
                  : dueToday
                    ? { border: "1px solid rgba(246,196,83,.50)", background: "rgba(245,158,11,.09)", accent: "#F6C453", label: "DUE TODAY" }
                    : { border: "1px solid rgba(246,196,83,.38)", background: "rgba(245,158,11,.055)", accent: "#F6C453", label: "DUE SOON" };
                const outstanding = Math.max(0, (Number(invoice.amount) || 0) - (Number(invoice.amountPaid) || 0));
                return (
                  <div key={invoice.id} style={{ ...proposalItemStyle, border: urgency.border, background: urgency.background }}>
                    <div style={{ minWidth: 0 }}>
                      <div style={{ display: "flex", gap: 8, alignItems: "center", flexWrap: "wrap" }}>
                        <strong style={{ fontSize: 13 }}>{invoice.clientName || invoice.client || "Invoice"}</strong>
                        <span style={{ ...urgencyBadgeStyle, color: urgency.accent, borderColor: urgency.accent }}>{urgency.label}</span>
                      </div>
                      <span style={{ display: "block", marginTop: 4, color: "#B8C6D6", fontSize: 12 }}>
                        {formatCurrency(outstanding)} outstanding · Due {invoice.dueDate}
                      </span>
                    </div>
                    <button type="button" onClick={onFinance} style={{ ...actionButtonStyle, borderColor: urgency.accent, whiteSpace: "nowrap" }}>
                      Open finance →
                    </button>
                  </div>
                );
              })}
            </div>
          </div>
        )}

        {proposedProductionActions.length > 0 && (
          <div style={proposalCardStyle}>
            <div>
              <small style={quickLabelStyle}>PROPOSED ACTIONS</small>
              <strong style={{ display: "block", marginTop: 5, fontSize: 16 }}>Buddi found something it can help move forward.</strong>
              <p style={{ ...subheadingStyle, margin: "5px 0 0", fontSize: 12 }}>
                Nothing changes until you confirm the action.
              </p>
            </div>

            <div style={proposalListStyle}>
              {proposedProductionActions.map((action) => {
                const urgency = action.urgency || "normal";
                const urgencyStyles = urgency === "overdue"
                  ? { border: "1px solid rgba(255,107,138,.55)", background: "rgba(220,50,50,.10)", accent: "#FF8C8C", label: "OVERDUE" }
                  : urgency === "due-today"
                    ? { border: "1px solid rgba(246,196,83,.50)", background: "rgba(245,158,11,.09)", accent: "#F6C453", label: "DUE TODAY" }
                    : urgency === "high"
                      ? { border: "1px solid rgba(255,180,80,.38)", background: "rgba(245,158,11,.055)", accent: "#F6C453", label: "HIGH PRESSURE" }
                      : { border: "1px solid rgba(255,255,255,.10)", background: "rgba(255,255,255,.025)", accent: "#B8C6D6", label: "" };

                return (
                  <div key={action.key} style={{ ...proposalItemStyle, border: urgencyStyles.border, background: urgencyStyles.background }}>
                    <div style={{ minWidth: 0 }}>
                      <div style={{ display: "flex", gap: 8, alignItems: "center", flexWrap: "wrap" }}>
                        <strong style={{ display: "block", fontSize: 13 }}>{action.title}</strong>
                        {urgencyStyles.label && (
                          <span style={{ ...urgencyBadgeStyle, color: urgencyStyles.accent, borderColor: urgencyStyles.accent }}>
                            {urgencyStyles.label}
                          </span>
                        )}
                      </div>
                      <span style={{ display: "block", marginTop: 4, color: "#B8C6D6", fontSize: 12, lineHeight: 1.45 }}>{action.detail}</span>
                    </div>
                    <button
                      type="button"
                      onClick={() => confirmProductionAction(action)}
                      disabled={Boolean(actionBusy)}
                      style={{ ...actionButtonStyle, borderColor: urgencyStyles.accent, opacity: actionBusy && actionBusy !== action.key ? .5 : 1, whiteSpace: "nowrap" }}
                    >
                      {actionBusy === action.key ? "Doing…" : "Confirm →"}
                    </button>
                  </div>
                );
              })}
            </div>

            {actionMessage && (
              <div role="status" aria-live="polite" style={actionMessageStyle}>{actionMessage}</div>
            )}
          </div>
        )}

        {invoiceDraft && (
          <section style={jobDraftCardStyle}>
            <div>
              <small style={quickLabelStyle}>CONFIRM NEW INVOICE</small>
              <strong style={{ display: "block", marginTop: 5, fontSize: 16 }}>Review before creating.</strong>
              <p style={{ ...subheadingStyle, margin: "5px 0 0", fontSize: 12 }}>Nothing changes until you confirm.</p>
            </div>

            <div style={jobFormGridStyle}>
              <label style={jobFieldStyle}>
                <span>Client</span>
                <select style={jobInputStyle} value={invoiceDraft.personId} onChange={(event) => setInvoiceDraft((draft) => ({ ...draft, personId: event.target.value }))} disabled={jobSaving}>
                  <option value="">Select client</option>
                  {people.map((person) => <option key={person.id} value={person.id}>{getPersonName(person)}</option>)}
                </select>
                {invoiceDraft.requestedPersonName && !invoiceDraft.personId && (
                  <span style={unmatchedPersonStyle}>Requested: {invoiceDraft.requestedPersonName} — select an existing client before creating the invoice.</span>
                )}
              </label>

              <label style={jobFieldStyle}>
                <span>Description</span>
                <input style={jobInputStyle} value={invoiceDraft.description || ""} onChange={(event) => setInvoiceDraft((draft) => ({ ...draft, description: event.target.value }))} disabled={jobSaving} placeholder="e.g. Wedding Dress" />
              </label>

              <label style={jobFieldStyle}>
                <span>Amount (AUD)</span>
                <input style={jobInputStyle} type="number" min="0.01" step="0.01" value={invoiceDraft.amount || ""} onChange={(event) => setInvoiceDraft((draft) => ({ ...draft, amount: event.target.value }))} disabled={jobSaving} />
              </label>

              <label style={jobFieldStyle}>
                <span>Issue date</span>
                <input style={jobInputStyle} type="date" value={invoiceDraft.issueDate || ""} onChange={(event) => setInvoiceDraft((draft) => ({ ...draft, issueDate: event.target.value }))} disabled={jobSaving} />
              </label>

              <label style={jobFieldStyle}>
                <span>Due date</span>
                <input style={jobInputStyle} type="date" value={invoiceDraft.dueDate || ""} onChange={(event) => setInvoiceDraft((draft) => ({ ...draft, dueDate: event.target.value }))} disabled={jobSaving} />
              </label>
            </div>

            {jobMessage && <div role="alert" style={jobMessageStyle}>{jobMessage}</div>}

            <div style={jobFormActionsStyle}>
              <button type="button" onClick={() => { setInvoiceDraft(null); setJobMessage(""); }} disabled={jobSaving} style={secondaryJobButtonStyle}>Cancel</button>
              <button type="button" onClick={confirmCreateInvoice} disabled={jobSaving || !onCreateInvoice || !invoiceDraft.personId || !invoiceDraft.amount} style={primaryJobButtonStyle}>
                {jobSaving ? "Saving…" : "Confirm & create invoice →"}
              </button>
            </div>
          </section>
        )}

        {paymentDraft && (
          <section style={jobDraftCardStyle}>
            <div>
              <small style={quickLabelStyle}>CONFIRM PAYMENT</small>
              <strong style={{ display: "block", marginTop: 5, fontSize: 16 }}>Review before recording.</strong>
              <p style={{ ...subheadingStyle, margin: "5px 0 0", fontSize: 12 }}>Nothing changes until you confirm.</p>
            </div>

            <div style={jobFormGridStyle}>
              <label style={jobFieldStyle}>
                <span>Client</span>
                <select style={jobInputStyle} value={paymentDraft.personId} onChange={(event) => setPaymentDraft((draft) => ({ ...draft, personId: event.target.value, invoiceId: "" }))} disabled={jobSaving}>
                  <option value="">Select client</option>
                  {people.map((person) => <option key={person.id} value={person.id}>{getPersonName(person)}</option>)}
                </select>
                {paymentDraft.requestedPersonName && !paymentDraft.personId && (
                  <span style={unmatchedPersonStyle}>Requested: {paymentDraft.requestedPersonName} — select the matching client before recording.</span>
                )}
              </label>

              <label style={jobFieldStyle}>
                <span>Invoice</span>
                <select style={jobInputStyle} value={paymentDraft.invoiceId || ""} onChange={(event) => setPaymentDraft((draft) => ({ ...draft, invoiceId: event.target.value }))} disabled={jobSaving || !paymentDraft.personId}>
                  <option value="">Select invoice</option>
                  {invoices.filter((invoice) => String(invoice.personId) === String(paymentDraft.personId) && Number(invoice.balance || 0) > 0).map((invoice) => (
                    <option key={invoice.id} value={invoice.id}>
                      {invoice.number} — ${Number(invoice.balance || 0).toFixed(2)} outstanding
                    </option>
                  ))}
                </select>
              </label>

              <label style={jobFieldStyle}>
                <span>Amount (AUD)</span>
                <input style={jobInputStyle} type="number" min="0.01" step="0.01" value={paymentDraft.amount || ""} onChange={(event) => setPaymentDraft((draft) => ({ ...draft, amount: event.target.value }))} disabled={jobSaving} />
              </label>

              <label style={jobFieldStyle}>
                <span>Date</span>
                <input style={jobInputStyle} type="date" value={paymentDraft.date || ""} onChange={(event) => setPaymentDraft((draft) => ({ ...draft, date: event.target.value }))} disabled={jobSaving} />
              </label>

              <label style={jobFieldStyle}>
                <span>Method</span>
                <select style={jobInputStyle} value={paymentDraft.method || "Other"} onChange={(event) => setPaymentDraft((draft) => ({ ...draft, method: event.target.value }))} disabled={jobSaving}>
                  <option value="Other">Other</option>
                  <option value="Cash">Cash</option>
                  <option value="Card">Card</option>
                  <option value="Eftpos">Eftpos</option>
                  <option value="Bank Transfer">Bank Transfer</option>
                  <option value="Direct Debit">Direct Debit</option>
                </select>
              </label>

              <label style={{ ...jobFieldStyle, gridColumn: "1 / -1" }}>
                <span>Description</span>
                <input style={jobInputStyle} value={paymentDraft.description || ""} onChange={(event) => setPaymentDraft((draft) => ({ ...draft, description: event.target.value }))} disabled={jobSaving} />
              </label>
            </div>

            {jobMessage && <div role="alert" style={jobMessageStyle}>{jobMessage}</div>}

            <div style={jobFormActionsStyle}>
              <button type="button" onClick={() => { setPaymentDraft(null); setJobMessage(""); }} disabled={jobSaving} style={secondaryJobButtonStyle}>Cancel</button>
              <button
                type="button"
                onClick={confirmRecordPayment}
                disabled={jobSaving || !onRecordPayment || !paymentDraft.invoiceId}
                style={primaryJobButtonStyle}
              >
                {jobSaving ? "Saving…" : "Confirm & record payment →"}
              </button>
            </div>
          </section>
        )}

        {appointmentDraft && (
          <section style={jobDraftCardStyle}>
            <div>
              <small style={quickLabelStyle}>CONFIRM NEW APPOINTMENT</small>
              <strong style={{ display: "block", marginTop: 5, fontSize: 16 }}>Review before saving.</strong>
              <p style={{ ...subheadingStyle, margin: "5px 0 0", fontSize: 12 }}>
                Buddi has filled in what it could understand. Nothing changes until you confirm.
              </p>
            </div>

            <div style={jobFormGridStyle}>
              <label style={jobFieldStyle}>
                <span>Person</span>
                <select style={jobInputStyle} value={appointmentDraft.personId} onChange={(event) => setAppointmentDraft((draft) => ({ ...draft, personId: event.target.value }))} disabled={jobSaving}>
                  <option value="">Select person</option>
                  {people.map((person) => <option key={person.id} value={person.id}>{getPersonName(person)}</option>)}
                </select>
                {appointmentDraft.requestedPersonName && !appointmentDraft.personId && (
                  <div style={newClientBoxStyle}>
                    <span style={unmatchedPersonStyle}>
                      No existing match for “{appointmentDraft.requestedPersonName}”.
                    </span>
                    {!newClientDraft ? (
                      <button type="button" onClick={() => setNewClientDraft({ name: appointmentDraft.requestedPersonName, email: "", phone: "" })} disabled={jobSaving} style={createClientButtonStyle}>
                        + Create new client
                      </button>
                    ) : (
                      <div style={newClientFieldsStyle}>
                        <input style={jobInputStyle} value={newClientDraft.name} onChange={(event) => setNewClientDraft((draft) => ({ ...draft, name: event.target.value }))} placeholder="Client name" disabled={jobSaving} />
                        <input style={jobInputStyle} type="email" value={newClientDraft.email} onChange={(event) => setNewClientDraft((draft) => ({ ...draft, email: event.target.value }))} placeholder="Email (optional)" disabled={jobSaving} />
                        <input style={jobInputStyle} value={newClientDraft.phone} onChange={(event) => setNewClientDraft((draft) => ({ ...draft, phone: event.target.value }))} placeholder="Phone (optional)" disabled={jobSaving} />
                        <button type="button" onClick={() => setNewClientDraft(null)} disabled={jobSaving} style={cancelClientButtonStyle}>Use existing client instead</button>
                      </div>
                    )}
                  </div>
                )}
              </label>

              <label style={jobFieldStyle}>
                <span>Job</span>
                <select
                  style={jobInputStyle}
                  value={appointmentDraft.jobId || ""}
                  onChange={(event) => setAppointmentDraft((draft) => ({ ...draft, jobId: event.target.value }))}
                  disabled={jobSaving || !appointmentDraft.personId}
                >
                  <option value="">No linked job</option>
                  {jobs
                    .filter((job) => String(job.personId) === String(appointmentDraft.personId))
                    .map((job) => (
                      <option key={job.id} value={job.id}>{job.title}</option>
                    ))}
                </select>
                {appointmentDraft.personId && jobs.filter((job) => String(job.personId) === String(appointmentDraft.personId)).length === 1 && (
                  <span style={{ ...unmatchedPersonStyle, color: "#86EFAC" }}>Linked to this client’s only job.</span>
                )}
              </label>

              <label style={jobFieldStyle}>
                <span>Appointment title</span>
                <input style={jobInputStyle} value={appointmentDraft.title} onChange={(event) => setAppointmentDraft((draft) => ({ ...draft, title: event.target.value }))} placeholder="e.g. Fitting" disabled={jobSaving} />
              </label>

              <label style={jobFieldStyle}>
                <span>Date</span>
                <input style={jobInputStyle} type="date" value={appointmentDraft.date || ""} onChange={(event) => setAppointmentDraft((draft) => ({ ...draft, date: event.target.value }))} disabled={jobSaving} />
              </label>

              <label style={jobFieldStyle}>
                <span>Time</span>
                <input style={jobInputStyle} type="time" value={appointmentDraft.time || ""} onChange={(event) => setAppointmentDraft((draft) => ({ ...draft, time: event.target.value }))} disabled={jobSaving} />
              </label>

              <label style={jobFieldStyle}>
                <span>Duration (minutes)</span>
                <input style={jobInputStyle} type="number" min="5" max="1440" step="5" value={appointmentDraft.duration || "60"} onChange={(event) => setAppointmentDraft((draft) => ({ ...draft, duration: event.target.value }))} disabled={jobSaving} />
              </label>

              <label style={jobFieldStyle}>
                <span>Status</span>
                <select style={jobInputStyle} value={appointmentDraft.status || "Booked"} onChange={(event) => setAppointmentDraft((draft) => ({ ...draft, status: event.target.value }))} disabled={jobSaving}>
                  <option value="Booked">Booked</option>
                  <option value="Confirmed">Confirmed</option>
                  <option value="Pending">Pending</option>
                  <option value="Cancelled">Cancelled</option>
                </select>
              </label>

              <label style={{ ...jobFieldStyle, gridColumn: "1 / -1" }}>
                <span>Notes</span>
                <textarea style={{ ...jobInputStyle, minHeight: 76, resize: "vertical" }} value={appointmentDraft.notes || ""} onChange={(event) => setAppointmentDraft((draft) => ({ ...draft, notes: event.target.value }))} placeholder="Optional notes" disabled={jobSaving} />
              </label>
            </div>

            {jobMessage && <div role="alert" style={jobMessageStyle}>{jobMessage}</div>}

            <div style={jobFormActionsStyle}>
              <button type="button" onClick={() => { setAppointmentDraft(null); setJobMessage(""); }} disabled={jobSaving} style={secondaryJobButtonStyle}>Cancel</button>
              <button type="button" onClick={confirmCreateAppointment} disabled={jobSaving || !onAddAppointment} style={primaryJobButtonStyle}>
                {jobSaving ? "Saving…" : "Confirm & save appointment →"}
              </button>
            </div>
          </section>
        )}

        {jobDraft && (
          <section style={jobDraftCardStyle}>
            <div>
              <small style={quickLabelStyle}>CONFIRM NEW JOB</small>
              <strong style={{ display: "block", marginTop: 5, fontSize: 16 }}>Review before saving.</strong>
              <p style={{ ...subheadingStyle, margin: "5px 0 0", fontSize: 12 }}>
                Buddi has filled in what it could understand. Nothing changes until you confirm.
              </p>
            </div>

            <div style={jobFormGridStyle}>
              <label style={jobFieldStyle}>
                <span>Person</span>
                <select style={jobInputStyle} value={jobDraft.personId} onChange={(event) => setJobDraft((draft) => ({ ...draft, personId: event.target.value }))} disabled={jobSaving}>
                  <option value="">Select person</option>
                  {people.map((person) => <option key={person.id} value={person.id}>{getPersonName(person)}</option>)}
                </select>
                {jobDraft.requestedPersonName && !jobDraft.personId && (
                  <div style={newClientBoxStyle}>
                    <span style={unmatchedPersonStyle}>
                      No existing match for “{jobDraft.requestedPersonName}”.
                    </span>
                    {!newClientDraft ? (
                      <button type="button" onClick={() => setNewClientDraft({ name: jobDraft.requestedPersonName, email: "", phone: "" })} disabled={jobSaving} style={createClientButtonStyle}>
                        + Create new client
                      </button>
                    ) : (
                      <div style={newClientFieldsStyle}>
                        <input style={jobInputStyle} value={newClientDraft.name} onChange={(event) => setNewClientDraft((draft) => ({ ...draft, name: event.target.value }))} placeholder="Client name" disabled={jobSaving} />
                        <input style={jobInputStyle} type="email" value={newClientDraft.email} onChange={(event) => setNewClientDraft((draft) => ({ ...draft, email: event.target.value }))} placeholder="Email (optional)" disabled={jobSaving} />
                        <input style={jobInputStyle} value={newClientDraft.phone} onChange={(event) => setNewClientDraft((draft) => ({ ...draft, phone: event.target.value }))} placeholder="Phone (optional)" disabled={jobSaving} />
                        <button type="button" onClick={() => setNewClientDraft(null)} disabled={jobSaving} style={cancelClientButtonStyle}>Use existing client instead</button>
                      </div>
                    )}
                  </div>
                )}
              </label>

              <label style={jobFieldStyle}>
                <span>Job title</span>
                <input style={jobInputStyle} value={jobDraft.title} onChange={(event) => setJobDraft((draft) => ({ ...draft, title: event.target.value }))} placeholder="e.g. Wedding dress" disabled={jobSaving} />
              </label>

              <label style={jobFieldStyle}>
                <span>Due date</span>
                <input style={jobInputStyle} type="date" value={jobDraft.dueDate || ""} onChange={(event) => setJobDraft((draft) => ({ ...draft, dueDate: event.target.value }))} disabled={jobSaving} />
              </label>

              <label style={jobFieldStyle}>
                <span>Price (AUD)</span>
                <input style={jobInputStyle} type="number" min="0" step="0.01" value={jobDraft.price || ""} onChange={(event) => setJobDraft((draft) => ({ ...draft, price: event.target.value }))} placeholder="0.00" disabled={jobSaving} />
              </label>

              <label style={jobFieldStyle}>
                <span>Status</span>
                <select style={jobInputStyle} value={jobDraft.status} onChange={(event) => setJobDraft((draft) => ({ ...draft, status: event.target.value }))} disabled={jobSaving}>
                  <option value="New">New</option>
                  <option value="In progress">In progress</option>
                  <option value="Waiting">Waiting</option>
                  <option value="Complete">Complete</option>
                </select>
              </label>
            </div>

            {jobMessage && <div role="alert" style={jobMessageStyle}>{jobMessage}</div>}

            <div style={jobFormActionsStyle}>
              <button type="button" onClick={() => { setJobDraft(null); setJobMessage(""); }} disabled={jobSaving} style={secondaryJobButtonStyle}>Cancel</button>
              <button type="button" onClick={confirmCreateJob} disabled={jobSaving || !onAddJob} style={primaryJobButtonStyle}>
                {jobSaving ? "Saving…" : "Confirm & save job →"}
              </button>
            </div>
          </section>
        )}

        <div style={privacyNoteStyle}>
          <span>🛡</span>
          <span>Buddi uses the current BizziBuddi account data supplied to this session. It does not create or change records from this screen.</span>
        </div>
      </div>
        </>
      )}
    </section>
  );
}

const drivingPanelStyle = {
  width: "100%",
  minHeight: "min(820px, calc(100vh - 40px))",
  boxSizing: "border-box",
  padding: 24,
  borderRadius: 20,
  border: "1px solid rgba(0,180,219,.42)",
  background: "radial-gradient(circle at 50% 25%, rgba(0,180,219,.16), transparent 42%), #071321",
  color: "#FFFFFF",
};

const drivingScreenStyle = {
  minHeight: "min(760px, calc(100vh - 88px))",
  display: "flex",
  flexDirection: "column",
  alignItems: "center",
  gap: 24,
  maxWidth: 760,
  margin: "0 auto",
};

const drivingStatusStyle = {
  display: "flex",
  flexDirection: "column",
  alignItems: "center",
  gap: 12,
  padding: "20px 12px 4px",
};

const drivingPulseStyle = {
  width: 116,
  height: 116,
  display: "grid",
  placeItems: "center",
  borderRadius: "50%",
  border: "2px solid rgba(0,180,219,.75)",
  background: "rgba(0,180,219,.12)",
  boxShadow: "0 0 36px rgba(0,180,219,.18)",
};

const drivingConversationStyle = {
  width: "100%",
  minHeight: 180,
  boxSizing: "border-box",
  padding: 22,
  borderRadius: 18,
  border: "1px solid rgba(255,255,255,.12)",
  background: "rgba(255,255,255,.045)",
};

const drivingExitButtonStyle = {
  width: "100%",
  maxWidth: 420,
  minHeight: 64,
  border: "1px solid rgba(255,255,255,.2)",
  borderRadius: 16,
  background: "#B42332",
  color: "#FFFFFF",
  fontSize: 18,
  fontWeight: 800,
  cursor: "pointer",
};

const drivingSafetyNoteStyle = {
  maxWidth: 520,
  margin: "0 auto",
  color: "#A9B8C8",
  fontSize: 12,
  lineHeight: 1.5,
  textAlign: "center",
};

const jobDraftCardStyle = {
  marginTop: 20,
  padding: 18,
  borderRadius: 14,
  border: "1px solid rgba(0,180,219,.55)",
  background: "linear-gradient(135deg, rgba(0,180,219,.10), rgba(37,99,235,.08))",
};
const jobFormGridStyle = {
  display: "grid",
  gridTemplateColumns: "repeat(auto-fit, minmax(180px, 1fr))",
  gap: 12,
  marginTop: 16,
};
const jobFieldStyle = {
  display: "grid",
  gap: 6,
  color: "#B8C6D6",
  fontSize: 12,
  fontWeight: 700,
};

const unmatchedPersonStyle = {
  color: "#F6C453",
  fontSize: 11,
  lineHeight: 1.4,
  fontWeight: 600,
};

const newClientBoxStyle = {
  display: "grid",
  gap: 8,
  marginTop: 8,
  padding: 9,
  borderRadius: 9,
  border: "1px solid rgba(246,196,83,.28)",
  background: "rgba(245,158,11,.045)",
};

const createClientButtonStyle = {
  justifySelf: "start",
  minHeight: 34,
  padding: "0 10px",
  borderRadius: 8,
  border: "1px solid rgba(0,180,219,.42)",
  background: "rgba(0,180,219,.08)",
  color: "#FFFFFF",
  fontSize: 11,
  fontWeight: 800,
  cursor: "pointer",
};

const newClientFieldsStyle = {
  display: "grid",
  gap: 7,
};

const cancelClientButtonStyle = {
  justifySelf: "start",
  border: 0,
  padding: 0,
  background: "transparent",
  color: "#B8C6D6",
  fontSize: 11,
  fontWeight: 700,
  cursor: "pointer",
};
const jobInputStyle = {
  width: "100%",
  minHeight: 42,
  boxSizing: "border-box",
  padding: "0 11px",
  borderRadius: 9,
  border: "1px solid rgba(255,255,255,.16)",
  background: "rgba(6,26,43,.58)",
  color: "#FFFFFF",
};
const jobMessageStyle = {
  marginTop: 12,
  padding: 10,
  borderRadius: 9,
  border: "1px solid rgba(255,107,138,.42)",
  background: "rgba(220,50,50,.08)",
  color: "#FFB0BF",
  fontSize: 12,
};
const jobFormActionsStyle = {
  display: "flex",
  justifyContent: "flex-end",
  gap: 10,
  flexWrap: "wrap",
  marginTop: 16,
};
const primaryJobButtonStyle = {
  minHeight: 42,
  padding: "0 14px",
  border: "1px solid rgba(0,180,219,.65)",
  borderRadius: 9,
  background: "rgba(0,180,219,.16)",
  color: "#FFFFFF",
  fontWeight: 800,
  cursor: "pointer",
};
const secondaryJobButtonStyle = {
  minHeight: 42,
  padding: "0 14px",
  border: "1px solid rgba(255,255,255,.16)",
  borderRadius: 9,
  background: "transparent",
  color: "#B8C6D6",
  fontWeight: 700,
  cursor: "pointer",
};

const panelStyle = {
  width: "100%",
  maxWidth: 940,
  margin: "0 auto",
  boxSizing: "border-box",
  background: "rgba(255,255,255,.045)",
  border: "1px solid rgba(0,180,219,.55)",
  borderRadius: 20,
  overflow: "hidden",
  boxShadow: "0 20px 48px rgba(0,0,0,.42)",
};

const panelHeaderStyle = {
  padding: "22px 24px 24px",
  background: "linear-gradient(145deg, rgba(255,255,255,.055) 0%, rgba(0,180,219,.08) 100%)",
  borderBottom: "1px solid rgba(255,255,255,.12)",
};

const backButtonStyle = {
  border: 0,
  padding: 0,
  background: "transparent",
  color: "#00B4DB",
  fontWeight: 700,
  cursor: "pointer",
};

const assistantHeaderRowStyle = {
  display: "flex",
  alignItems: "center",
  justifyContent: "space-between",
  gap: 22,
  flexWrap: "wrap",
  marginTop: 20,
};

const brandRowStyle = {
  display: "flex",
  alignItems: "center",
  gap: 14,
  flex: "1 1 340px",
  minWidth: 0,
};

const eyebrowStyle = {
  color: "#00B4DB",
  fontSize: 11,
  fontWeight: 800,
  letterSpacing: ".14em",
};

const headingStyle = {
  margin: "5px 0 0",
  fontSize: "clamp(30px, 5vw, 44px)",
  lineHeight: 1,
  letterSpacing: "-.04em",
};

const subheadingStyle = {
  margin: "8px 0 0",
  color: "#B8C6D6",
  fontSize: 14,
};

const contentStyle = {
  padding: 10,
};

const welcomeCardStyle = {
  display: "flex",
  gap: 12,
  alignItems: "flex-start",
  padding: 16,
  borderRadius: 14,
  border: "1px solid rgba(255,255,255,.12)",
  background: "rgba(255,255,255,.035)",
  color: "#B8C6D6",
  fontSize: 13,
  lineHeight: 1.55,
  flex: "1 1 280px",
  minWidth: 0,
  boxSizing: "border-box",
};

const welcomeIconStyle = {
  width: 36,
  height: 36,
  display: "grid",
  placeItems: "center",
  flex: "0 0 auto",
  borderRadius: 11,
  background: "rgba(0,180,219,.12)",
};

const quickSectionStyle = {
  marginTop: 10,
};

const quickLabelStyle = {
  color: "#B8C6D6",
  fontSize: 10,
  fontWeight: 800,
  letterSpacing: ".12em",
};

const quickGridStyle = {
  display: "grid",
  gridTemplateColumns: "repeat(auto-fit, minmax(180px, 1fr))",
  gap: 10,
  marginTop: 10,
};

const quickButtonStyle = {
  border: "1px solid rgba(0,180,219,.28)",
  borderRadius: 12,
  padding: "11px 12px",
  background: "rgba(0,180,219,.06)",
  color: "#FFFFFF",
  textAlign: "left",
  fontSize: 12,
  lineHeight: 1.35,
  cursor: "pointer",
};

const composerStyle = {
  display: "flex",
  gap: 10,
  marginTop: 0,
};

const inputStyle = {
  flex: 1,
  minWidth: 0,
  minHeight: 52,
  boxSizing: "border-box",
  border: "1px solid rgba(255,255,255,.16)",
  borderRadius: 12,
  padding: "0 15px",
  background: "#0F2D4A",
  color: "#FFFFFF",
  font: "inherit",
  outline: "none",
};

const sendButtonStyle = {
  width: 52,
  minWidth: 52,
  border: 0,
  borderRadius: 12,
  background: "#2563EB",
  color: "#FFFFFF",
  fontSize: 22,
  fontWeight: 700,
  cursor: "pointer",
};

const voiceButtonStyle = {
  width: 52,
  minWidth: 52,
  minHeight: 52,
  border: "1px solid rgba(0,180,219,.38)",
  borderRadius: 12,
  background: "rgba(0,180,219,.08)",
  color: "#FFFFFF",
  fontSize: 19,
  cursor: "pointer",
};

const voiceListeningButtonStyle = {
  background: "rgba(220,50,50,.18)",
  borderColor: "rgba(248,113,113,.7)",
};

const voiceEnabledButtonStyle = {
  background: "rgba(37,99,235,.24)",
  borderColor: "rgba(96,165,250,.65)",
};

const voiceStatusStyle = {
  marginTop: 7,
  color: "#9FB5CA",
  fontSize: 11,
  lineHeight: 1.4,
};

const thinkingStyle = {
  display: "flex",
  alignItems: "center",
  gap: 10,
  marginTop: 16,
  color: "#00B4DB",
  fontSize: 13,
};

const thinkingDotsStyle = {
  display: "inline-flex",
  alignItems: "center",
  gap: 5,
};

const thinkingDotStyle = {
  width: 7,
  height: 7,
  borderRadius: "50%",
  background: "#00B4DB",
  animation: "buddiAccountThinkingPulse 1.1s infinite ease-in-out",
};

const conversationStyle = {
  display: "grid",
  gap: 12,
  marginTop: 20,
};

const conversationCardStyle = {
  padding: 16,
  borderRadius: 14,
  border: "1px solid rgba(255,255,255,.12)",
  background: "rgba(255,255,255,.025)",
};

const questionStyle = {
  display: "flex",
  alignItems: "flex-start",
  gap: 10,
  color: "#FFFFFF",
  fontSize: 13,
  lineHeight: 1.5,
};

const youBadgeStyle = {
  display: "inline-grid",
  placeItems: "center",
  width: 28,
  height: 28,
  flex: "0 0 auto",
  borderRadius: 9,
  background: "rgba(37,99,235,.16)",
  color: "#00B4DB",
  fontSize: 9,
  fontWeight: 800,
  textTransform: "uppercase",
};

const answerStyle = {
  display: "flex",
  gap: 10,
  marginTop: 14,
  paddingTop: 14,
  borderTop: "1px solid rgba(255,255,255,.09)",
  color: "#B8C6D6",
  fontSize: 13,
  lineHeight: 1.6,
};

const buddiBadgeStyle = {
  display: "grid",
  placeItems: "center",
  width: 28,
  height: 28,
  flex: "0 0 auto",
  borderRadius: 9,
  background: "rgba(0,180,219,.10)",
};

const answerLineStyle = {
  minHeight: 20,
};

const bulletLineStyle = {
  display: "flex",
  gap: 8,
  minHeight: 20,
};

const bulletMarkerStyle = {
  color: "#00B4DB",
  fontWeight: 800,
};

const actionRowStyle = {
  display: "flex",
  flexWrap: "wrap",
  gap: 8,
  marginTop: 14,
};

const actionButtonStyle = {
  border: "1px solid rgba(0,180,219,.38)",
  borderRadius: 10,
  padding: "9px 11px",
  background: "rgba(0,180,219,.07)",
  color: "#FFFFFF",
  fontSize: 11,
  fontWeight: 700,
  cursor: "pointer",
};


const attentionCardStyle = {
  marginTop: 10,
  padding: 14,
  borderRadius: 14,
  border: "1px solid rgba(246,196,83,.34)",
  background: "rgba(245,158,11,.045)",
};

const financeAttentionCardStyle = {
  marginTop: 10,
  padding: 14,
  borderRadius: 14,
  border: "1px solid rgba(248,113,113,.34)",
  background: "rgba(220,50,50,.045)",
};


const proposalCardStyle = {
  marginTop: 20,
  padding: 16,
  borderRadius: 14,
  border: "1px solid rgba(37,99,235,.38)",
  background: "rgba(37,99,235,.07)",
};

const proposalListStyle = {
  display: "grid",
  gap: 9,
  marginTop: 12,
};

const urgencyBadgeStyle = {
  padding: "3px 7px",
  border: "1px solid",
  borderRadius: 999,
  background: "rgba(255,255,255,.025)",
  fontSize: 9,
  fontWeight: 800,
  letterSpacing: ".06em",
};

const proposalItemStyle = {
  display: "flex",
  justifyContent: "space-between",
  gap: 14,
  alignItems: "center",
  padding: 12,
  borderRadius: 11,
  border: "1px solid rgba(255,255,255,.10)",
  background: "rgba(255,255,255,.025)",
};

const actionMessageStyle = {
  marginTop: 10,
  padding: "9px 11px",
  borderRadius: 9,
  background: "rgba(0,180,219,.08)",
  border: "1px solid rgba(0,180,219,.24)",
  color: "#B8C6D6",
  fontSize: 11,
};

const privacyNoteStyle = {
  display: "flex",
  gap: 8,
  alignItems: "flex-start",
  marginTop: 20,
  padding: 13,
  borderRadius: 11,
  border: "1px solid rgba(255,255,255,.10)",
  background: "rgba(255,255,255,.02)",
  color: "#B8C6D6",
  fontSize: 11,
  lineHeight: 1.5,
};

const styleElement = typeof document !== "undefined" ? document.createElement("style") : null;
if (styleElement && !document.getElementById("bizziBuddiAccountThinkingStyles")) {
  styleElement.id = "bizziBuddiAccountThinkingStyles";
  styleElement.textContent = "@keyframes buddiAccountThinkingPulse { 0%, 80%, 100% { opacity: .25; transform: translateY(0) scale(.75); } 40% { opacity: 1; transform: translateY(-5px) scale(1.2); } }";
  document.head.appendChild(styleElement);
}
