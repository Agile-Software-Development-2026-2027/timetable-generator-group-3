// KAN-81: look at the calendar by degree (the original view), by room or by teacher.

export const VIEW_MODES = [["degree", "Degree"], ["room", "Room"], ["teacher", "Teacher"]];

// The calendar already holds every session of the degrees the director manages
// (KAN-60), so a room or teacher view covers all of them: a shared room shows its
// real occupancy and a teacher their whole week.
export function sessionInView(session, mode, selectedId) {
  if (mode === "degree") return true;
  const id = Number(selectedId);
  if (!Number.isSafeInteger(id) || id <= 0) return false;
  if (mode === "room") return session.room_id === id;
  return Array.isArray(session.teacher_ids) && session.teacher_ids.includes(id);
}

export function matchingOptions(items, search, labelOf) {
  const term = search.trim().toLowerCase();
  return term ? items.filter((item) => labelOf(item).toLowerCase().includes(term)) : items;
}

function minutes(value) {
  const [hours, mins] = String(value).split(":").map(Number);
  return hours * 60 + (mins || 0);
}

// The blocks of one working day, leaving out any that overlap the lunch break:
// the same rule the backend uses for the grid (_day_slots in slot_config.py).
export function daySlots(config) {
  const block = Number(config.block_minutes);
  if (!Number.isInteger(block) || block <= 0) return [];
  const end = minutes(config.end_time);
  const breakStart = config.break_start ? minutes(config.break_start) : null;
  const breakEnd = config.break_end ? minutes(config.break_end) : null;
  const slots = [];
  for (let start = minutes(config.start_time); start + block <= end; start += block) {
    const inBreak = breakStart !== null && breakEnd !== null && start < breakEnd && start + block > breakStart;
    if (!inBreak) slots.push([start, start + block]);
  }
  return slots;
}

// "18 of 40 slots used": grid slots in which the room has at least one class.
export function roomOccupancy(sessions, config) {
  const slots = daySlots(config);
  const days = Array.isArray(config.working_days) ? config.working_days : [];
  const used = new Set();
  for (const session of sessions) {
    if (!days.includes(session.weekday)) continue;
    const start = minutes(session.start_time);
    const end = minutes(session.end_time);
    slots.forEach(([slotStart, slotEnd], index) => {
      if (start < slotEnd && end > slotStart) used.add(`${session.weekday}:${index}`);
    });
  }
  return { used: used.size, total: slots.length * days.length };
}

export function teacherLoad(sessions) {
  const minutesByDay = new Map();
  for (const session of sessions) {
    const length = minutes(session.end_time) - minutes(session.start_time);
    minutesByDay.set(session.weekday, (minutesByDay.get(session.weekday) ?? 0) + length);
  }
  const perDay = [...minutesByDay.values()];
  return {
    weeklyHours: perDay.reduce((sum, value) => sum + value, 0) / 60,
    teachingDays: minutesByDay.size,
    busiestDayHours: perDay.length ? Math.max(...perDay) / 60 : 0,
  };
}

export function formatHours(hours) {
  return `${Number.isInteger(hours) ? hours : hours.toFixed(1)} h`;
}
