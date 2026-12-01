"use client";

import { useEffect, useRef, useState } from "react";
import FullCalendar from "@fullcalendar/react";
import { Clock3, MapPin, UserRound } from "lucide-react";
import SessionDetailsDialog from "../calendar/session-details-dialog.jsx";
import timeGridPlugin from "@fullcalendar/react/timegrid";
import listPlugin from "@fullcalendar/react/list";
import breezyThemePlugin from "@fullcalendar/react/themes/breezy";
import {
  DEFAULT_SLOT_CONFIG,
  getCalendarVisibleRange,
  getCalendarTimeRange,
  getCalendarWeekSettings,
  getResponsiveCalendarView,
  getCourseColors,
  mergeBackToBackSessions,
} from "../calendar/sessions.mjs";
import { sessionsBySemester } from "../my-schedule/schedule.mjs";

// 24-hour labels, as the timetable is read in Italy.
const HOUR_LABEL = { hour: "2-digit", minute: "2-digit", hour12: false };

// The list view groups by day: keep the weekday heading, hide the date beside it.
function listDayHeaderClass(arg) {
  return arg.level > 0 ? "d-none" : "schedule-list-day";
}

function sessionToEvent(session) {
  const [background, color] = getCourseColors(session.course_id);

  const courseName = session.course_name || "Course";
  const roomCode = session.room_code || "Room not assigned";
  const teacherNames = session.teacher_names?.length ? session.teacher_names.join(", ") : "";
  const timeRange = `${session.start_time.slice(0, 5)}–${session.end_time.slice(0, 5)}`;

  return {
    id: String(session.id),
    title: [courseName, roomCode, timeRange, teacherNames].filter(Boolean).join(" | "),
    daysOfWeek: [(session.weekday + 1) % 7],
    startTime: session.start_time,
    endTime: session.end_time,
    backgroundColor: background,
    borderColor: color,
    textColor: color,
    extendedProps: {
      session,
      courseName,
      roomCode,
      teacherNames,
      timeRange,
      background,
      color,
    },
  };
}

function renderSession(info) {
  const { courseName, roomCode, teacherNames, timeRange, background, color } =
    info.event.extendedProps;

  return (
    <div
      className="calendar-event-content student-course-event personal-event"
      style={{
        "--course-background": background,
        "--course-color": color,
      }}
    >
      <strong className="calendar-event-title" title={courseName}>
        {courseName}
      </strong>
      <span className="personal-event-meta">
        <Clock3 size={11} aria-hidden="true" />{timeRange}
      </span>
      <span className="personal-event-meta">
        <MapPin size={11} aria-hidden="true" />{roomCode}
      </span>
      {teacherNames && <span className="personal-event-meta calendar-event-teachers">
        <UserRound size={11} aria-hidden="true" />{teacherNames}
      </span>}
    </div>
  );
}

export default function StudentCalendar({
  sessions = [],
  courses = [],
  published,
  slotConfig = DEFAULT_SLOT_CONFIG,
}) {
  const calendarRef = useRef(null);
  const [selectedSession, setSelectedSession] = useState(null);
  const [selectedSemester, setSelectedSemester] = useState(null);

  useEffect(() => {
    function syncCalendarView() {
      const calendar = calendarRef.current?.getApi();
      if (!calendar) return;

      const nextView = getResponsiveCalendarView(
        calendar.view.type,
        window.innerWidth < 768
      );

      if (nextView) calendar.changeView(nextView);
    }

    syncCalendarView();
    window.addEventListener("resize", syncCalendarView);

    return () => window.removeEventListener("resize", syncCalendarView);
  }, []);

  useEffect(() => {
    if (!selectedSession) return;

    function handleSessionKeyDown(event) {
      if (event.key === "Escape") {
        setSelectedSession(null);
      }
    }

    document.addEventListener("keydown", handleSessionKeyDown);

    return () => {
      document.removeEventListener("keydown", handleSessionKeyDown);
    };
  }, [selectedSession]);

  // First- and second-semester courses never run together: show one semester at a
  // time when the student has both. Without course data, show everything.
  const semesters = sessionsBySemester(sessions, courses);
  const current = semesters.find((group) => group.semester === selectedSemester) ?? semesters[0];
  const shown = semesters.length > 1 ? current.sessions : sessions;

  const workingDays = [...new Set([
    ...slotConfig.working_days,
    ...sessions.map((session) => session.weekday),
  ])].sort((first, second) => first - second);

  const { firstDay, hiddenDays } = getCalendarWeekSettings(workingDays);
  const visibleRange = getCalendarVisibleRange(slotConfig);
  const sessionRange = getCalendarTimeRange(sessions, slotConfig);
  const slotMinTime = [visibleRange.min, sessionRange.min].sort()[0];
  const slotMaxTime = [visibleRange.max, sessionRange.max].sort().at(-1);
  const events = mergeBackToBackSessions(shown).map(sessionToEvent);

  return (
    <section
      className="card campus-card timetable-card personal-calendar"
      aria-label="Personal weekly timetable"
    >
      <div className="timetable-calendar-heading personal-calendar-heading">
        <div>
          <h2>Weekly timetable</h2>
          <p>Your classes repeat every week. Select one to see its details.</p>
        </div>
        <div className="personal-calendar-status">
          {published !== undefined && <span
            className={`personal-calendar-badge ${published ? "is-published" : "is-draft"}`}>
            {published ? "Published" : "Unpublished"}
          </span>}
          <div className="schedule-count" aria-live="polite">
            <strong>{shown.length}</strong>
            <span>{shown.length === 1 ? "scheduled class" : "scheduled classes"}</span>
          </div>
        </div>
      </div>

      {semesters.length > 1 && <div className="schedule-semester-tabs" role="tablist" aria-label="Semester">
        {semesters.map((group) => <button key={group.semester} type="button" role="tab"
          aria-selected={group === current}
          className={`btn btn-sm ${group === current ? "btn-campus" : "btn-outline-secondary"}`}
          onClick={() => setSelectedSemester(group.semester)}>
          Semester {group.semester}
        </button>)}
      </div>}

      {/* The timetable repeats every week: weekday names only, no dates or navigation. */}
      <FullCalendar
        ref={calendarRef}
        plugins={[timeGridPlugin, listPlugin, breezyThemePlugin]}
        initialView="timeGridWeek"
        firstDay={firstDay}
        hiddenDays={hiddenDays}
        headerToolbar={{ left: "", center: "", right: "timeGridWeek,listWeek" }}
        buttonText={{ week: "Week", list: "List" }}
        dayHeaderFormat={{ weekday: "long" }}
        listDayFormat={{ weekday: "long" }}
        listDayHeaderInnerClass={listDayHeaderClass}
        slotHeaderFormat={HOUR_LABEL}
        eventTimeFormat={HOUR_LABEL}
        events={events}
        editable={false}
        selectable={false}
        eventStartEditable={false}
        eventDurationEditable={false}
        droppable={false}
        allDaySlot={false}
        slotMinTime={slotMinTime}
        slotMaxTime={slotMaxTime}
        slotDuration="00:30:00"
        slotHeaderInterval="01:00:00"
        slotMinHeight={30}
        slotEventOverlap={false}
        eventClass="timetable-session-event"
        slotLaneClass="calendar-empty-slot"
        height="auto"
        eventContent={renderSession}
        eventClick={(info) => setSelectedSession(info.event.extendedProps.session)}
        eventInteractive
      />
      {selectedSession && (
        <SessionDetailsDialog
          session={selectedSession}
          onClose={() => setSelectedSession(null)}
        />
      )}
    </section>
  );
}
