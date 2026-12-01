"use client";

import { useEffect, useState } from "react";
import FullCalendar from "@fullcalendar/react";
import SessionDetailsDialog from "../calendar/session-details-dialog.jsx";
import SessionCard from "../calendar/session-card.jsx";
import timeGridPlugin from "@fullcalendar/react/timegrid";
import listPlugin from "@fullcalendar/react/list";
import breezyThemePlugin from "@fullcalendar/react/themes/breezy";
import { apiRequest } from "../../lib/api.js";
import { CalendarSkeleton } from "../components/loading.jsx";
import {
  DEFAULT_SLOT_CONFIG, SESSION_PAGE_SIZE, getCalendarVisibleRange, getCalendarTimeRange, getCalendarWeekSettings,
} from "../calendar/sessions.mjs";
import { PREFERENCE_LABELS, eventsFromSessions, sessionsBySemester } from "./schedule.mjs";

// List view day headers: level 0 is the weekday name, level 1 the date. Hide the
// date, and style every weekday the same, so "today" gets no highlight either.
// 24-hour labels, as the timetable is read in Italy.
const HOUR_LABEL = { hour: "2-digit", minute: "2-digit", hour12: false };

export function listDayHeaderClass(arg) {
  return arg.level > 0 ? "d-none" : "schedule-list-day";
}

// KAN-58: read-only week of the teacher's published sessions (KAN-71). For a
// teacher, GET /timetable/sessions only returns the published timetable.
export default function TeacherSchedule({ teacherId, preferencesRevision = 0 }) {
  const [sessions, setSessions] = useState(null);
  const [slotConfig, setSlotConfig] = useState(DEFAULT_SLOT_CONFIG);
  const [entries, setEntries] = useState([]);
  const [courses, setCourses] = useState([]);
  const [selectedSemester, setSelectedSemester] = useState(null);
  const [selectedSession, setSelectedSession] = useState(null);
  const [error, setError] = useState("");

  useEffect(() => {
    if (!selectedSession) return undefined;

    function handleKeyDown(event) {
      if (event.key === "Escape") setSelectedSession(null);
    }

    document.addEventListener("keydown", handleKeyDown);
    return () => document.removeEventListener("keydown", handleKeyDown);
  }, [selectedSession]);

  useEffect(() => {
    let active = true;
    Promise.all([
      apiRequest(`/timetable/sessions?teacher_id=${teacherId}&page_size=${SESSION_PAGE_SIZE}`),
      apiRequest("/slot-config"),
      apiRequest("/courses"),
    ]).then(([rows, config, courseRows]) => {
      if (!active) return;
      setSessions(rows);
      setSlotConfig(config);
      setCourses(courseRows);
    }).catch((failure) => { if (active) setError(failure.message); });
    return () => { active = false; };
  }, [teacherId]);

  // Reloaded after each save of the availability grid, so the markers stay current.
  useEffect(() => {
    let active = true;
    apiRequest(`/teachers/${teacherId}/availability`)
      .then((rows) => { if (active) setEntries(rows); })
      .catch(() => { if (active) setEntries([]); });
    return () => { active = false; };
  }, [teacherId, preferencesRevision]);

  if (error) {
    return <div className="alert alert-warning timetable-alert" role="alert">Could not load your schedule: {error}</div>;
  }
  if (sessions === null) {
    return <section className="card campus-card timetable-card teacher-schedule" aria-label="My weekly classes">
      <CalendarSkeleton label="Loading your schedule…" />
    </section>;
  }
  if (!sessions.length) {
    return <div className="empty-calendar mb-3">
      <span className="empty-calendar-icon" aria-hidden="true">{"▦"}</span>
      <span><strong>No timetable published yet</strong>
        <small>Your weekly classes will appear here once the timetable is published.</small></span>
    </div>;
  }

  const { firstDay, hiddenDays } = getCalendarWeekSettings(slotConfig.working_days);
  const visibleRange = getCalendarVisibleRange(slotConfig);
  const sessionRange = getCalendarTimeRange(sessions, slotConfig);
  const slotMinTime = [visibleRange.min, sessionRange.min].sort()[0];
  const slotMaxTime = [visibleRange.max, sessionRange.max].sort().at(-1);
  const semesters = sessionsBySemester(sessions, courses);
  const current = semesters.find((group) => group.semester === selectedSemester) ?? semesters[0];
  const currentSessions = current?.sessions ?? sessions;

  return <section className="card campus-card timetable-card teacher-schedule personal-calendar" aria-label="My weekly classes">
    <div className="timetable-calendar-heading personal-calendar-heading">
      <div>
        <h2>Weekly timetable</h2>
        <p>Your scheduled classes and rooms.</p>
      </div>
      <div className="schedule-count" aria-live="polite">
        <strong>{currentSessions.length}</strong>
        <span>{currentSessions.length === 1 ? "scheduled class" : "scheduled classes"}</span>
      </div>
    </div>
    {/* Only the semesters the teacher has classes in. */}
    <div className="schedule-semester-tabs" role="tablist" aria-label="Semester">
      {semesters.map((group) => <button key={group.semester} type="button" role="tab"
        id={`semester-tab-${group.semester}`} aria-selected={group === current}
        className={`btn btn-sm ${group === current ? "btn-campus" : "btn-outline-secondary"}`}
        onClick={() => setSelectedSemester(group.semester)}>
        Semester {group.semester}
      </button>)}
    </div>
    {/* The timetable repeats every week: weekday names only, no dates or navigation. */}
    <FullCalendar plugins={[timeGridPlugin, listPlugin, breezyThemePlugin]}
      initialView="timeGridWeek" firstDay={firstDay} hiddenDays={hiddenDays}
      headerToolbar={{ left: "", center: "", right: "timeGridWeek,listWeek" }}
      dayHeaderFormat={{ weekday: "long" }} listDayFormat={{ weekday: "long" }}
      slotHeaderFormat={HOUR_LABEL} eventTimeFormat={HOUR_LABEL}
      listDayHeaderInnerClass={listDayHeaderClass}
      events={eventsFromSessions(currentSessions, entries)} allDaySlot={false}
      slotMinTime={slotMinTime} slotMaxTime={slotMaxTime} slotDuration="00:30:00"
      slotHeaderInterval="01:00:00" slotMinHeight={34} slotEventOverlap={false}
      editable={false} selectable={false} eventStartEditable={false} eventDurationEditable={false}
      eventClass="timetable-session-event" slotLaneClass="calendar-empty-slot" height="auto"
      eventClick={(info) => setSelectedSession(info.event.extendedProps.session)}
      eventInteractive
      eventContent={(info) => {
        const { courseName, roomCode, teacherNames, timeRange, preference, background, color } = info.event.extendedProps;
        return <SessionCard courseName={courseName} timeRange={timeRange} roomCode={roomCode}
          teacherNames={teacherNames} background={background} color={color} className="course-color-event"
          fullDetails={info.view?.type?.startsWith("list")}>
          {preference && <span className={`schedule-preference schedule-preference-${preference}`}>
            <span aria-hidden="true">{preference === "full" ? "★ " : "☆ "}</span>{PREFERENCE_LABELS[preference]}
          </span>}
        </SessionCard>;
      }} />
    {selectedSession && (
      <SessionDetailsDialog
        session={selectedSession}
        onClose={() => setSelectedSession(null)}
      />
    )}
  </section>;
}
