export const SELECTABLE_APPOINTMENT_STATUSES = Object.freeze([
  "New Job",
  "Work In Progress",
  "Fitting",
  "Pick Up",
  "Delivery",
  "Tasks",
]);

export const SYSTEM_APPOINTMENT_STATUSES = Object.freeze([
  "Cancelled",
]);

export const LEGACY_APPOINTMENT_STATUSES = Object.freeze([
  "Booked",
  "Pending",
  "Confirmed",
  "Scheduled",
  "Completed",
]);

const STATUS_LOOKUP = new Map(
  [
    ...SELECTABLE_APPOINTMENT_STATUSES,
    ...SYSTEM_APPOINTMENT_STATUSES,
    ...LEGACY_APPOINTMENT_STATUSES,
  ].map((status) => [status.toLowerCase(), status])
);

export function normalizeAppointmentStatus(status) {
  const value = String(status ?? "").trim();

  if (!value) return "";

  return STATUS_LOOKUP.get(value.toLowerCase()) || value;
}

export function isKnownAppointmentStatus(status) {
  const value = String(status ?? "").trim().toLowerCase();

  return STATUS_LOOKUP.has(value);
}

export function isSelectableAppointmentStatus(status) {
  const normalized = normalizeAppointmentStatus(status);

  return SELECTABLE_APPOINTMENT_STATUSES.includes(normalized);
}

export function isCancelledAppointmentStatus(status) {
  return normalizeAppointmentStatus(status) === "Cancelled";
}

export function appointmentStatusReservesTime(status) {
  return !isCancelledAppointmentStatus(status);
}
