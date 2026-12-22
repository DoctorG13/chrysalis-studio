import test from "node:test";
import assert from "node:assert/strict";

import {
  SELECTABLE_APPOINTMENT_STATUSES,
  SYSTEM_APPOINTMENT_STATUSES,
  LEGACY_APPOINTMENT_STATUSES,
  normalizeAppointmentStatus,
  isKnownAppointmentStatus,
  isSelectableAppointmentStatus,
  isCancelledAppointmentStatus,
  appointmentStatusReservesTime,
} from "../shared/appointmentStatuses.js";

test("defines the six selectable appointment statuses in the agreed order", () => {
  assert.deepEqual(SELECTABLE_APPOINTMENT_STATUSES, [
    "New Job",
    "Work In Progress",
    "Fitting",
    "Pick Up",
    "Delivery",
    "Tasks",
  ]);
});

test("Cancelled is a system-only status", () => {
  assert.deepEqual(SYSTEM_APPOINTMENT_STATUSES, ["Cancelled"]);

  assert.equal(isSelectableAppointmentStatus("Cancelled"), false);
  assert.equal(isKnownAppointmentStatus("Cancelled"), true);
  assert.equal(isCancelledAppointmentStatus("Cancelled"), true);
});

test("recognises existing legacy appointment statuses", () => {
  assert.deepEqual(LEGACY_APPOINTMENT_STATUSES, [
    "Booked",
    "Pending",
    "Confirmed",
    "Scheduled",
    "Completed",
  ]);

  for (const status of LEGACY_APPOINTMENT_STATUSES) {
    assert.equal(isKnownAppointmentStatus(status), true);
    assert.equal(isSelectableAppointmentStatus(status), false);
  }
});

test("normalises known statuses without changing their meaning", () => {
  assert.equal(normalizeAppointmentStatus("new job"), "New Job");
  assert.equal(normalizeAppointmentStatus("WORK IN PROGRESS"), "Work In Progress");
  assert.equal(normalizeAppointmentStatus("fitting"), "Fitting");
  assert.equal(normalizeAppointmentStatus("pick up"), "Pick Up");
  assert.equal(normalizeAppointmentStatus("delivery"), "Delivery");
  assert.equal(normalizeAppointmentStatus("tasks"), "Tasks");
  assert.equal(normalizeAppointmentStatus("cancelled"), "Cancelled");
  assert.equal(normalizeAppointmentStatus("completed"), "Completed");
});

test("trims whitespace and preserves unrecognised values", () => {
  assert.equal(normalizeAppointmentStatus("  Delivery  "), "Delivery");
  assert.equal(normalizeAppointmentStatus("  Custom Status  "), "Custom Status");
  assert.equal(normalizeAppointmentStatus(""), "");
  assert.equal(normalizeAppointmentStatus(null), "");
});

test("only the six agreed statuses are selectable", () => {
  for (const status of SELECTABLE_APPOINTMENT_STATUSES) {
    assert.equal(isSelectableAppointmentStatus(status), true);
  }

  assert.equal(isSelectableAppointmentStatus("Booked"), false);
  assert.equal(isSelectableAppointmentStatus("Completed"), false);
  assert.equal(isSelectableAppointmentStatus("Cancelled"), false);
  assert.equal(isSelectableAppointmentStatus("Unknown"), false);
});

test("all statuses other than Cancelled reserve scheduled time", () => {
  for (const status of SELECTABLE_APPOINTMENT_STATUSES) {
    assert.equal(appointmentStatusReservesTime(status), true, status);
  }

  for (const status of LEGACY_APPOINTMENT_STATUSES) {
    assert.equal(appointmentStatusReservesTime(status), true, status);
  }

  assert.equal(appointmentStatusReservesTime("Cancelled"), false);
  assert.equal(appointmentStatusReservesTime("cancelled"), false);
});

test("recognises only Cancelled as the cancellation status", () => {
  assert.equal(isCancelledAppointmentStatus("Cancelled"), true);
  assert.equal(isCancelledAppointmentStatus("Completed"), false);
  assert.equal(isCancelledAppointmentStatus("Pending"), false);
  assert.equal(isCancelledAppointmentStatus("Delivery"), false);
});
