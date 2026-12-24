export const DEFAULT_APPOINTMENT_COLOURS = {
  appointment: "#1976D2",
  confirmed: "#166534",
  completed: "#6B7280",

  newJob: "#1976D2",
  workInProgress: "#D97706",
  fittingStatus: "#7C3AED",
  pickUp: "#0F766E",
  delivery: "#4F46E5",
  tasks: "#64748B",

  cancelled: "#9CA3AF",

  // Separate colour for client.fittings calendar events.
  fitting: "#8B1E3F",
};

export function getAppointmentStatusColourKey(status) {
  switch (String(status ?? "").trim().toLowerCase()) {
    case "new job":
      return "newJob";
    case "work in progress":
      return "workInProgress";
    case "fitting":
      return "fittingStatus";
    case "pick up":
      return "pickUp";
    case "delivery":
      return "delivery";
    case "tasks":
      return "tasks";
    case "cancelled":
      return "cancelled";
    case "confirmed":
    case "booked":
      return "confirmed";
    case "completed":
      return "completed";
    default:
      return "appointment";
  }
}

export function getAppointmentStatusColour(status, colours = {}) {
  const key = getAppointmentStatusColourKey(status);

  return (
    colours[key] ||
    DEFAULT_APPOINTMENT_COLOURS[key] ||
    colours.appointment ||
    DEFAULT_APPOINTMENT_COLOURS.appointment
  );
}

let settingsPromise;

function buildStatusColourSettings(source = {}) {
  const saved =
    source?.account?.statusColours ||
    source?.statusColours ||
    source;

  const savedColours =
    saved?.appointmentColours ||
    source?.calendar?.eventColours ||
    {};

  return {
    appointmentColours: {
      ...DEFAULT_APPOINTMENT_COLOURS,
      ...savedColours,

      // Preserve the legacy appointment colour for New Job
      // accounts that have not saved a newJob colour yet.
      newJob:
        savedColours.newJob ??
        savedColours.appointment ??
        DEFAULT_APPOINTMENT_COLOURS.newJob,
    },
  };
}

export function updateStatusColourSettings(settings) {
  const updated = buildStatusColourSettings(settings);
  settingsPromise = Promise.resolve(updated);

  if (typeof window !== "undefined") {
    window.dispatchEvent(
      new CustomEvent("chrysalis-status-colours-updated", {
        detail: updated,
      })
    );
  }

  return updated;
}

export function loadStatusColourSettings({ force = false } = {}) {
  if (force) settingsPromise = null;

  if (!settingsPromise) {
    settingsPromise = fetch("/api/bizzibuddi/auth/me", {
      credentials: "same-origin",
      headers: { Accept: "application/json" },
    })
      .then((response) => {
        if (!response.ok) {
          throw new Error(
            `Authenticated account request failed (${response.status})`
          );
        }

        return response.json();
      })
      .then((payload) => {
        if (
          payload?.authenticated !== true ||
          !payload?.account
        ) {
          throw new Error(
            "Authenticated account with appointment colours was not returned."
          );
        }

        return buildStatusColourSettings(payload);
      })
      .catch((error) => {
        settingsPromise = null;
        console.error(
          "Unable to load calendar appointment colours.",
          error
        );

        return {
          appointmentColours: {
            ...DEFAULT_APPOINTMENT_COLOURS,
          },
        };
      });
  }

  return settingsPromise;
}