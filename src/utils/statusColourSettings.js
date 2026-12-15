export const DEFAULT_APPOINTMENT_COLOURS = {
  appointment: "#1976D2",
  confirmed: "#166534",
  completed: "#6B7280",
  cancelled: "#9CA3AF",
  fitting: "#8B1E3F",
};

let settingsPromise;

function buildStatusColourSettings(source = {}) {
  const saved =
    source?.account?.statusColours ||
    source?.statusColours ||
    source;

  return {
    appointmentColours: {
      ...DEFAULT_APPOINTMENT_COLOURS,
      ...(saved?.appointmentColours ||
        source?.calendar?.eventColours ||
        {}),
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