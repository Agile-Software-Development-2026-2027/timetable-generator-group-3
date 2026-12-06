
import { afterEach, expect, it, vi } from "vitest";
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
  default: () => <div>Calendar</div>,
}));
vi.mock("@fullcalendar/react/daygrid", () => ({ default: {} }));
vi.mock("@fullcalendar/react/timegrid", () => ({ default: {} }));
vi.mock("@fullcalendar/react/list", () => ({ default: {} }));
vi.mock("@fullcalendar/react/themes/breezy", () => ({ default: {} }));

const reply = (data) =>
  Promise.resolve({
    ok: true,
    status: 200,
    json: () => Promise.resolve(data),
  });

function mockApi(result) {
  global.fetch = vi.fn((url, options) => {
    if (url.includes("/timetable/preflight?")) {
      return reply({ warnings: [] });
    }

    if (url.endsWith("/degrees/7")) {
      return reply({ id: 7, name: "Computer Science", years: [] });
    }

    if (url.endsWith("/degrees")) {
      return reply([{ id: 7, name: "Computer Science" }]);
    }

    if (url.endsWith("/courses")) {
      return reply([
        {
          id: 1,
          degree_id: 7,
          name: "Physics",
          weekly_hours: 3,
        },
        {
          id: 2,
          degree_id: 7,
          name: "Math",
          weekly_hours: 2,
        },
      ]);
    }

    if (
      url.endsWith("/rooms") ||
      url.includes("/timetable/sessions")
    ) {
      return reply([]);
    }

    if (
      url.endsWith("/timetable/generate") &&
      options?.method === "POST"
    ) {
      return reply(result);
    }

    return reply([]);
  });
}

async function generate() {
  // Wait until degree programmes have loaded.
  const button = await screen.findByRole("button", {
    name: "Generate timetable",
  });

  await waitFor(() => {
    expect(button).toBeEnabled();
  });

  fireEvent.click(button);

  // Wait for the confirmation dialog.
  const confirm = await screen.findByRole("dialog", {
    name: "Generate a new timetable?",
  });

  const select = within(confirm).getByRole("combobox", {
  name: "Degree programme *",
});

await within(confirm).findByRole("option", {
  name: "Computer Science",
});

fireEvent.change(select, { target: { value: "7" } });
  const confirmButton = within(confirm).getByRole("button", {
    name: "Generate timetable",
  });

  await waitFor(() => {
    expect(confirmButton).toBeEnabled();
  });

  fireEvent.click(confirmButton);
}

afterEach(() => {
  cleanup();
  window.localStorage.clear();
  vi.restoreAllMocks();
});

it("shows partial results and the unscheduled course reason", async () => {
  mockApi({
    status: "partial",
    sessions_created: 2,
    total_sessions: 5,
    unscheduled: [
      {
        course_id: 1,
        name: "Physics",
        reason: "No lab has enough seats",
      },
    ],
  });

  render(<TimetablePage />);
  await generate();

  const dialog = await screen.findByRole("dialog", {
    name: "Timetable partially generated",
  });

  expect(dialog).toHaveTextContent(
    "2 of 5 required sessions placed"
  );
  expect(dialog).toHaveTextContent("Physics");
  expect(dialog).toHaveTextContent("No lab has enough seats");

  expect(
    within(dialog).getByRole("progressbar")
  ).toHaveAttribute("aria-valuenow", "2");

  expect(dialog).toHaveTextContent("40%");
});

it("shows infeasible results without reporting success", async () => {
  mockApi({
    status: "infeasible",
    sessions_created: 0,
    total_sessions: 5,
    unscheduled: [],
  });

  render(<TimetablePage />);
  await generate();

  const dialog = await screen.findByRole("dialog", {
    name: "Timetable could not be generated",
  });

  expect(dialog).toHaveTextContent(
    "No unscheduled course details were provided."
  );

  expect(dialog).not.toHaveTextContent(
    "All required courses were scheduled."
  );
});

