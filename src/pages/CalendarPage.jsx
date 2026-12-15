import { useEffect, useMemo, useRef, useState } from "react";
import CalendarToolbar from "../features/calendar/CalendarToolbar";
import CalendarGrid from "../features/calendar/CalendarGrid";
import CalendarWeekView from "../features/calendar/CalendarWeekView";
import TodayView from "../features/calendar/TodayView";
import ChrysalisActionButton from "../features/calendar/ChrysalisActionButton";
import AppointmentEditor from "../features/calendar/AppointmentEditor";
import { useChrysalis } from "../context/ChrysalisProvider";
import { loadStatusColourSettings } from "../utils/statusColourSettings";
import {
  buildCalendar,
  endOfMonth,
  monthLabel,
  nextMonth,
  previousMonth,
  sameDay,
  startOfMonth,
} from "../features/calendar/calendarUtils";

const NAV_HEIGHT = 54;
const NAV_GAP = 12;

function getScrollContainer(element) {
  let current = element?.parentElement;

  while (current) {
    const style = window.getComputedStyle(current);

    if (
      /(auto|scroll)/.test(style.overflowY) &&
      current.scrollHeight > current.clientHeight
    ) {
      return current;
    }

    current = current.parentElement;
  }

  return (
    document.scrollingElement ||
    document.documentElement
  );
}

function scrollToElement(
  element,
  offset = NAV_HEIGHT + NAV_GAP
) {
  if (!element) return;

  const container = getScrollContainer(element);
  const elementRect =
    element.getBoundingClientRect();

  const containerRect =
    container === document.scrollingElement ||
    container === document.documentElement
      ? { top: 0 }
      : container.getBoundingClientRect();

  const targetTop =
    container.scrollTop +
    (elementRect.top - containerRect.top) -
    offset;

  container.scrollTo({
    top: Math.max(0, targetTop),
    behavior: "smooth",
  });
}

function parseCalendarDate(value) {
  if (!value) return null;

  if (
    typeof value === "string" &&
    /^\d{2}\/\d{2}\/\d{4}$/.test(value)
  ) {
    const [day, month, year] = value
      .split("/")
      .map(Number);

    return new Date(
      year,
      month - 1,
      day
    );
  }

  if (
    typeof value === "string" &&
    /^\d{4}-\d{2}-\d{2}/.test(value)
  ) {
    const [year, month, day] = value
      .slice(0, 10)
      .split("-")
      .map(Number);

    return new Date(
      year,
      month - 1,
      day
    );
  }

  const date = new Date(value);

  return Number.isNaN(date.getTime())
    ? null
    : date;
}

function clientName(client) {
  if (!client) return "";

  if (client.name) {
    return client.name;
  }

  return [
    client.firstName,
    client.lastName,
  ]
    .filter(Boolean)
    .join(" ");
}

function addDays(value, days) {
  const date = new Date(value);
  date.setDate(date.getDate() + days);
  return date;
}

