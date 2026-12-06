import { describe, expect, it } from "vitest";
import { daySlots, formatHours, matchingOptions, roomOccupancy, sessionInView, teacherLoad } from "../view-by.mjs";
import { timetableCsvPath } from "../export-csv.mjs";

const session = (fields) => ({ weekday: 0, start_time: "09:00:00", end_time: "10:00:00", room_id: 1, teacher_ids: [1], ...fields });
const grid = { working_days: [0, 1, 2, 3, 4], start_time: "09:00", end_time: "13:00", block_minutes: 60 };

describe("sessionInView", () => {
  it("keeps every session in the degree view", () => {
    expect(sessionInView(session({}), "degree", "")).toBe(true);
  });

  it("keeps the sessions of the chosen room or teacher", () => {
    expect(sessionInView(session({ room_id: 3 }), "room", "3")).toBe(true);
    expect(sessionInView(session({ room_id: 4 }), "room", "3")).toBe(false);
    expect(sessionInView(session({ teacher_ids: [5, 6] }), "teacher", "6")).toBe(true);
    expect(sessionInView(session({ teacher_ids: [] }), "teacher", "6")).toBe(false);
  });

  it("shows nothing until a room or teacher is chosen", () => {
    expect(sessionInView(session({}), "room", "")).toBe(false);
    expect(sessionInView(session({}), "teacher", "")).toBe(false);
  });
});

describe("matchingOptions", () => {
  it("filters by the typed text, ignoring case", () => {
    const rooms = [{ code: "MT1" }, { code: "LAB-A" }];
    expect(matchingOptions(rooms, " lab ", (room) => room.code)).toEqual([{ code: "LAB-A" }]);
    expect(matchingOptions(rooms, "", (room) => room.code)).toEqual(rooms);
  });
});

describe("roomOccupancy", () => {
  it("counts the grid slots in which the room is used", () => {
    const sessions = [
      session({ start_time: "09:00:00", end_time: "11:00:00" }),
      session({ weekday: 1, start_time: "10:00:00", end_time: "11:00:00" }),
    ];

    expect(roomOccupancy(sessions, grid)).toEqual({ used: 3, total: 20 });
  });

  it("counts an overlapping double booking once and ignores non-working days", () => {
    const sessions = [session({}), session({ id: 2 }), session({ weekday: 6 })];

    expect(roomOccupancy(sessions, grid).used).toBe(1);
  });

  it("leaves the lunch break out of the total, like the backend grid", () => {
    const withBreak = { ...grid, break_start: "12:00:00", break_end: "13:00:00" };

    expect(daySlots(withBreak)).toEqual([[540, 600], [600, 660], [660, 720]]);
    expect(roomOccupancy([], withBreak)).toEqual({ used: 0, total: 15 });
  });
});

describe("teacherLoad", () => {
  it("adds up weekly hours, teaching days and the busiest day", () => {
    const sessions = [
      session({ start_time: "09:00:00", end_time: "11:00:00" }),
      session({ start_time: "14:00:00", end_time: "15:30:00" }),
      session({ weekday: 2 }),
    ];

    expect(teacherLoad(sessions)).toEqual({ weeklyHours: 4.5, teachingDays: 2, busiestDayHours: 3.5 });
    expect(teacherLoad([])).toEqual({ weeklyHours: 0, teachingDays: 0, busiestDayHours: 0 });
    expect(formatHours(4.5)).toBe("4.5 h");
    expect(formatHours(3)).toBe("3 h");
  });
});

describe("timetableCsvPath", () => {
  it("exports a room or a teacher without a degree", () => {
    expect(timetableCsvPath(null, null, { roomId: "3" })).toBe("/timetable/export/csv?room_id=3");
    expect(timetableCsvPath(null, null, { teacherId: 5 })).toBe("/timetable/export/csv?teacher_id=5");
    expect(timetableCsvPath(7)).toBe("/timetable/export/csv?degree_id=7");
  });

  it("passes the calendar's year filter and search so the file matches the screen", () => {
    expect(timetableCsvPath(7, "", { yearId: 101, search: " algebra " }))
      .toBe("/timetable/export/csv?degree_id=7&year_id=101&search=algebra");
    // A semester already names its year; a blank search is left out.
    expect(timetableCsvPath(7, 1002, { yearId: 101, search: "  " }))
      .toBe("/timetable/export/csv?degree_id=7&semester_id=1002");
    expect(timetableCsvPath(null, null, { roomId: 1, search: "ada" }))
      .toBe("/timetable/export/csv?room_id=1&search=ada");
  });
});