it("restores the saved result after remounting", async () => {
  mockApi({
    status: "partial",
    sessions_created: 2,
    total_sessions: 5,
    unscheduled: [
      {
        course_id: 1,
        name: "Physics",
        reason: "Teacher unavailable",
      },
    ],
  });

  const first = render(<TimetablePage />);
  await generate();

  const dialog = await screen.findByRole("dialog", {
    name: "Timetable partially generated",
  });

  fireEvent.click(
    within(dialog).getByRole("button", {
      name: "View timetable",
    })
  );

  expect(
    window.localStorage.getItem(
      "timetable-generator:last-generation-result"
    )
  ).toContain("Teacher unavailable");

  first.unmount();

  mockApi(null);
  render(<TimetablePage />);

  const lastResultButton = await screen.findByRole("button", {
    name: "View last result",
  });

  fireEvent.click(lastResultButton);

  const restoredDialog = await screen.findByRole("dialog", {
    name: "Timetable partially generated",
  });

  expect(restoredDialog).toHaveTextContent(
    "Teacher unavailable"
  );
});

it("shows completed progress for a successful generation", async () => {
  mockApi({
    status: "ok",
    sessions_created: 5,
    total_sessions: 5,
    unscheduled: [],
  });

  render(<TimetablePage />);
  await generate();

  const dialog = await screen.findByRole("dialog", {
    name: "Timetable generated",
  });

  expect(dialog).toHaveTextContent(
    "5 of 5 required sessions placed"
  );

  expect(dialog).toHaveTextContent("100%");
});

it("uses the backend session total for the generated scope", async () => {
  // KAN-77: the courses add up to 5 weekly hours, but the generated scope
  // needs 3 sessions (e.g. one semester with 2-hour sessions).
  mockApi({
    status: "partial",
    sessions_created: 2,
    total_sessions: 3,
    unscheduled: [{ course_id: 1, name: "Physics", reason: "Grid capacity" }],
  });

  render(<TimetablePage />);
  await generate();

  const dialog = await screen.findByRole("dialog", {
    name: "Timetable partially generated",
  });

  expect(dialog).toHaveTextContent("2 of 3 required sessions placed");
  expect(dialog).toHaveTextContent("67%");
});

it("shows the close button and status icons without broken characters", async () => {
  mockApi({ status: "ok", sessions_created: 5, total_sessions: 5, unscheduled: [] });

  render(<TimetablePage />);
  await generate();

  const dialog = await screen.findByRole("dialog", { name: "Timetable generated" });

  expect(within(dialog).getByRole("button", { name: "Close generation summary" }))
    .toHaveTextContent("×");
  expect(dialog).toHaveTextContent("✓");
  expect(dialog.textContent).not.toMatch(/Ã|â/);
});


const kan41Quality = {
  score: [0, 2, 120],
  gaps: 2,
  edge_slots: 3,
  same_day_sessions: 1,
  room_changes: 4,
};

it("KAN-41 displays all optimisation quality metrics", async () => {
  mockApi({
    status: "ok",
    sessions_created: 5,
    total_sessions: 5,
    unscheduled: [],
    optimisation: kan41Quality,
  });

  render(<TimetablePage />);
  await generate();

  const dialog = await screen.findByRole("dialog", {
    name: "Timetable generated",
  });

  const quality = within(dialog).getByRole("region", {
    name: "Quality",
  });

  const metrics = [
    ["Student gap slots", "2"],
    ["Edge slots", "3"],
    ["Same-day sessions", "1"],
    ["Extra rooms per course", "4"],
  ];

  for (const [label, value] of metrics) {
    const term = within(quality).getByText(label);
    expect(term.nextElementSibling).toHaveTextContent(value);
  }

  expect(quality).toHaveTextContent("Clingo optimisation score");
  expect(quality).toHaveTextContent("[0,2,120]");
});

it("KAN-41 displays quality for partial generation", async () => {
  mockApi({
    status: "partial",
    sessions_created: 2,
    total_sessions: 5,
    unscheduled: [
      { course_id: 1, name: "Physics", reason: "Grid capacity" },
    ],
    optimisation: kan41Quality,
  });

  render(<TimetablePage />);
  await generate();

  const dialog = await screen.findByRole("dialog", {
    name: "Timetable partially generated",
  });

  expect(within(dialog).getByRole("region", {
    name: "Quality",
  })).toBeInTheDocument();

  expect(dialog).toHaveTextContent("Grid capacity");
});