export default function CalendarPage({
  clients = [],
  jobs = [],
  navigation,
}) {
  const [displayMonth, setDisplayMonth] =
    useState(new Date());

  const [selectedDate, setSelectedDate] =
    useState(new Date());

  const [weekDate, setWeekDate] =
    useState(new Date());

  const [calendarMode, setCalendarMode] =
    useState("month");

  const [isScrolled, setIsScrolled] =
    useState(false);

  const [
    appointmentEditor,
    setAppointmentEditor,
  ] = useState(null);

  const pageRef = useRef(null);
  const todayRef = useRef(null);
  const calendarRef = useRef(null);
  const resultsRef = useRef(null);
  const scrollContainerRef =
    useRef(null);

  const {
    openClient,
    openJob,
    createAppointment,
    updateAppointment,
    deleteAppointment,
    updateJob,
  } = useChrysalis();

  const [statusColourSettings, setStatusColourSettings] = useState({
    appointmentColours: {},
  });
  const [legendOpen, setLegendOpen] = useState(() => {
    try {
      return window.localStorage.getItem("chrysalis-calendar-status-legend-hidden") !== "true";
    } catch {
      return true;
    }
  });

  const today = new Date();

  useEffect(() => {
    let active = true;

    const applySettings = (loaded) => {
      if (active) setStatusColourSettings(loaded);
    };

    loadStatusColourSettings().then(applySettings);

    const handleSettingsUpdate = (event) => {
      if (event?.detail) {
        applySettings(event.detail);
      } else {
        loadStatusColourSettings({ force: true }).then(applySettings);
      }
    };

    window.addEventListener(
      "chrysalis-status-colours-updated",
      handleSettingsUpdate
    );

    return () => {
      active = false;
      window.removeEventListener(
        "chrysalis-status-colours-updated",
        handleSettingsUpdate
      );
    };
  }, []);

  useEffect(() => {
    try {
      window.localStorage.setItem(
        "chrysalis-calendar-status-legend-hidden",
        legendOpen ? "false" : "true"
      );
    } catch {
      // Preference persistence is optional if browser storage is unavailable.
    }
  }, [legendOpen]);

  useEffect(() => {
    if (!navigation?.token || navigation.page !== "calendar") return;

    const label = String(navigation.label || "").toLowerCase();
    if (label === "today") {
      goToday();
      window.setTimeout(scrollToToday, 0);
    } else if (label === "calendar") {
      window.setTimeout(scrollToCalendar, 0);
    } else if (["appointments", "fittings"].includes(label)) {
      window.setTimeout(scrollToSelectedDay, 0);
    }
  }, [navigation?.token, navigation?.page, navigation?.label]);



  const calendarDays = useMemo(
    () => buildCalendar(displayMonth),
    [displayMonth]
  );

  const monthStart =
    startOfMonth(displayMonth);

  const monthEnd =
    endOfMonth(displayMonth);

  useEffect(() => {
    const container =
      getScrollContainer(
        pageRef.current
      );

    scrollContainerRef.current =
      container;

    const handleScroll = () => {
      setIsScrolled(
        container.scrollTop > 160
      );
    };

    handleScroll();

    container.addEventListener(
      "scroll",
      handleScroll,
      {
        passive: true,
      }
    );

    return () => {
      container.removeEventListener(
        "scroll",
        handleScroll
      );
    };
  }, []);

  function goPrevious() {
    if (calendarMode === "week") {
      setWeekDate((value) =>
        addDays(value, -7)
      );

      return;
    }

    setDisplayMonth(
      previousMonth(displayMonth)
    );
  }

  function goNext() {
    if (calendarMode === "week") {
      setWeekDate((value) =>
        addDays(value, 7)
      );

      return;
    }

    setDisplayMonth(
      nextMonth(displayMonth)
    );
  }

  function selectDate(date) {
    const nextDate = new Date(date);

    setSelectedDate(nextDate);
    setWeekDate(nextDate);

    window.requestAnimationFrame(() => {
      window.requestAnimationFrame(() => {
        scrollToElement(
          resultsRef.current
        );
      });
    });
  }

  function goToday() {
    const now = new Date();

    setDisplayMonth(now);
    setWeekDate(now);
    setSelectedDate(now);

    window.requestAnimationFrame(() => {
      scrollToElement(
        calendarRef.current
      );
    });
  }

  function scrollToToday() {
    scrollToElement(todayRef.current);
  }

  function scrollToCalendar() {
    scrollToElement(calendarRef.current);
  }

  function scrollToSelectedDay() {
    scrollToElement(resultsRef.current);
  }

  function scrollToTop() {
    const container =
      scrollContainerRef.current ||
      getScrollContainer(
        pageRef.current
      );

    container.scrollTo({
      top: 0,
      behavior: "smooth",
    });
  }

  function getEventsForDate(date) {
    const events = [];

    clients.forEach((client) => {
      const name = clientName(client);

      (client.appointments || []).forEach(
        (appointment) => {
          const appointmentDate =
            parseCalendarDate(
              appointment.date
            );

          if (
            !appointmentDate ||
            !sameDay(
              appointmentDate,
              date
            )
          ) {
            return;
          }

          const appointmentType =
            appointment.title ||
            appointment.type ||
            "Appointment";

          events.push({
            id: appointment.id,
            type: "appointment",
            client,
            clientName: name,
            appointment,
            calendarColours: statusColourSettings.appointmentColours,
            icon: "📅",
            colour: ["confirmed", "booked"].includes(String(appointment.status || "").trim().toLowerCase())
              ? statusColourSettings.appointmentColours.confirmed || "#166534"
              : String(appointment.status || "").trim().toLowerCase() === "completed"
                ? statusColourSettings.appointmentColours.completed || "#6B7280"
                : String(appointment.status || "").trim().toLowerCase() === "cancelled"
                  ? statusColourSettings.appointmentColours.cancelled || "#9CA3AF"
                  : statusColourSettings.appointmentColours.appointment || "#1976D2",
            label:
              name || "Appointment",
            subLabel:
              appointmentType,
          });
        }
      );

      (client.fittings || []).forEach(
        (fitting) => {
          const fittingDate =
            parseCalendarDate(
              fitting.date
            );

          if (
            !fittingDate ||
            !sameDay(
              fittingDate,
              date
            )
          ) {
            return;
          }

          events.push({
            id: fitting.id,
            type: "fitting",
            client,
            clientName: name,
            fitting,
            icon: "👗",
            colour: statusColourSettings.appointmentColours.fitting || "#8B1E3F",
            label:
              name || "Fitting",
            subLabel:
              fitting.title ||
              "Fitting",
          });
        }
      );
    });

    jobs.forEach((job) => {
      const due =
        parseCalendarDate(
          job.dueDate
        );

      if (
        !due ||
        !sameDay(due, date)
      ) {
        return;
      }

      const client =
        clients.find(
          (candidate) =>
            String(candidate.id) ===
            String(job.clientId)
        );

      const name =
        clientName(client);

      const jobTitle =
        job.title ||
        job.name ||
        "Job";

      events.push({
        id: job.id,
        type: "job",
        client,
        clientName: name,
        jobId: job.id,
        job,
        icon: "✂️",
        colour: "#8B1E3F",
        label:
          name || "Job",
        subLabel:
          jobTitle,
      });
    });

    return events;
  }

  function openNewAppointment(
    date = selectedDate
  ) {
    const target = new Date(date);

    setAppointmentEditor({
      appointment: null,
      date: target
        .toISOString()
        .slice(0, 10),
    });
  }

  function openExistingAppointment(
    appointment
  ) {
    if (!appointment) return;

    setAppointmentEditor({
      appointment,
      date: appointment.date,
    });
  }

  function handleOpenJob(
    client,
    job
  ) {
    if (!job) return;

    const resolvedClient =
      client ||
      clients.find(
        (candidate) =>
          String(candidate.id) ===
          String(job.clientId)
      );

    if (resolvedClient) {
      openJob(
        resolvedClient,
        job.id
      );

      return;
    }

    openJob(
      null,
      job.id
    );
  }

  async function handleRescheduleAppointment(
    appointment,
    changes
  ) {
    if (
      !appointment ||
      !changes
    ) {
      return;
    }

    await updateAppointment({
      ...appointment,
      date: changes.date,
      time:
        changes.time ||
        appointment.time ||
        "09:00",
    });
  }

  async function handleRescheduleJob(
    job,
    changes
  ) {
    if (
      !job ||
      !changes
    ) {
      return;
    }

    await updateJob({
      ...job,
      dueDate: changes.date,
    });
  }

  async function handleRescheduleEvent(
    event
  ) {
    if (!event) return;

    if (
      event.type ===
      "appointment"
    ) {
      const appointment =
        clients
          .flatMap(
            (client) =>
              client.appointments ||
              []
          )
          .find(
            (item) =>
              String(item.id) ===
              String(event.id)
          );

      if (appointment) {
        await handleRescheduleAppointment(
          appointment,
          {
            date: event.date,
            time:
              appointment.time ||
              "09:00",
          }
        );
      }

      return;
    }

    if (
      event.type === "job"
    ) {
      const job = jobs.find(
        (item) =>
          String(item.id) ===
          String(event.id)
      );

      if (job) {
        await handleRescheduleJob(
          job,
          {
            date: event.date,
          }
        );
      }
    }
  }

  const selectedEvents =
    getEventsForDate(
      selectedDate
    );

  return (
    <div
      ref={pageRef}
      style={{
        position: "relative",
      }}
    >
      <div
        style={navigationShellStyle}
        aria-label="Calendar section navigation"
      >
        <ChrysalisActionButton
          onClick={() =>
            openNewAppointment(
              calendarMode === "week"
                ? weekDate
                : selectedDate
            )
          }
          variant="accent"
        >
          ➕ Add Appointment
        </ChrysalisActionButton>

        <ChrysalisActionButton
          onClick={scrollToTop}
        >
          ↑ Top
        </ChrysalisActionButton>

        <ChrysalisActionButton
          onClick={scrollToToday}
        >
          📅 Today
        </ChrysalisActionButton>

        <ChrysalisActionButton
          onClick={scrollToCalendar}
        >
          📅 Calendar
        </ChrysalisActionButton>

        <ChrysalisActionButton
          onClick={scrollToSelectedDay}
        >
          📍 Selected Day
        </ChrysalisActionButton>
      </div>

      <div
        ref={todayRef}
        style={{
          scrollMarginTop:
            NAV_HEIGHT +
            NAV_GAP,
        }}
      >
        <TodayView
          clients={clients}
          jobs={jobs}
          today={today}
          onOpenClient={
            openClient
          }
          onOpenJob={
            openJob
          }
        />
      </div>

      <div
        ref={calendarRef}
        style={{
          position: "relative",
          marginTop: 8,
          marginBottom: 16,
          scrollMarginTop:
            NAV_HEIGHT +
            NAV_GAP,
        }}
      >
        <CalendarToolbar
          monthLabel={
            calendarMode ===
            "week"
              ? "Week View"
              : monthLabel(
                  displayMonth
                )
          }
          onPrevious={
            goPrevious
          }
          onToday={goToday}
          onNext={goNext}
          onAddAppointment={() =>
            openNewAppointment(
              calendarMode ===
                "week"
                ? weekDate
                : selectedDate
            )
          }
        />

        <div
          style={
            modeSwitchStyle
          }
          aria-label="Calendar view"
        >
          <ChrysalisActionButton
            onClick={() =>
              setCalendarMode(
                "month"
              )
            }
            variant={
              calendarMode ===
              "month"
                ? "accent"
                : "default"
            }
          >
            📅 Month
          </ChrysalisActionButton>

          <ChrysalisActionButton
            onClick={() =>
              setCalendarMode(
                "week"
              )
            }
            variant={
              calendarMode ===
              "week"
                ? "accent"
                : "default"
            }
          >
            ☷ Week
          </ChrysalisActionButton>
        </div>
      </div>

      {calendarMode ===
        "month" && (
        <CalendarGrid
          calendarDays={
            calendarDays
          }
          monthStart={
            monthStart
          }
          monthEnd={
            monthEnd
          }
          today={today}
          selectedDate={
            selectedDate
          }
          onSelectDate={
            selectDate
          }
          getEventsForDate={
            getEventsForDate
          }
          sameDay={sameDay}
          onOpenAppointment={
            openExistingAppointment
          }
          onOpenJob={
            handleOpenJob
          }
          onOpenClient={
            openClient
          }
          onRescheduleEvent={
            handleRescheduleEvent
          }
        />
      )}

      {calendarMode ===
        "week" && (
        <CalendarWeekView
          weekDate={
            weekDate
          }
          clients={
            clients
          }
          jobs={jobs}
          appointmentColours={statusColourSettings.appointmentColours}
          onSelectDate={
            selectDate
          }
          onOpenAppointment={
            openExistingAppointment
          }
          onOpenClient={
            openClient
          }
          onOpenJob={
            handleOpenJob
          }
          onNewAppointment={
            openNewAppointment
          }
          onPreviousWeek={() =>
            setWeekDate(
              (value) =>
                addDays(
                  value,
                  -7
                )
            )
          }
          onNextWeek={() =>
            setWeekDate(
              (value) =>
                addDays(
                  value,
                  7
                )
            )
          }
          onToday={
            goToday
          }
          onRescheduleEvent={
            handleRescheduleEvent
          }
          onRescheduleAppointment={
            handleRescheduleAppointment
          }
          onRescheduleJob={
            handleRescheduleJob
          }
        />
      )}

      <div
        ref={resultsRef}
        style={{
          scrollMarginTop:
            NAV_HEIGHT +
            NAV_GAP,
          marginTop: 30,
          background:
            "#FFFFFF",
          border:
            "1px solid #DDDDDD",
          borderRadius: 12,
          padding: 20,
        }}
      >
        <div
          style={{
            display: "flex",
            alignItems:
              "center",
            justifyContent:
              "space-between",
            gap: 16,
            marginBottom: 12,
            flexWrap:
              "wrap",
          }}
        >
          <div>
            <h3
              style={{
                margin: 0,
              }}
            >
              Selected Day
            </h3>

            <p
              style={{
                color:
                  "#666",
                margin:
                  "6px 0 0",
              }}
            >
              {selectedDate.toLocaleDateString(
                "en-AU",
                {
                  weekday:
                    "long",
                  day: "numeric",
                  month:
                    "long",
                  year:
                    "numeric",
                }
              )}
            </p>
          </div>

          <div
            style={{
              display:
                "flex",
              gap: 8,
              flexWrap:
                "wrap",
            }}
          >
            <ChrysalisActionButton
              onClick={() =>
                openNewAppointment(
                  selectedDate
                )
              }
              variant="accent"
            >
              ➕ Appointment
            </ChrysalisActionButton>

            <ChrysalisActionButton
              onClick={
                scrollToCalendar
              }
            >
              ← Back to Calendar
            </ChrysalisActionButton>
          </div>
        </div>

        {selectedEvents.length ===
        0 ? (
          <p
            style={{
              color:
                "#999999",
              fontStyle:
                "italic",
            }}
          >
            No appointments,
            fittings or jobs
            scheduled.
          </p>
        ) : (
          selectedEvents.map(
            (
              event,
              index
            ) => {
              const appointment =
                event.type ===
                "appointment"
                  ? event.appointment
                  : null;

              return (
                <div
                  key={
                    event.id ||
                    event.jobId ||
                    index
                  }
                  style={
                    eventCardStyle
                  }
                >
                  <span
                    style={{
                      fontSize: 20,
                    }}
                  >
                    {
                      event.icon
                    }
                  </span>

                  <div
                    style={{
                      minWidth: 0,
                      flex: 1,
                    }}
                  >
                    <div
                      style={{
                        fontWeight:
                          700,
                      }}
                    >
                      {
                        event.label
                      }
                    </div>

                    <div
                      style={{
                        color:
                          "#666",
                        fontSize:
                          13,
                        marginTop:
                          3,
                      }}
                    >
                      {
                        event.subLabel
                      }

                      {appointment?.time
                        ? ` • ${appointment.time}`
                        : ""}
                    </div>

                    {appointment?.location && (
                      <div
                        style={{
                          color:
                            "#777",
                          fontSize:
                            12,
                          marginTop:
                            3,
                        }}
                      >
                        📍{" "}
                        {
                          appointment.location
                        }
                      </div>
                    )}
                  </div>

                  <div
                    style={{
                      display:
                        "flex",
                      gap: 7,
                      flexWrap:
                        "wrap",
                      justifyContent:
                        "flex-end",
                    }}
                  >
                    {event.type ===
                      "appointment" && (
                      <ChrysalisActionButton
                        onClick={() =>
                          openExistingAppointment(
                            appointment
                          )
                        }
                      >
                        Edit
                      </ChrysalisActionButton>
                    )}

                    {event.type ===
                      "job" && (
                      <ChrysalisActionButton
                        onClick={() =>
                          handleOpenJob(
                            event.client,
                            event.job
                          )
                        }
                        variant="accent"
                      >
                        Open →
                      </ChrysalisActionButton>
                    )}

                    {event.client &&
                      event.type !==
                        "job" && (
                      <ChrysalisActionButton
                        onClick={() =>
                          openClient(
                            event.client
                          )
                        }
                        variant="accent"
                      >
                        Open →
                      </ChrysalisActionButton>
                    )}
                  </div>
                </div>
              );
            }
          )
        )}
      </div>

      {isScrolled && (
        <div
          style={{
            position:
              "fixed",
            right: 30,
            bottom: 24,
            zIndex: 100,
          }}
        >
          <ChrysalisActionButton
            onClick={
              scrollToTop
            }
          >
            ↑ Back to Top
          </ChrysalisActionButton>
        </div>
      )}

      {appointmentEditor && (
        <AppointmentEditor
          clients={clients}
          jobs={jobs}
          appointment={
            appointmentEditor.appointment
          }
          defaultDate={
            appointmentEditor.date
          }
          onSave={async (
            appointment
          ) =>
            appointment.id
              ? updateAppointment(
                  appointment
                )
              : createAppointment(
                  appointment
                )
          }
          onDelete={
            deleteAppointment
          }
          onClose={() =>
            setAppointmentEditor(
              null
            )
          }
        />
      )}

      {legendOpen ? (
        <div
          style={{
            position: "absolute",
            right: 12,
            bottom: 12,
            zIndex: 60,
            width: "min(270px, calc(100% - 24px))",
            maxHeight: 230,
            overflowY: "auto",
            padding: "11px 13px",
            border: "1px solid rgba(210,216,220,.9)",
            borderRadius: 11,
            background: "rgba(255,255,255,.94)",
            boxShadow: "0 5px 18px rgba(31,41,51,.12)",
            backdropFilter: "blur(8px)",
            fontSize: 11,
          }}
        >
          <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 8, marginBottom: 7 }}>
            <strong style={{ color: "#2F3A3F" }}>Calendar colour key</strong>
            <button type="button" onClick={() => setLegendOpen(false)} aria-label="Hide calendar colour key" style={{ border: 0, background: "transparent", color: "#687178", cursor: "pointer", fontSize: 16, lineHeight: 1 }}>×</button>
          </div>
          {[
            ["Scheduled appointment", statusColourSettings.appointmentColours.appointment || "#1976D2"],
            ["Confirmed appointment", statusColourSettings.appointmentColours.confirmed || "#166534"],
            ["Completed appointment", statusColourSettings.appointmentColours.completed || "#6B7280"],
            ["Cancelled appointment", statusColourSettings.appointmentColours.cancelled || "#9CA3AF"],
            ["Fitting", statusColourSettings.appointmentColours.fitting || "#8B1E3F"],
          ].map(([label, colour]) => (
            <div key={label} style={{ display: "flex", alignItems: "center", gap: 8, padding: "3px 0", color: "#4B555B" }}>
              <span style={{ width: 9, height: 9, flex: "0 0 9px", borderRadius: "50%", background: colour }} />
              <span>{label}</span>
            </div>
          ))}
        </div>
      ) : (
        <button
          type="button"
          onClick={() => setLegendOpen(true)}
          title="Show calendar colour key"
          aria-label="Show calendar colour key"
          style={{
            position: "absolute",
            right: 12,
            bottom: 12,
            zIndex: 60,
            width: 36,
            height: 36,
            border: "1px solid #D9DEE2",
            borderRadius: "50%",
            background: "rgba(255,255,255,.94)",
            color: "#59636A",
            boxShadow: "0 3px 12px rgba(31,41,51,.12)",
            cursor: "pointer",
            fontSize: 17,
          }}
        >
          ⓘ
        </button>
      )}
    </div>
  );
}

const navigationShellStyle = {
  position: "sticky",
  top: -30,
  zIndex: 50,
  display: "flex",
  flexWrap: "wrap",
  gap: 6,
  padding: 7,
  marginBottom: 18,
  background: "#FFFFFF",
  border: "1px solid #E1E4E7",
  borderRadius: 10,
  boxShadow:
    "0 2px 8px rgba(0,0,0,0.08)",
};

const modeSwitchStyle = {
  display: "flex",
  gap: 6,
  marginTop: 8,
  paddingTop: 8,
  borderTop:
    "1px solid #E7EAEC",
};

const eventCardStyle = {
  display: "flex",
  alignItems:
    "flex-start",
  gap: 12,
  padding:
    "14px 16px",
  marginBottom: 10,
  borderLeft:
    "5px solid #8B1E3F",
  background:
    "#F8F8F8",
  borderRadius: 8,
};