import { describe, expect, it } from "vitest";
import { clashesFor, overlaps, sessionsByCourse, slotLabel } from "../course-schedule.mjs";

const slot = (courseId, weekday, start, end) => ({
  id: `${courseId}-${weekday}-${start}`, course_id: courseId, weekday,
  start_time: `${start}:00`, end_time: `${end}:00`,
});

describe("course schedule helpers", () => {
  it("labels a session with its weekday and times", () => {
    expect(slotLabel(slot(1, 4, "09:00", "10:30"))).toBe("Fri 09:00–10:30");
  });

  it("treats back-to-back classes as not overlapping", () => {
    expect(overlaps(slot(1, 0, "09:00", "10:00"), slot(2, 0, "10:00", "11:00"))).toBe(false);
    expect(overlaps(slot(1, 0, "09:00", "10:30"), slot(2, 0, "10:00", "11:00"))).toBe(true);
    expect(overlaps(slot(1, 0, "09:00", "10:30"), slot(2, 1, "10:00", "11:00"))).toBe(false);
  });

  it("lists each clash with the class it overlaps", () => {
    const mine = [slot(1, 0, "09:00", "11:00"), slot(2, 2, "14:00", "15:00")];
    const elective = [slot(3, 0, "10:00", "12:00"), slot(3, 1, "10:00", "12:00")];

    expect(clashesFor(elective, mine)).toEqual([{ session: elective[0], with: mine[0] }]);
  });

  it("groups sessions by course in weekday and time order", () => {
    const groups = sessionsByCourse([slot(1, 2, "09:00", "10:00"), slot(1, 0, "11:00", "12:00")]);
    expect(groups.get(1).map((item) => item.weekday)).toEqual([0, 2]);
  });
});
