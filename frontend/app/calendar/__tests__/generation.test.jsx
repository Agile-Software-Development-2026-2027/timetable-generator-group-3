import { afterEach, describe, expect, it, vi } from "vitest";
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import TimetablePage from "../page.jsx";

vi.mock("@fullcalendar/react", () => ({
  default: ({ events }) => <div data-testid="calendar">
    {events.map((event) => <span key={event.id}>{event.title}</span>)}
  </div>,
}));
vi.mock("@fullcalendar/react/daygrid", () => ({ default: {} }));
vi.mock("@fullcalendar/react/timegrid", () => ({ default: {} }));
vi.mock("@fullcalendar/react/list", () => ({ default: {} }));
vi.mock("@fullcalendar/react/themes/breezy", () => ({ default: {} }));

const response = (data, ok = true, status = 200) =>
  Promise.resolve({
    ok,
    status,
    json: () => Promise.resolve(data),
  });

function mockApi(result, {
  sessionAfterGeneration = null,
  failClear = false,
  degrees = [{ id: 7, name: "Computer Science" }],
} = {}) {
  let generationComplete = false;
  global.fetch = vi.fn((url, options) => {
    if (url.includes("/timetable/preflight?")) {
      return response({ warnings: [] });
    }
    if (url.endsWith("/degrees/7")) return response({
      id: 7, name: "Computer Science", years: [],
    });
    if (url.endsWith("/degrees")) return response(degrees);
    if (url.endsWith("/courses")) return response([
      { id: 1, degree_id: 7, name: "Algorithms", weekly_hours: 2 },
    ]);
    if (url.endsWith("/rooms")) return response([]);
    if (url.includes("/timetable/sessions") && options?.method === "DELETE") {
      return failClear
        ? response({ detail: "Clear failed" }, false, 500)
        : response({});
    }
    if (url.includes("/timetable/sessions")) {
      return response(generationComplete && sessionAfterGeneration ? [sessionAfterGeneration] : []);
    }
    if (url.endsWith("/slot-config")) return response({ working_days: [0, 1, 2, 3, 4], start_time: "09:00:00", end_time: "18:00:00", block_minutes: 30 });
    if (url.endsWith("/timetable/generate") && options?.method === "POST") {
      generationComplete = true;
      return response(result);
    }
    return response([]);
  });
}

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

describe("Timetable generation", () => {
  it("loads every current degree programme without using a cached degree list", async () => {
    mockApi({ status: "ok", sessions_created: 0 }, {
      degrees: [
        { id: 7, name: "Computer Science" },
        { id: 8, name: "Artificial Intelligence and Computer Science" },
        { id: 9, name: "Software Engineering" },
      ],
    });
    render(<TimetablePage />);

    const degreeSelect = await screen.findByRole("combobox", {
      name: "Degree programme",
    });

    for (const name of [
      "Computer Science",
      "Artificial Intelligence and Computer Science",
      "Software Engineering",
    ]) {
      expect(within(degreeSelect).getByRole("option", { name })).toBeInTheDocument();
    }

    expect(global.fetch).toHaveBeenCalledWith(
      expect.stringMatching(/\/degrees$/),
      expect.objectContaining({ cache: "no-store" }),
    );
  });

  it("refreshes the calendar sessions after generation without reloading the page", async () => {
    mockApi(
      { status: "ok", sessions_created: 1, unscheduled: [] },
      {
        sessionAfterGeneration: {
          id: 41,
          course_id: 1,
          room_id: null,
          weekday: 0,
          start_time: "09:00:00",
          end_time: "10:00:00",
          course_name: "Algorithms",
          degree_name: "Computer Science",
          room_code: null,
          teacher_names: [],
        },
      }
    );
    render(<TimetablePage />);

    const degreeSelect = await screen.findByRole("combobox", {
      name: "Degree programme",
    });

    await waitFor(() => {
      expect(
        within(degreeSelect).getByRole("option", {
          name: "Computer Science",
        })
      ).toBeInTheDocument();
    });

    fireEvent.change(degreeSelect, {
      target: { value: "7" },
    });

    const generateButton = await screen.findByRole("button", {
      name: "Generate timetable",
    });

    await waitFor(() => expect(generateButton).toBeEnabled());

    expect(screen.getByTestId("calendar")).not.toHaveTextContent("Algorithms");

    fireEvent.click(generateButton);

    const confirmation = await screen.findByRole("dialog", { name: "Generate a new timetable?" });
    const confirmButton = within(confirmation).getByRole("button", {
      name: "Generate timetable",
    });

    await waitFor(() => expect(confirmButton).toBeEnabled());

    fireEvent.click(confirmButton);

    await waitFor(() => expect(screen.getByTestId("calendar")).toHaveTextContent("Algorithms"));
    expect(global.fetch.mock.calls.filter(([url]) => url.includes("/timetable/sessions"))).toHaveLength(2);
  });

  it("does not generate when a degree is selected or confirmation is cancelled", async () => {
    mockApi({ status: "ok", sessions_created: 2 });
    render(<TimetablePage />);

    const select = await screen.findByRole("combobox", { name: "Degree programme" });
    const generateButton = await screen.findByRole("button", { name: "Generate timetable" });
    expect(within(select).getByRole("option", { name: "Computer Science" })).toBeInTheDocument();
    fireEvent.change(select, { target: { value: "7" } });

    await waitFor(() => expect(generateButton).toBeEnabled());

    expect(
      global.fetch.mock.calls.some(([, options]) => options?.method === "POST")
    ).toBe(false);

    fireEvent.click(generateButton);

    const dialog = await screen.findByRole("dialog", {
      name: "Generate a new timetable?",
    });

    const dialogDegreeSelect = within(dialog).getByRole("combobox", {
      name: "Degree programme *",
    });

    await within(dialog).findByRole("option", {
      name: "Computer Science",
    });

    fireEvent.change(dialogDegreeSelect, { target: { value: "7" } });

    expect(dialog).toHaveTextContent("Computer Science");

    fireEvent.click(
      within(dialog).getByRole("button", {
        name: "Keep current timetable",
      })
    );

    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();

    expect(
      global.fetch.mock.calls.some(([, options]) => options?.method === "POST")
    ).toBe(false);
  });

  it.each([
    ["ok", "Timetable generated"],
    ["partial", "Timetable partially generated"],
    ["infeasible", "Timetable could not be generated"],
  ])("reports %s without calling it full success", async (status, message) => {
    mockApi({
      status,
      sessions_created: status === "infeasible" ? 0 : 2,
      unscheduled: [],
    });

    render(<TimetablePage />);

    const generateButton = await screen.findByRole("button", {
      name: "Generate timetable",
    });

    await waitFor(() => expect(generateButton).toBeEnabled());

    fireEvent.click(generateButton);

    const confirmation = await screen.findByRole("dialog", {
      name: "Generate a new timetable?",
    });

    const select = within(confirmation).getByRole("combobox", {
  name: "Degree programme *",
});

await within(confirmation).findByRole("option", {
  name: "Computer Science",
});

fireEvent.change(select, { target: { value: "7" } });

    const confirmButton = within(confirmation).getByRole("button", {
      name: "Generate timetable",
    });

    await waitFor(() => expect(confirmButton).toBeEnabled());

    fireEvent.click(confirmButton);

    expect(
      (await screen.findAllByText(new RegExp(message))).length
    ).toBeGreaterThan(0);

    await waitFor(() => {
      const call = global.fetch.mock.calls.find(
        ([, options]) => options?.method === "POST"
      );

      expect(JSON.parse(call[1].body)).toEqual({
        degree_id: 7,
        semester_id: null,
      });
    });
  });
});

