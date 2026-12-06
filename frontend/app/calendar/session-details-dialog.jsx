"use client";

import { useId } from "react";

const WEEKDAYS = [
  "Monday",
  "Tuesday",
  "Wednesday",
  "Thursday",
  "Friday",
  "Saturday",
  "Sunday",
];

export default function SessionDetailsDialog({
  session,
  courseSessions = [],
  onClose,
  children,
}) {
  const titleId = useId();

  if (!session) return null;

  const teacherNames = session.teacher_names ?? [];
  const timeRange =
    `${session.start_time.slice(0, 5)}\u2013${session.end_time.slice(0, 5)}`;

  // All weekly sessions, not just calendar-filtered sessions. No extra API call.
  const weeklySessions = courseSessions.filter(
    (entry) => entry.course_id === session.course_id
  );
  const roomCodes = [...new Set(
    weeklySessions
      .filter((entry) => entry.room_id != null)
      .map((entry) => entry.room_code || String(entry.room_id))
  )].sort();
  const hasUnassigned = weeklySessions.some((entry) => entry.room_id == null);
  const weeklyRoomStatus = !weeklySessions.length
    ? "Room assignments unavailable"
    : hasUnassigned
      ? `Room assignments incomplete${roomCodes.length ? ` (rooms: ${roomCodes.join(", ")})` : ""}`
      : roomCodes.length === 1
        ? "Same room all week"
        : `Rooms used this week: ${roomCodes.join(", ")}`;

  const details = [
    ["Day", WEEKDAYS[session.weekday]],
    ["Time", timeRange],
    ["Room", session.room_code || "Not assigned"],
    ["Weekly room use", weeklyRoomStatus],
    ["Degree programme", session.degree_name || "Not assigned"],
    [
      teacherNames.length === 1 ? "Teacher" : "Teachers",
      teacherNames.length ? teacherNames.join(", ") : "Not assigned",
    ],
  ];

  return (
    <div
      className="session-details-backdrop"
      role="presentation"
      onMouseDown={(event) => {
        if (event.target === event.currentTarget) onClose();
      }}
    >
      <section
        className="session-details-dialog"
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
      >
        <div className="session-details-heading">
          <div>
            <p className="eyebrow mb-1">Timetable session</p>
            <h2 id={titleId}>{session.course_name || "Course"}</h2>
          </div>
          <button
            type="button"
            className="session-details-close"
            aria-label="Close session details"
            onClick={onClose}
          >
            {"\u00D7"}
          </button>
        </div>

        <dl className="session-details-list">
          {details.map(([label, value]) => (
            <div key={label}>
              <dt>{label}</dt>
              <dd>{value}</dd>
            </div>
          ))}
        </dl>

        {children}

        <div className="session-details-actions">
          <button
            type="button"
            className="btn btn-campus"
            onClick={onClose}
          >
            Close details
          </button>
        </div>
      </section>
    </div>
  );
}
