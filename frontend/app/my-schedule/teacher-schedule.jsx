"use client";

import { useEffect, useState } from "react";
import FullCalendar from "@fullcalendar/react";
import timeGridPlugin from "@fullcalendar/react/timegrid";
import listPlugin from "@fullcalendar/react/list";
import breezyThemePlugin from "@fullcalendar/react/themes/breezy";
import { apiRequest } from "../../lib/api.js";
import {
  DEFAULT_SLOT_CONFIG, SESSION_PAGE_SIZE, getCalendarVisibleRange, getCalendarWeekSettings,
} from "../calendar/sessions.mjs";
import { PREFERENCE_LABELS, eventsFromSessions } from "./schedule.mjs";

// KAN-58: read-only week of the teacher's published sessions (KAN-71). For a
// teacher, GET /timetable/sessions only returns the published timetable.
export default function TeacherSchedule({ teacherId, preferencesRevision = 0 }) {
  const [sessions, setSessions] = useState(null);
  const [slotConfig, setSlotConfig] = useState(DEFAULT_SLOT_CONFIG);
  const [entries, setEntries] = useState([]);
  const [error, setError] = useState("");

  useEffect(() => {
    let active = true;
    Promise.all([
      apiRequest(`/timetable/sessions?teacher_id=${teacherId}&page_size=${SESSION_PAGE_SIZE}`),
      apiRequest("/slot-config"),
    ]).then(([rows, config]) => {
      if (!active) return;
      setSessions(rows);
      setSlotConfig(config);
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
  if (sessions === null) return <p className="text-secondary" role="status">Loading your schedule…</p>;
  if (!sessions.length) {
    return <div className="empty-calendar mb-3">
      <span className="empty-calendar-icon" aria-hidden="true">{"▦"}</span>
      <span><strong>No timetable published yet</strong>
        <small>Your weekly classes will appear here once the timetable is published.</small></span>
    </div>;
  }

  const { firstDay, hiddenDays } = getCalendarWeekSettings(slotConfig.working_days);
  const visibleRange = getCalendarVisibleRange(slotConfig);

  return <section className="card campus-card timetable-card teacher-schedule" aria-label="My weekly classes">
    <FullCalendar plugins={[timeGridPlugin, listPlugin, breezyThemePlugin]}
      initialView="timeGridWeek" firstDay={firstDay} hiddenDays={hiddenDays}
      headerToolbar={{ left: "prev,next today", center: "title", right: "timeGridWeek,listWeek" }}
      events={eventsFromSessions(sessions, entries)} allDaySlot={false}
      slotMinTime={visibleRange.min} slotMaxTime={visibleRange.max} slotDuration="00:30:00"
      editable={false} selectable={false} eventStartEditable={false} eventDurationEditable={false}
      eventClass="timetable-session-event" height="auto"
      eventContent={(info) => {
        const { courseName, roomCode, timeRange, preference } = info.event.extendedProps;
        return <div className="calendar-event-content">
          <strong className="calendar-event-title" title={courseName}>{courseName}</strong>
          <span className="calendar-event-detail">{roomCode}</span>
          <span className="calendar-event-detail">{timeRange}</span>
          {preference && <span className={`schedule-preference schedule-preference-${preference}`}>
            <span aria-hidden="true">{preference === "full" ? "★ " : "☆ "}</span>{PREFERENCE_LABELS[preference]}
          </span>}
        </div>;
      }} />
  </section>;
}
