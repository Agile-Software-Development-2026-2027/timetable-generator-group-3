"use client";

import { Clock3, MapPin, UserRound } from "lucide-react";

// One class in a calendar, the same on every screen: a tinted block with a
// course-coloured edge, the course name, then time, room and teachers on one
// line each. Lines without a value are left out. `before` goes above the name
// (e.g. a conflict warning), `children` below the details.
//
// In the week grid a short class has little height, so it shows fewer lines:
// the course name below 45 minutes, then the time, the room from 75 minutes
// and the teachers from 90 minutes. Lists (`fullDetails`) always show everything.
export function detailLines(timeRange) {
  const [start, end] = (timeRange ?? "").split("–").map((text) => {
    const [hours, minutes] = text.split(":").map(Number);
    return hours * 60 + minutes;
  });
  const length = end - start;
  if (!Number.isFinite(length)) return 3;
  if (length >= 90) return 3;
  if (length >= 75) return 2;
  if (length >= 45) return 1;
  return 0;
}

export default function SessionCard({
  courseName, timeRange, roomCode, teacherNames, background, color,
  className = "", title, before, children, fullDetails = false,
}) {
  const lines = fullDetails ? 3 : detailLines(timeRange);
  return (
    <div
      className={`calendar-event-content session-card session-card-lines-${lines} ${className}`.trim()}
      style={{ "--course-background": background, "--course-color": color }}
      title={title}
    >
      {before}
      <strong className="calendar-event-title" title={courseName}>{courseName}</strong>
      {timeRange && <span className="session-card-meta session-card-time">
        <Clock3 size={11} aria-hidden="true" />{timeRange}
      </span>}
      {roomCode && <span className="session-card-meta session-card-room">
        <MapPin size={11} aria-hidden="true" />{roomCode}
      </span>}
      {teacherNames && <span className="session-card-meta calendar-event-teachers">
        <UserRound size={11} aria-hidden="true" />{teacherNames}
      </span>}
      {children}
    </div>
  );
}
