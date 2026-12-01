// KAN-58: the signed-in teacher's published sessions on a read-only calendar.

import { getCourseColors, mergeBackToBackSessions } from "../calendar/sessions.mjs";

const minutes = (text) => {
  const [hours, mins] = text.split(":").map(Number);
  return hours * 60 + mins;
};

// "full" when the session lies entirely inside preferred ranges, "partial" when
// only part of it does, null otherwise. Shows which preferences were honoured.
export function preferenceMatch(session, entries) {
  const start = minutes(session.start_time);
  const end = minutes(session.end_time);
  const ranges = entries
    .filter((entry) => entry.availability_type === "preferred" && entry.weekday === session.weekday)
    .map((entry) => [Math.max(start, minutes(entry.start_time)), Math.min(end, minutes(entry.end_time))])
    .filter(([from, to]) => from < to)
    .sort((a, b) => a[0] - b[0]);
  if (!ranges.length) return null;
  let covered = 0;
  let reached = start;
  for (const [from, to] of ranges) {
    covered += Math.max(0, to - Math.max(from, reached));
    reached = Math.max(reached, to);
  }
  return covered >= end - start ? "full" : "partial";
}

// The timetable repeats every week of a semester, and first- and second-semester
// courses never run at the same time: group the sessions by semester number.
export function sessionsBySemester(sessions, courses) {
  const semesterOf = new Map(courses.map((course) => [course.id, course.semester]));
  const groups = new Map();
  for (const session of sessions) {
    const semester = semesterOf.get(session.course_id);
    if (semester === undefined) continue;
    groups.set(semester, [...(groups.get(semester) ?? []), session]);
  }
  return [...groups.entries()].sort(([a], [b]) => a - b)
    .map(([semester, items]) => ({ semester, sessions: items }));
}

export const PREFERENCE_LABELS = { full: "Preferred slot", partial: "Partly in a preferred slot" };

export function eventsFromSessions(sessions, entries) {
  return mergeBackToBackSessions(sessions).map((session) => {
    const timeRange = `${session.start_time.slice(0, 5)}–${session.end_time.slice(0, 5)}`;
    const roomCode = session.room_code || "Room not assigned";
    const teacherNames = session.teacher_names?.length
      ? session.teacher_names.join(", ")
      : "Teacher not assigned";
    const [background, color] = getCourseColors(session.course_id);
    return {
      id: String(session.id),
      title: `${session.course_name} · ${roomCode} · ${timeRange}`,
      daysOfWeek: [(session.weekday + 1) % 7],
      startTime: session.start_time,
      endTime: session.end_time,
      backgroundColor: background,
      borderColor: color,
      textColor: color,
      extendedProps: {
        session,
        courseName: session.course_name, roomCode, teacherNames, timeRange,
        preference: preferenceMatch(session, entries),
        background,
        color,
      },
    };
  });
}
