import { afterEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import MyCoursesPanel from "../my-courses-panel.jsx";

const assigned = { id: 1, name: "Databases", is_extra: false };
const extra = { id: 2, name: "Statistics", is_extra: true };
const elective = { id: 3, name: "Computer Networks" };

const courses = [assigned, extra];
const availableCourses = [assigned, extra, elective];

function setup(overrides = {}) {
  const props = {
    courses,
    availableCourses,
    onAdd: vi.fn().mockResolvedValue(undefined),
    onRemove: vi.fn().mockResolvedValue(undefined),
    ...overrides,
  };
  return { ...render(<MyCoursesPanel {...props} />), ...props };
}

function addButton() {
  return screen.getByRole("button", {
    name: "Add Computer Networks",
  });
}

function removeButton() {
  return screen.getByRole("button", { name: "Remove Statistics" });
}

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("MyCoursesPanel", () => {
  it("shows both sections as course cards with a summary", () => {
    const { container } = setup();

    expect(screen.getByRole("region", { name: "Your courses" })).toHaveClass("my-courses-section");
    expect(screen.getByRole("region", { name: "Elective courses" })).toBeInTheDocument();
    expect(container.querySelectorAll(".course-row")).toHaveLength(3);
    expect(screen.getByText("Assigned by your degree")).toBeInTheDocument();
    expect(screen.getByText("Elective you added")).toBeInTheDocument();
    expect(container.querySelector(".alert")).toBeNull();
  });

  it("displays assigned and extra courses", () => {
    setup();

    expect(screen.getByRole("heading", { name: "Your courses" })).toBeInTheDocument();
    expect(screen.getByText("Databases")).toBeInTheDocument();
    expect(screen.getByText("Statistics")).toBeInTheDocument();
    expect(screen.getByRole("region", { name: "Your courses" })).toHaveTextContent("2 courses, 0 classes a week");
  });

  it("does not allow removal of assigned courses", () => {
    setup();

    expect(screen.queryByRole("button", {
      name: "Remove Databases",
    })).not.toBeInTheDocument();
    expect(removeButton()).toBeEnabled();
  });

  it("excludes assigned and enrolled courses from available choices", () => {
    setup();

    expect(screen.queryByRole("button", {
      name: "Add Databases",
    })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", {
      name: "Add Statistics",
    })).not.toBeInTheDocument();
    expect(screen.getByRole("button", {
      name: "Add Computer Networks",
    })).toBeInTheDocument();
  });

  it("adds an extra course using its course ID", async () => {
    const { onAdd } = setup();

    expect(addButton()).toBeEnabled();
    fireEvent.click(addButton());

    await waitFor(() => expect(onAdd).toHaveBeenCalledWith(3));
    await waitFor(() => expect(addButton()).toBeEnabled());
  });

  it("removes an extra course using its course ID", async () => {
    const { onRemove } = setup();

    fireEvent.click(removeButton());

    await waitFor(() => expect(onRemove).toHaveBeenCalledWith(2));
    await waitFor(() => expect(removeButton()).toBeEnabled());
  });

  it("prevents repeated submissions during a pending operation", async () => {
    let resolve;
    const onAdd = vi.fn(() => new Promise((done) => { resolve = done; }));
    const { onRemove } = setup({ onAdd });

    fireEvent.click(addButton());

    expect(addButton()).toBeDisabled();
    expect(removeButton()).toBeDisabled();

    fireEvent.click(addButton());
    fireEvent.click(removeButton());

    expect(onAdd).toHaveBeenCalledTimes(1);
    expect(onRemove).not.toHaveBeenCalled();

    await act(async () => { resolve(); });
    expect(removeButton()).toBeEnabled();
  });

  it("displays a loading state and hides enrollment controls", () => {
    setup({ loading: true });

    expect(screen.getByRole("status")).toHaveTextContent("Loading your courses");
    expect(screen.getByRole("status")).toHaveClass("courses-skeleton");
    expect(screen.queryByRole("button", { name: "Add Computer Networks" })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", {
      name: "Remove Statistics",
    })).not.toBeInTheDocument();
  });

  it("displays enrollment errors and permits retry", async () => {
    setup({
      onAdd: vi.fn().mockRejectedValue(new Error("Already enrolled")),
    });

    fireEvent.click(addButton());

    expect(await screen.findByRole("alert")).toHaveTextContent("Already enrolled");
    expect(addButton()).toBeEnabled();
  });

  it("preserves the extra course when removal fails", async () => {
    setup({
      onRemove: vi.fn().mockRejectedValue(new Error("Removal failed")),
    });

    fireEvent.click(removeButton());

    expect(await screen.findByRole("alert")).toHaveTextContent("Removal failed");
    expect(screen.getByText("Statistics")).toBeInTheDocument();
    expect(removeButton()).toBeEnabled();
  });

  it("displays empty course and catalogue messages", () => {
    setup({ courses: [], availableCourses: [] });

    expect(screen.getByText("No assigned or extra courses.")).toBeInTheDocument();
    expect(screen.getByText("No additional courses available.")).toBeInTheDocument();
    expect(screen.queryByRole("button", {
      name: "Add Computer Networks",
    })).not.toBeInTheDocument();
  });

  it("refreshes the course list when parent data changes", () => {
    const { rerender } = setup();

    rerender(<MyCoursesPanel
      courses={[assigned, { ...elective, is_extra: true }]}
      availableCourses={availableCourses}
    />);

    expect(screen.queryByRole("button", {
      name: "Remove Statistics",
    })).not.toBeInTheDocument();
    expect(screen.getByRole("button", {
      name: "Remove Computer Networks",
    })).toBeInTheDocument();
    expect(screen.queryByRole("button", {
      name: "Add Computer Networks",
    })).not.toBeInTheDocument();
  });

  it("does not make direct network requests", async () => {
    const request = vi.fn();
    vi.stubGlobal("fetch", request);

    const { onAdd } = setup();
    fireEvent.click(addButton());

    await waitFor(() => expect(onAdd).toHaveBeenCalledWith(3));
    await waitFor(() => expect(addButton()).toBeEnabled());
    expect(request).not.toHaveBeenCalled();
  });

  it("disables enrollment controls without callbacks", () => {
    setup({ onAdd: undefined, onRemove: undefined });

    expect(addButton()).toBeDisabled();
    expect(removeButton()).toBeDisabled();
  });

});

