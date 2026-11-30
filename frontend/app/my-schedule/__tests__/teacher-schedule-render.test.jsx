// Renders the real FullCalendar (no mock), so the test checks what the teacher sees.
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import TeacherSchedule, { listDayHeaderClass } from "../teacher-schedule.jsx";
import { apiRequest } from "../../../lib/api.js";

vi.mock("../../../lib/api.js", () => ({ apiRequest: vi.fn() }));

const sessions = [
  { id: 1, course_id: 10, course_name: "Databases", room_code: "MT1", weekday: 0,
    start_time: "09:00:00", end_time: "11:00:00" },
  { id: 2, course_id: 10, course_name: "Databases", room_code: "MT1", weekday: 2,
    start_time: "14:00:00", end_time: "15:00:00" },
];

beforeEach(() => {
  // Monday 30 November 2026: "today" has a class in the list.
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date(2026, 10, 30, 8, 0));
  apiRequest.mockImplementation((path) => Promise.resolve(
    path.startsWith("/timetable/sessions") ? sessions
      : path === "/slot-config" ? { working_days: [0, 1, 2, 3, 4], start_time: "09:00", end_time: "18:00", block_minutes: 30 }
        : path === "/courses" ? [{ id: 10, semester: 1 }] : [],
  ));
});

afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

it("hides the date under each weekday and styles today like the other days", () => {
  expect(listDayHeaderClass({ level: 0, isToday: true })).toBe("schedule-list-day");
  expect(listDayHeaderClass({ level: 1 })).toBe("d-none");
});

it("shows weekday names without dates in the list view", async () => {
  const { container } = render(<TeacherSchedule teacherId={45} />);
  await screen.findByRole("tab", { name: "Semester 1" });

  fireEvent.click(screen.getByRole("tab", { name: "List view" }));
  await screen.findAllByText("Databases");

  const calendar = container.querySelector(".teacher-schedule");
  expect(calendar).toHaveTextContent("Monday");
  expect(calendar).toHaveTextContent("Wednesday");
  // No title and no visible date: any element with the date is hidden.
  const dated = [...calendar.querySelectorAll("*")]
    .filter((element) => element.children.length === 0 && /2026|November/.test(element.textContent));
  expect(dated.length).toBeGreaterThan(0);
  for (const element of dated) expect(element.closest(".d-none")).not.toBeNull();
  // The weekday headers, today's included, all get the same neutral class.
  const monday = screen.getByText("Monday");
  expect(monday.closest(".schedule-list-day")).not.toBeNull();
});
