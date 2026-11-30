// KAN-58: the teacher's availability grid (working days × slot-config blocks)
// and its conversion to and from the time ranges of PUT /teachers/{id}/availability.

export const STATES = ["available", "unavailable", "preferred"];
export const STATE_LABELS = { available: "Available", unavailable: "Unavailable", preferred: "Preferred" };
const WEEKDAYS = ["Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday", "Sunday"];

// Available → Unavailable → Preferred → Available.
export function nextState(state) {
  return STATES[(STATES.indexOf(state) + 1) % STATES.length];
}

export const cellKey = (weekday, index) => `${weekday}:${index}`;

const minutes = (text) => {
  const [hours, mins] = text.split(":").map(Number);
  return hours * 60 + mins;
};
const asTime = (text) => `${text.slice(0, 5)}:00`;

// GET /slot-config/grid → [{ weekday, name, slots: [{ index, start, end }] }], Monday first.
export function daysFromGrid(gridResponse) {
  return Object.entries(gridResponse.grid)
    .map(([name, slots]) => ({ weekday: WEEKDAYS.indexOf(name), name, slots }))
    .filter((day) => day.weekday >= 0)
    .sort((a, b) => a.weekday - b.weekday);
}

// Saved entries → { "weekday:index": state } for every block an entry overlaps.
// Blocks without an entry are available, so they are not stored.
export function cellsFromEntries(entries, days) {
  const cells = {};
  for (const entry of entries) {
    const day = days.find((item) => item.weekday === entry.weekday);
    for (const slot of day?.slots ?? []) {
      if (minutes(entry.start_time) < minutes(slot.end) && minutes(entry.end_time) > minutes(slot.start)) {
        cells[cellKey(day.weekday, slot.index)] = entry.availability_type;
      }
    }
  }
  return cells;
}

// Cells → API entries: neighbouring blocks with the same state become one range.
export function entriesFromCells(cells, days) {
  const entries = [];
  for (const day of days) {
    let current = null;
    for (const slot of day.slots) {
      const state = cells[cellKey(day.weekday, slot.index)] ?? "available";
      if (current && current.availability_type === state && current.end_time === asTime(slot.start)) {
        current.end_time = asTime(slot.end);
        continue;
      }
      current = state === "available" ? null : {
        weekday: day.weekday, start_time: asTime(slot.start), end_time: asTime(slot.end),
        availability_type: state,
      };
      if (current) entries.push(current);
    }
  }
  return entries;
}

// Set every key to `state`; "available" removes the key.
export function setCells(cells, keys, state) {
  const next = { ...cells };
  for (const key of keys) {
    if (state === "available") delete next[key];
    else next[key] = state;
  }
  return next;
}

// The rectangle of cells between two corners of a drag, as keys.
export function keysBetween(days, from, to) {
  const dayIndexes = [from.dayIndex, to.dayIndex].sort((a, b) => a - b);
  const slotIndexes = [from.slotIndex, to.slotIndex].sort((a, b) => a - b);
  const keys = [];
  for (let d = dayIndexes[0]; d <= dayIndexes[1]; d += 1) {
    for (let s = slotIndexes[0]; s <= slotIndexes[1]; s += 1) {
      const slot = days[d]?.slots[s];
      if (slot) keys.push(cellKey(days[d].weekday, slot.index));
    }
  }
  return keys;
}

// A pause in the grid (e.g. the lunch break) before slots[position]: the previous
// block does not end when this one starts. Returns { start, end } or null.
export function gapBefore(slots, position) {
  const previous = slots[position - 1];
  const current = slots[position];
  if (!previous || !current || previous.end === current.start) return null;
  return { start: previous.end, end: current.start };
}

export function sameCells(a, b) {
  const keys = new Set([...Object.keys(a), ...Object.keys(b)]);
  return [...keys].every((key) => a[key] === b[key]);
}