it("KAN-41 hides quality when generation is infeasible", async () => {
  mockApi({
    status: "infeasible",
    sessions_created: 0,
    total_sessions: 5,
    unscheduled: [],
    optimisation: {
      score: [],
      gaps: 0,
      edge_slots: 0,
      same_day_sessions: 0,
      room_changes: 0,
    },
  });

  render(<TimetablePage />);
  await generate();

  const dialog = await screen.findByRole("dialog", {
    name: "Timetable could not be generated",
  });

  expect(within(dialog).queryByRole("region", {
    name: "Quality",
  })).not.toBeInTheDocument();
});

it("KAN-41 supports older results without optimisation metrics", async () => {
  mockApi({
    status: "ok",
    sessions_created: 5,
    total_sessions: 5,
    unscheduled: [],
  });

  render(<TimetablePage />);
  await generate();

  const dialog = await screen.findByRole("dialog", {
    name: "Timetable generated",
  });

  expect(within(dialog).queryByRole("region", {
    name: "Quality",
  })).not.toBeInTheDocument();

  expect(dialog).toHaveTextContent("100%");
});

it("KAN-41 preserves quality metrics after remounting", async () => {
  mockApi({
    status: "ok",
    sessions_created: 5,
    total_sessions: 5,
    unscheduled: [],
    optimisation: kan41Quality,
  });

  const first = render(<TimetablePage />);
  await generate();

  const dialog = await screen.findByRole("dialog", {
    name: "Timetable generated",
  });

  fireEvent.click(within(dialog).getByRole("button", {
    name: "View timetable",
  }));

  first.unmount();

  mockApi(null);
  render(<TimetablePage />);

  fireEvent.click(await screen.findByRole("button", {
    name: "View last result",
  }));

  const restored = await screen.findByRole("dialog", {
    name: "Timetable generated",
  });

  const quality = within(restored).getByRole("region", {
    name: "Quality",
  });

  expect(quality).toHaveTextContent("[0,2,120]");
});



it("KAN-41 displays proven optimal status", async () => {
  mockApi({
    status: "ok",
    sessions_created: 5,
    total_sessions: 5,
    unscheduled: [],
    optimisation: {
      ...kan41Quality,
      optimality: "optimal",
    },
  });

  render(<TimetablePage />);
  await generate();

  const dialog = await screen.findByRole("dialog", {
    name: "Timetable generated",
  });

  const quality = within(dialog).getByRole("region", {
    name: "Quality",
  });

  expect(
    within(quality).getByText("Proven optimal solution")
  ).toBeInTheDocument();
});


it("KAN-41 distinguishes best-found from optimal", async () => {
  mockApi({
    status: "ok",
    sessions_created: 5,
    total_sessions: 5,
    unscheduled: [],
    optimisation: {
      ...kan41Quality,
      optimality: "best_found",
    },
  });

  render(<TimetablePage />);
  await generate();

  const dialog = await screen.findByRole("dialog", {
    name: "Timetable generated",
  });

  const quality = within(dialog).getByRole("region", {
    name: "Quality",
  });

  expect(
    within(quality).getByText("Best-found solution")
  ).toBeInTheDocument();

  expect(
    within(quality).queryByText("Proven optimal solution")
  ).not.toBeInTheDocument();
});


it("KAN-41 handles older quality results without optimality", async () => {
  mockApi({
    status: "ok",
    sessions_created: 5,
    total_sessions: 5,
    unscheduled: [],
    optimisation: kan41Quality,
  });

  render(<TimetablePage />);
  await generate();

  const dialog = await screen.findByRole("dialog", {
    name: "Timetable generated",
  });

  const quality = within(dialog).getByRole("region", {
    name: "Quality",
  });

  expect(
    within(quality).getByText("Optimality not recorded.")
  ).toBeInTheDocument();
});