describe("MyCoursesPanel schedules and clashes", () => {
  const slot = (id, courseId, courseName, weekday, start, end) => ({
    id, course_id: courseId, course_name: courseName, weekday,
    start_time: `${start}:00`, end_time: `${end}:00`, room_code: "MT1",
  });
  const mySessions = [slot(1, 1, "Databases", 0, "09:00", "11:00")];

  it("shows when each course meets", () => {
    setup({ mySessions, publishedSessions: [slot(2, 3, "Computer Networks", 2, "14:00", "16:00")] });

    expect(screen.getByText("Mon 09:00–11:00")).toBeInTheDocument();
    expect(screen.getByText("Wed 14:00–16:00")).toBeInTheDocument();
    expect(screen.getByText("Fits your week")).toBeInTheDocument();
  });

  it("warns about a clash and asks before adding the elective", async () => {
    const { onAdd } = setup({
      mySessions, publishedSessions: [slot(2, 3, "Computer Networks", 0, "10:00", "12:00")],
    });

    expect(screen.getByText("Clashes with Databases on Mon 10:00–12:00")).toBeInTheDocument();

    fireEvent.click(addButton());
    const dialog = screen.getByRole("dialog", { name: "Computer Networks clashes with your timetable" });
    expect(dialog).toHaveTextContent("Mon 10:00–12:00overlaps Databases, Mon 09:00–11:00");
    expect(onAdd).not.toHaveBeenCalled();

    fireEvent.click(within(dialog).getByRole("button", { name: "Cancel" }));
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(onAdd).not.toHaveBeenCalled();

    fireEvent.click(addButton());
    fireEvent.click(screen.getByRole("button", { name: "Add anyway" }));
    await waitFor(() => expect(onAdd).toHaveBeenCalledWith(3));
  });

  it("says when an elective is not scheduled yet", () => {
    setup({ mySessions });

    expect(screen.getAllByText("Not scheduled yet").length).toBeGreaterThan(0);
    expect(screen.queryByText(/Clashes with/)).toBeNull();
  });

  it("filters the electives by name", () => {
    setup({ availableCourses: [...availableCourses, { id: 4, name: "Algorithms" }] });

    fireEvent.change(screen.getByRole("searchbox", { name: "Search electives" }), { target: { value: "netw" } });

    expect(addButton()).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Add Algorithms" })).toBeNull();
  });
});
