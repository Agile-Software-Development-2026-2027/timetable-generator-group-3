import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, render, screen, waitFor } from "@testing-library/react";
import TeacherSchedule from "../teacher-schedule.jsx";
import { eventsFromSessions, preferenceMatch } from "../schedule.mjs";
import { apiRequest } from "../../../lib/api.js";

vi.mock("../../../lib/api.js", () => ({ apiRequest: vi.fn() }));
let calendarProps;
vi.mock("@fullcalendar/react", () => ({
  default: (props) => {
    calendarProps = props;
    return <div data-testid="calendar-events">
      {props.events.map((event) => <div key={event.id}>
        {props.eventContent({ event: { extendedProps: event.extendedProps } })}
      </div>)}
    </div>;
  },
}));
vi.mock("@fullcalendar/react/timegrid", () => ({ default: {} }));
vi.mock("@fullcalendar/react/list", () => ({ default: {} }));
vi.mock("@fullcalendar/react/themes/breezy", () => ({ default: {} }));

const databases = { id: 1, course_name: "Databases", room_code: "MT1", weekday: 0,
  start_time: "09:00:00", end_time: "11:00:00" };
const algorithms = { id: 2, course_name: "Algorithms", room_code: null, weekday: 2,
  start_time: "14:00:00", end_time: "15:00:00" };
const preferred = (weekday, start, end) => ({ weekday, start_time: `${start}:00`, end_time: `${end}:00`,
  availability_type: "preferred" });
const slotConfig = { working_days: [0, 1, 2, 3, 4], start_time: "09:00", end_time: "18:00", block_minutes: 30 };

function mockApi(sessions, entries = []) {
  apiRequest.mockImplementation((path) => {
    if (path.startsWith("/timetable/sessions")) return Promise.resolve(sessions);
    if (path === "/slot-config") return Promise.resolve(slotConfig);
    if (path === "/teachers/45/availability") return Promise.resolve(entries);
    return Promise.reject(new Error(path));
  });
}

beforeEach(() => vi.clearAllMocks());
afterEach(cleanup);

describe("preferenceMatch", () => {
  it("tells whether a session is fully, partly or not in preferred slots", () => {
    expect(preferenceMatch(databases, [preferred(0, "09:00", "10:00"), preferred(0, "10:00", "11:00")])).toBe("full");
    expect(preferenceMatch(databases, [preferred(0, "10:00", "12:00")])).toBe("partial");
    expect(preferenceMatch(databases, [preferred(1, "09:00", "11:00")])).toBeNull();
    expect(preferenceMatch(databases, [{ ...preferred(0, "09:00", "11:00"), availability_type: "unavailable" }])).toBeNull();
  });

  it("builds read-only calendar events with course, room and time", () => {
    const [event] = eventsFromSessions([algorithms], []);
    expect(event).toMatchObject({ daysOfWeek: [3], startTime: "14:00:00", endTime: "15:00:00" });
    expect(event.extendedProps).toMatchObject({ courseName: "Algorithms", roomCode: "Room not assigned",
      timeRange: "14:00–15:00", preference: null });
  });
});

describe("TeacherSchedule", () => {
  it("shows only the signed-in teacher's published sessions, read-only", async () => {
    mockApi([databases, algorithms], [preferred(0, "09:00", "11:00")]);
    render(<TeacherSchedule teacherId={45} />);

    const calendar = await screen.findByTestId("calendar-events");
    expect(apiRequest).toHaveBeenCalledWith(expect.stringMatching(/^\/timetable\/sessions\?teacher_id=45&/));
    expect(calendar).toHaveTextContent("Databases");
    expect(calendar).toHaveTextContent("MT1");
    expect(calendar).toHaveTextContent("09:00–11:00");
    expect(calendarProps).toMatchObject({ editable: false, selectable: false });
    await waitFor(() => expect(calendar).toHaveTextContent("Preferred slot"));
  });

  it("says when nothing is published yet", async () => {
    mockApi([]);
    render(<TeacherSchedule teacherId={45} />);

    expect(await screen.findByText("No timetable published yet")).toBeInTheDocument();
  });

  it("reloads the preferences after the grid is saved", async () => {
    mockApi([databases]);
    const { rerender } = render(<TeacherSchedule teacherId={45} preferencesRevision={0} />);
    await screen.findByTestId("calendar-events");

    mockApi([databases], [preferred(0, "10:00", "12:00")]);
    rerender(<TeacherSchedule teacherId={45} preferencesRevision={1} />);

    expect(await screen.findByText("Partly in a preferred slot")).toBeInTheDocument();
  });

  it("shows an error when the schedule cannot be loaded", async () => {
    apiRequest.mockRejectedValue(new Error("Server unavailable"));
    render(<TeacherSchedule teacherId={45} />);

    expect(await screen.findByRole("alert")).toHaveTextContent("Could not load your schedule: Server unavailable");
  });
});
