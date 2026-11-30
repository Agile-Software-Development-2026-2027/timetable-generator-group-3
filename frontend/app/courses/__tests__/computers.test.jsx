import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import CoursesPage from "../page.jsx";
import { groupPreflightWarnings } from "../../calendar/preflight-panel.jsx";

// KAN-65: courses can require a room with computers.
const course = (id, name, requiresComputers) => ({
  id, name, degree_id: 1, degree: "Computer Science", year_id: 1, year: 1, semester_id: 1, semester: 1,
  weekly_hours: 4, session_duration_minutes: 60, enrolled_students: 30, requires_lab: false,
  requires_projector: false, requires_computers: requiresComputers,
});
const courses = [course(10, "Programming", true), course(11, "Algebra", false)];

const reply = (data) => Promise.resolve({ ok: true, status: 200, json: () => Promise.resolve(data) });

function mockApi() {
  global.fetch = vi.fn((url, options) => {
    if (options?.method === "PUT") return reply(courses[1]);
    if (url.includes("/slot-config")) return reply({ block_minutes: 30 });
    if (url.includes("/teachers")) return reply([]);
    if (url.includes("/courses")) return reply(courses);
    if (url.endsWith("/degrees/1")) return reply({ id: 1, name: "Computer Science", years: [{ id: 1, number: 1, semesters: [{ id: 1, number: 1 }] }] });
    if (url.endsWith("/degrees")) return reply([{ id: 1, name: "Computer Science" }]);
    return reply([]);
  });
}

async function openEditor(name) {
  fireEvent.click(await screen.findByRole("button", { name: `Edit ${name}` }));
  return within(await screen.findByRole("dialog", { name: "Edit course" }));
}

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

describe("Requires computers", () => {
  it("tags courses that need computers in the course list", async () => {
    mockApi();
    render(<CoursesPage />);

    const programming = (await screen.findByRole("rowheader", { name: "Programming" })).closest("tr");
    expect(within(programming).getByText("Computers")).toBeInTheDocument();
    const algebra = screen.getByRole("rowheader", { name: "Algebra" }).closest("tr");
    expect(within(algebra).queryByText("Computers")).not.toBeInTheDocument();
  });

  it("shows the saved value in the course form", async () => {
    mockApi();
    render(<CoursesPage />);

    const dialog = await openEditor("Programming");

    expect(dialog.getByLabelText("Requires computers")).toBeChecked();
  });

  it("sends requires_computers when the course is saved", async () => {
    mockApi();
    render(<CoursesPage />);

    const dialog = await openEditor("Algebra");
    const checkbox = dialog.getByLabelText("Requires computers");
    expect(checkbox).not.toBeChecked();
    fireEvent.click(checkbox);
    fireEvent.submit(checkbox.closest("form"));

    await waitFor(() => expect(global.fetch.mock.calls.some(([, options]) => options?.method === "PUT")).toBe(true));
    const [, options] = global.fetch.mock.calls.find(([, request]) => request?.method === "PUT");
    expect(JSON.parse(options.body).requires_computers).toBe(true);
  });

  it("labels the preflight warning", () => {
    const [group] = groupPreflightWarnings([
      { type: "missing_computers", message: "Programming: No room with computers is configured.", course_id: 10 },
    ]);

    expect(group.label).toBe("Computer requirement");
  });
});
