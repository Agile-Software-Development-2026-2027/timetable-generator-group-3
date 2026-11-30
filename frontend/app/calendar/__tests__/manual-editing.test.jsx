import {
  afterEach,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from "vitest";

import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";

import TimetablePage from "../page.jsx";
import { AuthContext } from "../../components/auth-provider.jsx";

const { calendarProps, revert } = vi.hoisted(() => ({
  calendarProps: { current: null },
  revert: vi.fn(),
}));

vi.mock("@fullcalendar/react", () => ({
  default: (props) => {
    calendarProps.current = props;

    return (
      <div data-testid="manual-calendar">
        {props.events.map((event) => (
          <button
            key={event.id}
            type="button"
            onClick={(clickEvent) =>
              props.eventClick?.({
                event,
                el: clickEvent.currentTarget,
              })
            }
          >
            {event.extendedProps.courseName}
          </button>
        ))}
      </div>
    );
  },
}));

vi.mock("@fullcalendar/react/daygrid", () => ({
  default: {},
}));

vi.mock("@fullcalendar/react/timegrid", () => ({
  default: {},
}));

vi.mock("@fullcalendar/react/list", () => ({
  default: {},
}));

vi.mock("@fullcalendar/react/interaction", () => ({
  default: {},
}));

vi.mock("@fullcalendar/react/themes/breezy", () => ({
  default: {},
}));

const degree = {
  id: 7,
  name: "Computer Science",
};

const course = {
  id: 11,
  degree_id: 7,
  name: "Databases",
  year_id: 101,
  year: 1,
  semester_id: 1001,
  semester: 1,
};

const rooms = [
  {
    id: 1,
    code: "MT1",
    capacity: 110,
    is_lab: false,
    has_projector: true,
  },
  {
    id: 2,
    code: "MT2",
    capacity: 120,
    is_lab: true,
    has_projector: true,
  },
];

const original = {
  id: 12,
  course_id: 11,
  course_name: "Databases",
  degree_name: "Computer Science",
  room_id: 1,
  room_code: "MT1",
  weekday: 0,
  start_time: "09:00:00",
  end_time: "10:00:00",
  teacher_names: ["Ada Lovelace"],
  teacher_ids: [10],
};

const conflicts = [
  "Room MT2 is already used by another course.",
  "Teacher Ada Lovelace is unavailable.",
];

const response = (body, status = 200) =>
  Promise.resolve({
    ok: status < 400,
    status,
    json: () => Promise.resolve(body),
  });

let storedSession;
let rejected;
let updateRequests;

beforeEach(() => {
  storedSession = { ...original };
  rejected = false;
  updateRequests = [];

  revert.mockClear();
  calendarProps.current = null;

  global.fetch = vi.fn((url, options = {}) => {
    if (
      url.endsWith("/timetable/sessions/12")
      && options.method === "PUT"
    ) {
      const payload = JSON.parse(options.body);
      updateRequests.push(payload);

      if (rejected) {
        return response({ detail: conflicts }, 409);
      }

      storedSession = {
        ...storedSession,
        ...payload,
        room_code: rooms.find(
          (room) => room.id === payload.room_id
        )?.code,
      };

      return response(storedSession);
    }

    if (url.endsWith("/degrees/7")) {
      return response({
        ...degree,
        years: [{
          id: 101,
          number: 1,
          semesters: [{ id: 1001, number: 1 }],
        }],
      });
    }

    if (url.endsWith("/degrees")) {
      return response([degree]);
    }

    if (url.endsWith("/courses")) {
      return response([course]);
    }

    if (url.endsWith("/rooms")) {
      return response(rooms);
    }

    if (url.includes("/timetable/sessions")) {
      return response([storedSession]);
    }

    if (url.endsWith("/slot-config")) {
      return response({
        working_days: [0, 1, 2, 3, 4],
        start_time: "09:00:00",
        end_time: "18:00:00",
        block_minutes: 30,
      });
    }

    if (url.includes("/timetable/preflight")) {
      return response({ warnings: [] });
    }

    return response([]);
  });
});

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

async function renderCalendar(role = "director") {
  render(
    <AuthContext.Provider
      value={{
        status: "signed-in",
        role,
        logOut: vi.fn(),
      }}
    >
      <TimetablePage />
    </AuthContext.Provider>
  );

  await screen.findByRole("button", {
    name: "Databases",
    exact: true,
  });

  await waitFor(() => {
    expect(calendarProps.current.events).toHaveLength(1);
  });
}

function eventInfo(
  day = 2,
  startHour = 11,
  endHour = 12,
  endMinute = 0
) {
  const event = calendarProps.current.events[0];

  return {
    event: {
      ...event,
      start: new Date(2026, 10, 30 + day, startHour, 0),
      end: new Date(
        2026,
        10,
        30 + day,
        endHour,
        endMinute
      ),
      allDay: false,
    },
    revert,
  };
}

async function openDetails() {
  fireEvent.click(
    screen.getByRole("button", {
      name: "Databases",
      exact: true,
    })
  );

  return screen.findByRole("dialog", {
    name: "Databases",
  });
}

describe("KAN-61 calendar manual editing", () => {
  it("enables dragging and resizing for directors", async () => {
    await renderCalendar();

    expect(calendarProps.current.editable).toBe(true);
    expect(calendarProps.current.eventStartEditable).toBe(true);
    expect(calendarProps.current.eventDurationEditable).toBe(true);

    expect(calendarProps.current.snapDuration).toEqual({
      minutes: 30,
    });
  });

  it.each(["teacher", "student"])(
    "disables calendar editing for the %s role",
    async (role) => {
      await renderCalendar(role);

      expect(calendarProps.current.editable).toBe(false);
      expect(calendarProps.current.eventStartEditable).toBe(false);
      expect(calendarProps.current.eventDurationEditable).toBe(false);

      await act(async () => {
        await calendarProps.current.eventDrop(eventInfo());
      });

      expect(revert).toHaveBeenCalledTimes(1);
      expect(updateRequests).toHaveLength(0);

      const dialog = await openDetails();

      expect(
        within(dialog).queryByLabelText("Change assigned room")
      ).not.toBeInTheDocument();
    }
  );

  it("persists a valid calendar move", async () => {
    await renderCalendar();

    await act(async () => {
      await calendarProps.current.eventDrop(eventInfo());
    });

    expect(updateRequests).toEqual([{
      course_id: 11,
      room_id: 1,
      weekday: 2,
      start_time: "11:00:00",
      end_time: "12:00:00",
    }]);

    expect(revert).not.toHaveBeenCalled();

    expect(
      calendarProps.current.events[0].extendedProps.session.weekday
    ).toBe(2);

    expect(
      screen.queryByTestId("session-conflict-toast")
    ).not.toBeInTheDocument();
  });

  it("reverts a rejected drag and displays all conflict messages", async () => {
    rejected = true;

    await renderCalendar();

    await act(async () => {
      await calendarProps.current.eventDrop(eventInfo());
    });

    expect(updateRequests).toHaveLength(1);
    expect(revert).toHaveBeenCalledTimes(1);

    const toast = await screen.findByTestId(
      "session-conflict-toast"
    );

    for (const conflict of conflicts) {
      expect(toast).toHaveTextContent(conflict);
    }

    expect(
      calendarProps.current.events[0].extendedProps.session.weekday
    ).toBe(0);

    fireEvent.click(
      within(toast).getByRole("button", {
        name: "Dismiss scheduling conflict",
      })
    );

    expect(
      screen.queryByTestId("session-conflict-toast")
    ).not.toBeInTheDocument();
  });

  it("persists a valid resize", async () => {
    await renderCalendar();

    await act(async () => {
      await calendarProps.current.eventResize(
        eventInfo(0, 9, 10, 30)
      );
    });

    expect(updateRequests[0].end_time).toBe("10:30:00");
    expect(revert).not.toHaveBeenCalled();

    expect(
      calendarProps.current.events[0].extendedProps.session.end_time
    ).toBe("10:30:00");
  });

  it("reverts a rejected resize", async () => {
    rejected = true;

    await renderCalendar();

    await act(async () => {
      await calendarProps.current.eventResize(
        eventInfo(0, 9, 11)
      );
    });

    expect(revert).toHaveBeenCalledTimes(1);

    expect(
      calendarProps.current.events[0].extendedProps.session.end_time
    ).toBe("10:00:00");

    expect(
      await screen.findByTestId("session-conflict-toast")
    ).toHaveTextContent(conflicts[0]);
  });

  it("allows a director to select and save another room", async () => {
    await renderCalendar();

    const dialog = await openDetails();

    const selector = within(dialog).getByLabelText(
      "Change assigned room"
    );

    const saveButton = within(dialog).getByRole("button", {
      name: "Save room change",
    });

    expect(selector).toHaveValue("1");
    expect(saveButton).toBeDisabled();

    selector.focus();

    expect(selector).toHaveFocus();

    fireEvent.change(selector, {
      target: { value: "2" },
    });

    expect(saveButton).toBeEnabled();

    fireEvent.click(saveButton);

    await waitFor(() => {
      expect(
        calendarProps.current.events[0].extendedProps.session.room_id
      ).toBe(2);
    });

    expect(updateRequests[0]).toEqual({
      course_id: 11,
      room_id: 2,
      weekday: 0,
      start_time: "09:00:00",
      end_time: "10:00:00",
    });

    expect(selector).toHaveValue("2");
    expect(saveButton).toBeDisabled();
  });

  it("restores the original room after a rejected room change", async () => {
    rejected = true;

    await renderCalendar();

    const dialog = await openDetails();

    const selector = within(dialog).getByLabelText(
      "Change assigned room"
    );

    fireEvent.change(selector, {
      target: { value: "2" },
    });

    fireEvent.click(
      within(dialog).getByRole("button", {
        name: "Save room change",
      })
    );

    const toast = await screen.findByTestId(
      "session-conflict-toast"
    );

    expect(toast).toHaveTextContent(conflicts[0]);

    await waitFor(() => {
      expect(selector).toHaveValue("1");
    });

    expect(
      calendarProps.current.events[0].extendedProps.session.room_id
    ).toBe(1);

    expect(updateRequests).toHaveLength(1);
  });
});



describe("KAN-61 editing safety and accessibility", () => {
  it("prevents overlapping manual editing requests", async () => {
    await renderCalendar();

    const originalFetch = global.fetch.getMockImplementation();

    let releaseRequest;
    let pendingChange;

    const firstMove = eventInfo();
    const secondMove = {
      ...eventInfo(3, 14, 15),
      revert: vi.fn(),
    };

    global.fetch.mockImplementation((url, options = {}) => {
      if (
        url.endsWith("/timetable/sessions/12")
        && options.method === "PUT"
      ) {
        return new Promise((resolve) => {
          releaseRequest = () =>
            resolve(originalFetch(url, options));
        });
      }

      return originalFetch(url, options);
    });

    await act(async () => {
      pendingChange = calendarProps.current.eventDrop(firstMove);
    });

    await waitFor(() => {
      expect(releaseRequest).toBeTypeOf("function");
    });

    await act(async () => {
      await calendarProps.current.eventDrop(secondMove);
    });

    expect(secondMove.revert).toHaveBeenCalledTimes(1);

    await act(async () => {
      releaseRequest();
      await pendingChange;
    });

    expect(updateRequests).toHaveLength(1);
    expect(updateRequests[0].weekday).toBe(2);

    expect(
      calendarProps.current.events[0].extendedProps.session.weekday
    ).toBe(2);
  });

  it("disables editing controls while a room change is pending", async () => {
    await renderCalendar();

    const dialog = await openDetails();
    const originalFetch = global.fetch.getMockImplementation();

    let releaseRequest;

    global.fetch.mockImplementation((url, options = {}) => {
      if (
        url.endsWith("/timetable/sessions/12")
        && options.method === "PUT"
      ) {
        return new Promise((resolve) => {
          releaseRequest = () =>
            resolve(originalFetch(url, options));
        });
      }

      return originalFetch(url, options);
    });

    const selector = within(dialog).getByLabelText(
      "Change assigned room"
    );

    fireEvent.change(selector, {
      target: { value: "2" },
    });

    fireEvent.click(
      within(dialog).getByRole("button", {
        name: "Save room change",
      })
    );

    await waitFor(() => {
      expect(selector).toBeDisabled();
      expect(calendarProps.current.editable).toBe(false);
      expect(calendarProps.current.eventStartEditable).toBe(false);
      expect(calendarProps.current.eventDurationEditable).toBe(false);
      expect(releaseRequest).toBeTypeOf("function");
    });

    expect(
      within(dialog).getByRole("button", {
        name: "Saving room...",
      })
    ).toBeDisabled();

    await act(async () => {
      releaseRequest();
    });

    await waitFor(() => {
      expect(selector).toBeEnabled();
      expect(calendarProps.current.editable).toBe(true);
      expect(
        calendarProps.current.events[0].extendedProps.session.room_id
      ).toBe(2);
    });

    expect(updateRequests).toHaveLength(1);
  });

  it("announces scheduling conflicts using an accessible alert", async () => {
    rejected = true;

    await renderCalendar();

    await act(async () => {
      await calendarProps.current.eventDrop(eventInfo());
    });

    const toast = await screen.findByTestId(
      "session-conflict-toast"
    );

    const alert = within(toast).getByRole("alert");

    expect(alert).toHaveAttribute("aria-atomic", "true");

    for (const conflict of conflicts) {
      expect(alert).toHaveTextContent(conflict);
    }

    const dismiss = within(toast).getByRole("button", {
      name: "Dismiss scheduling conflict",
    });

    dismiss.focus();
    expect(dismiss).toHaveFocus();

    fireEvent.click(dismiss);

    expect(
      screen.queryByTestId("session-conflict-toast")
    ).not.toBeInTheDocument();
  });

  it("disables dragging and resizing in monthly calendar view", async () => {
    await renderCalendar();

    await act(async () => {
      calendarProps.current.datesSet({
        view: { type: "dayGridMonth" },
      });
    });

    expect(calendarProps.current.editable).toBe(false);
    expect(calendarProps.current.eventStartEditable).toBe(false);
    expect(calendarProps.current.eventDurationEditable).toBe(false);

    await act(async () => {
      calendarProps.current.datesSet({
        view: { type: "timeGridWeek" },
      });
    });

    expect(calendarProps.current.editable).toBe(true);
    expect(calendarProps.current.eventDurationEditable).toBe(true);
  });

  it("rejects manual editing when no user is authenticated", async () => {
    render(
      <AuthContext.Provider
        value={{
          status: "signed-out",
          logOut: vi.fn(),
        }}
      >
        <TimetablePage />
      </AuthContext.Provider>
    );

    await screen.findByRole("button", {
      name: "Databases",
      exact: true,
    });

    expect(calendarProps.current.editable).toBe(false);
    expect(calendarProps.current.eventStartEditable).toBe(false);
    expect(calendarProps.current.eventDurationEditable).toBe(false);

    await act(async () => {
      await calendarProps.current.eventDrop(eventInfo());
    });

    expect(revert).toHaveBeenCalledTimes(1);
    expect(updateRequests).toHaveLength(0);

    const dialog = await openDetails();

    expect(
      within(dialog).queryByLabelText("Change assigned room")
    ).not.toBeInTheDocument();
  });
});
