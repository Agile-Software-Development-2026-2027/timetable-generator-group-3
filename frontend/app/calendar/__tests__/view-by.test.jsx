import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import TimetablePage from "../page.jsx";
import { AuthContext } from "../../components/auth-provider.jsx";

// KAN-81: the calendar viewed by room or by teacher.
const calendar = vi.hoisted(() => ({ props: null }));
vi.mock("@fullcalendar/react", () => ({
  default: (props) => {
    calendar.props = props;
    return <div data-testid="calendar-events">
      {props.events.map((event) => <p key={event.id}>{event.extendedProps.courseName}</p>)}
    </div>;
  },
}));
vi.mock("@fullcalendar/react/interaction", () => ({ default: {} }));
vi.mock("@fullcalendar/react/daygrid", () => ({ default: {} }));
vi.mock("@fullcalendar/react/timegrid", () => ({ default: {} }));
vi.mock("@fullcalendar/react/list", () => ({ default: {} }));
vi.mock("@fullcalendar/react/themes/breezy", () => ({ default: {} }));

const degrees = [{ id: 7, name: "Computer Science" }, { id: 8, name: "Mathematics" }];
const courses = [
  { id: 11, degree_id: 7, name: "Databases", year_id: 101, year: 1, semester_id: 1001, semester: 1 },
  { id: 12, degree_id: 7, name: "Networks", year_id: 101, year: 1, semester_id: 1001, semester: 1 },
  { id: 21, degree_id: 8, name: "Algebra", year_id: 201, year: 1, semester_id: 2001, semester: 1 },
];
const rooms = [
  { id: 1, code: "MT1", capacity: 40, has_computers: false },
  { id: 2, code: "LAB-A", capacity: 30, has_computers: true },
  { id: 3, code: "EMPTY", capacity: 10, has_computers: false },
];
const teachers = [{ id: 1, name: "Ada Lovelace" }, { id: 2, name: "Alan Turing" }];
const session = (id, courseId, courseName, roomId, roomCode, teacherIds, weekday, start, end) => ({
  id, course_id: courseId, course_name: courseName, room_id: roomId, room_code: roomCode,
  teacher_ids: teacherIds, teacher_names: [], weekday, start_time: start, end_time: end,
});
const sessions = [
  session(1, 11, "Databases", 1, "MT1", [1], 0, "09:00:00", "11:00:00"),
  session(2, 21, "Algebra", 1, "MT1", [1], 1, "10:00:00", "11:00:00"),
  session(3, 12, "Networks", 2, "LAB-A", [2], 0, "09:00:00", "10:00:00"),
];

// The full workload counts Ada's classes in every degree, including one in a
// degree this director does not manage (so it is not in `sessions`).
const fullWorkload = () => reply({ teacher_id: 1, weekly_minutes: 300, teaching_days: 3,
  busiest_day_minutes: 180, sessions: 3, sessions_outside_scope: 1 });
const api = { workload: fullWorkload };
const failure = (status, detail) => Promise.resolve({ ok: false, status, json: () => Promise.resolve({ detail }) });
const reply = (data) => Promise.resolve({
  ok: true, status: 200, json: () => Promise.resolve(data), blob: () => Promise.resolve(new window.Blob(["csv"])),
  headers: { get: () => 'attachment; filename="room-mt1.csv"' },
});

beforeEach(() => {
  api.workload = fullWorkload;
  global.fetch = vi.fn((url) => {
    if (url.includes("/timetable/export/csv")) return reply(null);
    if (url.includes("/timetable/sessions")) return reply(sessions);
    if (url.endsWith("/teachers/1/preferences")) return reply({ max_teaching_days: 1, max_hours_per_day: 4 });
    if (url.endsWith("/teachers/1/workload")) return api.workload();
    if (url.endsWith("/teachers")) return reply(teachers);
    if (url.endsWith("/degrees/7")) return reply({ id: 7, name: "Computer Science", years: [] });
    if (url.endsWith("/degrees")) return reply(degrees);
    if (url.endsWith("/courses")) return reply(courses);
    if (url.endsWith("/rooms")) return reply(rooms);
    if (url.endsWith("/slot-config")) return reply({ working_days: [0, 1, 2, 3, 4], start_time: "09:00:00",
      end_time: "13:00:00", block_minutes: 60, break_start: "12:00:00", break_end: "13:00:00" });
    return reply([]);
  });
  window.URL.createObjectURL = vi.fn(() => "blob:timetable");
  window.URL.revokeObjectURL = vi.fn();
  vi.spyOn(window.HTMLAnchorElement.prototype, "click").mockImplementation(() => {});
});

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

async function renderCalendar() {
  render(<AuthContext.Provider value={{ status: "signed-in", role: "director", logOut: vi.fn() }}>
    <TimetablePage />
  </AuthContext.Provider>);
  // Degree view by default: the first degree is selected, so Algebra (Mathematics) is hidden.
  await waitFor(() => expect(screen.getByTestId("calendar-events")).toHaveTextContent("Databases"));
}

const shown = () => screen.getByTestId("calendar-events").textContent;
const viewBy = (label) => fireEvent.click(within(screen.getByRole("group", { name: "View by" })).getByRole("button", { name: label }));

async function choose(label, optionName) {
  const select = screen.getByLabelText(label);
  await within(select).findByRole("option", { name: optionName });
  fireEvent.change(select, { target: { value: within(select).getByRole("option", { name: optionName }).value } });
}