describe("Clear timetable", () => {
  it("does not allow clearing when no degree is selected", async () => {
    mockApi({}, { degrees: [] });
    render(<TimetablePage />);

    const clearButton = await screen.findByRole("button", {
      name: "Clear timetable",
    });

    expect(clearButton).toBeDisabled();

    expect(
      global.fetch.mock.calls.some(
        ([, options]) => options?.method === "DELETE"
      )
    ).toBe(false);
  });

  it("clears the timetable for the selected degree", async () => {
    mockApi({});
    render(<TimetablePage />);

    // Select the degree directly from the calendar page.
    const degreeSelect = await screen.findByRole("combobox", {
      name: "Degree programme",
    });

    await waitFor(() => {
      expect(
        within(degreeSelect).getByRole("option", {
          name: "Computer Science",
        })
      ).toBeInTheDocument();
    });

    fireEvent.change(degreeSelect, {
      target: { value: "7" },
    });

    const clearButton = screen.getByRole("button", {
      name: "Clear timetable",
    });

    await waitFor(() => {
      expect(clearButton).toBeEnabled();
    });

    // No DELETE request should happen before clicking Clear.
    expect(
      global.fetch.mock.calls.some(
        ([, options]) => options?.method === "DELETE"
      )
    ).toBe(false);

    fireEvent.click(clearButton);

    await waitFor(() => {
      const deleteCall = global.fetch.mock.calls.find(
        ([url, options]) =>
          url.includes("/timetable/sessions?degree_id=7") &&
          options?.method === "DELETE"
      );

      expect(deleteCall).toBeDefined();
    });
  });

  it("shows an error when clearing fails", async () => {
    mockApi({}, { failClear: true });
    render(<TimetablePage />);

    // Select a valid degree before requesting deletion.
    const degreeSelect = await screen.findByRole("combobox", {
      name: "Degree programme",
    });

    await waitFor(() => {
      expect(
        within(degreeSelect).getByRole("option", {
          name: "Computer Science",
        })
      ).toBeInTheDocument();
    });

    fireEvent.change(degreeSelect, {
      target: { value: "7" },
    });

    const clearButton = screen.getByRole("button", {
      name: "Clear timetable",
    });

    await waitFor(() => {
      expect(clearButton).toBeEnabled();
    });

    fireEvent.click(clearButton);

    // API failure must be shown to the user.
    expect(
      await screen.findByText(/Could not clear the timetable/i)
    ).toBeInTheDocument();

    expect(
      global.fetch.mock.calls.some(
        ([url, options]) =>
          url.includes("/timetable/sessions?degree_id=7") &&
          options?.method === "DELETE"
      )
    ).toBe(true);
  });
});
