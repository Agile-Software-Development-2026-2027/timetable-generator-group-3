// When each course meets, and whether an elective would clash with the student's week.

const WEEKDAYS = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];

const minutes = (text) => {
  const [hours, mins] = text.split(":").map(Number);
  return hours * 60 + mins;
};

// "Mon 09:00–10:30"
export function slotLabel(session) {
  return `${WEEKDAYS[session.weekday]} ${session.start_time.slice(0, 5)}–${session.end_time.slice(0, 5)}`;
}

// course id -> its sessions, in weekday and time order.
export function sessionsByCourse(sessions) {
  const groups = new Map();
  for (const session of [...sessions].sort((a, b) => a.weekday - b.weekday
    || a.start_time.localeCompare(b.start_time))) {
    groups.set(session.course_id, [...(groups.get(session.course_id) ?? []), session]);
  }
  return groups;
}

export function overlaps(a, b) {
  return a.weekday === b.weekday
    && minutes(a.start_time) < minutes(b.end_time)
    && minutes(b.start_time) < minutes(a.end_time);
}

// Each session of the course that overlaps one of the student's classes, with that class.
export function clashesFor(courseSessions, mySessions) {
  const clashes = [];
  for (const session of courseSessions) {
    for (const mine of mySessions) {
      if (mine.course_id !== session.course_id && overlaps(session, mine)) clashes.push({ session, with: mine });
    }
  }
  return clashes;
}