it("starts in the degree view with editing available", async () => {
  await renderCalendar();

  expect(within(screen.getByRole("group", { name: "View by" })).getByRole("button", { name: "Degree" }))
    .toHaveAttribute("aria-pressed", "true");
  expect(screen.getByLabelText("Filter by degree")).toBeInTheDocument();
  expect(shown()).not.toContain("Algebra");
  expect(calendar.props.editable).toBe(true);
});

it("shows a room's whole week across degrees, with capacity, computers and occupancy", async () => {
  await renderCalendar();

  viewBy("Room");
  expect(screen.queryByLabelText("Filter by degree")).not.toBeInTheDocument();
  expect(screen.getByText("Choose a room")).toBeInTheDocument();
  await choose("Room", "MT1 (40 seats)");

  expect(shown()).toContain("Databases");
  expect(shown()).toContain("Algebra");
  expect(shown()).not.toContain("Networks");
  const summary = screen.getByRole("region", { name: "Room MT1" });
  expect(summary).toHaveTextContent("40 seats");
  expect(summary).toHaveTextContent("No computers");
  // 3 one-hour slots a day (the lunch hour is left out) x 5 days = 15; MT1 uses 3.
  expect(summary).toHaveTextContent("3 of 15 slots used");
  expect(calendar.props.editable).toBe(false);
});

it("finds a room by typing and shows its equipment", async () => {
  await renderCalendar();
  viewBy("Room");

  fireEvent.change(screen.getByLabelText("Find a room"), { target: { value: "lab" } });
  const options = within(screen.getByLabelText("Room")).getAllByRole("option").map((option) => option.textContent);
  expect(options).toEqual(["Select a room", "LAB-A (30 seats)"]);
  await choose("Room", "LAB-A (30 seats)");

  expect(screen.getByRole("region", { name: "Room LAB-A" })).toHaveTextContent("Computers");
  expect(shown()).toBe("Networks");
});

it("shows an empty state for a room with no sessions", async () => {
  await renderCalendar();
  viewBy("Room");

  await choose("Room", "EMPTY (10 seats)");

  expect(screen.getByText("No classes for room EMPTY")).toBeInTheDocument();
  expect(screen.getByText("This room is free all week.")).toBeInTheDocument();
  expect(screen.getByRole("region", { name: "Room EMPTY" })).toHaveTextContent("0 of 15 slots used");
  expect(shown()).toBe("");
});

it("shows a teacher's full week against their workload limits", async () => {
  await renderCalendar();

  viewBy("Teacher");
  await choose("Teacher", "Ada Lovelace");

  // The calendar shows the classes in this director's degrees...
  expect(shown()).toContain("Databases");
  expect(shown()).toContain("Algebra");
  // ...but the totals are the teacher's whole week (KAN-72 limits apply to it).
  const summary = screen.getByRole("region", { name: "Teacher Ada Lovelace" });
  await waitFor(() => expect(summary).toHaveTextContent("5 h per week"));
  await waitFor(() => expect(summary).toHaveTextContent("Teaching days3 days / max 1 day"));
  expect(summary).toHaveTextContent("Busiest day3 h / max 4 h");
  expect(summary).toHaveTextContent("Over the limit");
  expect(within(summary).getByRole("note"))
    .toHaveTextContent("Includes 1 class in degrees you don't manage, not shown on the calendar.");
  expect(calendar.props.editable).toBe(false);
});

it("says the totals are partial when the full workload cannot be loaded", async () => {
  api.workload = () => failure(503, "Service unavailable");
  await renderCalendar();

  viewBy("Teacher");
  await choose("Teacher", "Ada Lovelace");

  const summary = screen.getByRole("region", { name: "Teacher Ada Lovelace" });
  await waitFor(() => expect(within(summary).getByRole("note")).toHaveTextContent(
    "Only classes in your degrees are counted: the full workload could not be loaded (Service unavailable)."));
  // Databases Mon 9-11 + Algebra Tue 10-11 on the calendar.
  expect(summary).toHaveTextContent("3 h per week");
});

it("exports the degree view with its year filter and class search", async () => {
  await renderCalendar();

  fireEvent.change(screen.getByLabelText("Search classes"), { target: { value: " data " } });
  fireEvent.click(screen.getByRole("button", { name: "Export CSV" }));

  await waitFor(() => expect(global.fetch).toHaveBeenCalledWith(
    expect.stringMatching(/\/timetable\/export\/csv\?degree_id=7&search=data$/), expect.any(Object)));
});

it("exports the room that is on screen", async () => {
  await renderCalendar();
  viewBy("Room");
  await choose("Room", "MT1 (40 seats)");

  fireEvent.click(screen.getByRole("button", { name: "Export CSV" }));

  await waitFor(() => expect(global.fetch).toHaveBeenCalledWith(
    expect.stringMatching(/\/timetable\/export\/csv\?room_id=1$/), expect.any(Object)));
});

it("goes back to the degree view with its filters and editing", async () => {
  await renderCalendar();
  viewBy("Room");
  await choose("Room", "MT1 (40 seats)");

  viewBy("Degree");

  expect(screen.getByLabelText("Filter by degree")).toHaveValue("7");
  expect(shown()).not.toContain("Algebra");
  expect(calendar.props.editable).toBe(true);
});
