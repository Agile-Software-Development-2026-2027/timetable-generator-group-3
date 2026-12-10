import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, renderHook, screen, within } from "@testing-library/react";
import AvailabilityGrid, { useLeaveWarning } from "../availability-grid.jsx";
import { apiRequest } from "../../../lib/api.js";

vi.mock("../../../lib/api.js", () => ({ apiRequest: vi.fn() }));

const slots = [
  { index: 0, start: "09:00", end: "09:30" },
  { index: 1, start: "09:30", end: "10:00" },
  { index: 2, start: "10:00", end: "10:30" },
];
const grid = { config: {}, grid: { Monday: slots, Tuesday: slots } };

function mockApi(saved = [], put = (body) => Promise.resolve(JSON.parse(body))) {
  apiRequest.mockImplementation((path, options) => {
    if (options?.method === "PUT") return put(options.body);
    if (path === "/slot-config/grid") return Promise.resolve(grid);
    if (path === "/teachers/45/availability") return Promise.resolve(saved);
    return Promise.reject(new Error(`Unexpected ${path}`));
  });
}

const cell = (label) => screen.getByRole("button", { name: new RegExp(`^${label}`) });
// Pick blocks with the pointer, from the first label to the last, then release.
function pick(first, last = first) {
  fireEvent.pointerDown(cell(first), { button: 0 });
  if (last !== first) fireEvent.pointerEnter(cell(last));
  fireEvent.pointerUp(window);
}

const choose = (state) => fireEvent.click(within(screen.getByRole("dialog")).getByRole("button", { name: state }));
const putBody = () => JSON.parse(apiRequest.mock.calls.find(([, o]) => o?.method === "PUT")[1].body);

beforeEach(() => vi.clearAllMocks());
afterEach(cleanup);

describe("AvailabilityGrid", () => {
  it("shows the saved availability on the slot grid", async () => {
    mockApi([{ weekday: 1, start_time: "09:30:00", end_time: "10:00:00", availability_type: "preferred" }]);
    render(<AvailabilityGrid teacherId={45} />);

    expect(await screen.findByRole("button", { name: "Tuesday 09:30–10:00: Preferred" })).toBeInTheDocument();
    expect(cell("Monday 09:00–09:30")).toHaveAccessibleName("Monday 09:00–09:30: Available");
    // The key counts the blocks marked unavailable and preferred.
    expect(screen.getByLabelText("Availability key")).toHaveTextContent("AvailableUnavailable0Preferred1");
  });

  it("shows a placeholder grid while it loads", () => {
    apiRequest.mockImplementation(() => new Promise(() => {}));
    render(<AvailabilityGrid teacherId={45} />);

    expect(screen.getByRole("status")).toHaveTextContent("Loading your availability…");
    expect(screen.queryByRole("table")).toBeNull();
  });

  it("marks a block only after an option is chosen in the menu", async () => {
    mockApi();
    render(<AvailabilityGrid teacherId={45} />);
    await screen.findByRole("button", { name: /^Monday 09:00/ });

    pick("Monday 09:00");
    const menu = screen.getByRole("dialog", { name: "Mark 1 block" });
    expect(cell("Monday 09:00")).toHaveAccessibleName("Monday 09:00–09:30: Available");
    expect(cell("Monday 09:00")).toHaveClass("is-selected");
    expect(document.activeElement).toBe(within(menu).getByRole("button", { name: "Available" }));

    choose("Preferred");
    expect(cell("Monday 09:00")).toHaveAccessibleName("Monday 09:00–09:30: Preferred");
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(cell("Monday 09:00")).not.toHaveClass("is-selected");
  });

  it("marks every block of a drag at once", async () => {
    mockApi();
    render(<AvailabilityGrid teacherId={45} />);
    await screen.findByRole("button", { name: /^Monday 09:00/ });

    fireEvent.pointerDown(cell("Monday 09:00"), { button: 0 });
    fireEvent.pointerEnter(cell("Tuesday 09:30"));
    expect(screen.queryByRole("dialog")).toBeNull();
    fireEvent.pointerUp(window);
    fireEvent.pointerEnter(cell("Tuesday 10:00"));
    expect(screen.getByRole("dialog", { name: "Mark 4 blocks" })).toBeInTheDocument();
    choose("Unavailable");

    for (const label of ["Monday 09:00", "Monday 09:30", "Tuesday 09:00", "Tuesday 09:30"]) {
      expect(cell(label).getAttribute("aria-label")).toMatch(/Unavailable$/);
    }
    expect(cell("Tuesday 10:00").getAttribute("aria-label")).toMatch(/Available$/);
  });

  it("closes the menu without changes on Cancel or Escape", async () => {
    mockApi();
    render(<AvailabilityGrid teacherId={45} />);
    await screen.findByRole("button", { name: /^Monday 09:00/ });

    pick("Monday 09:00");
    choose("Cancel");
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(document.activeElement).toBe(cell("Monday 09:00"));

    pick("Monday 09:30");
    fireEvent.keyDown(document, { key: "Escape" });
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(screen.queryByText("Unsaved changes")).toBeNull();
  });

  it("works with the keyboard: Enter opens the menu, arrows move", async () => {
    mockApi();
    render(<AvailabilityGrid teacherId={45} />);
    const monday = await screen.findByRole("button", { name: /^Monday 09:00/ });

    fireEvent.click(monday, { detail: 0 });
    choose("Unavailable");
    expect(monday).toHaveAccessibleName("Monday 09:00–09:30: Unavailable");
    expect(document.activeElement).toBe(monday);
    fireEvent.keyDown(monday, { key: "ArrowRight" });
    expect(document.activeElement).toBe(cell("Tuesday 09:00"));
    fireEvent.keyDown(document.activeElement, { key: "ArrowDown" });
    expect(document.activeElement).toBe(cell("Tuesday 09:30"));
  });

  it("flags unsaved changes, then saves them as time ranges", async () => {
    mockApi();
    const onDirtyChange = vi.fn();
    const onSaved = vi.fn();
    render(<AvailabilityGrid teacherId={45} onDirtyChange={onDirtyChange} onSaved={onSaved} />);
    await screen.findByRole("button", { name: /^Monday 09:00/ });

    pick("Monday 09:00", "Monday 09:30");
    choose("Unavailable");
    expect(screen.getByText("Unsaved changes")).toBeInTheDocument();
    expect(onDirtyChange).toHaveBeenLastCalledWith(true);

    fireEvent.click(screen.getByRole("button", { name: "Save availability" }));

    expect(await screen.findByText("Availability saved.")).toBeInTheDocument();
    expect(putBody()).toEqual([
      { weekday: 0, start_time: "09:00:00", end_time: "10:00:00", availability_type: "unavailable" },
    ]);
    expect(apiRequest).toHaveBeenCalledWith("/teachers/45/availability", expect.objectContaining({ method: "PUT" }));
    expect(onSaved).toHaveBeenCalled();
    expect(onDirtyChange).toHaveBeenLastCalledWith(false);
    expect(screen.queryByText("Unsaved changes")).not.toBeInTheDocument();
  });

  it("discards unsaved changes", async () => {
    mockApi();
    render(<AvailabilityGrid teacherId={45} />);
    await screen.findByRole("button", { name: /^Monday 09:00/ });
    pick("Monday 09:00");
    choose("Unavailable");

    fireEvent.click(screen.getByRole("button", { name: "Discard changes" }));

    expect(cell("Monday 09:00")).toHaveAccessibleName("Monday 09:00–09:30: Available");
  });

  it("shows the API error when saving fails", async () => {
    mockApi([], () => Promise.reject(new Error("Entry 1: Saturday is not a working day.")));
    render(<AvailabilityGrid teacherId={45} />);
    await screen.findByRole("button", { name: /^Monday 09:00/ });
    pick("Monday 09:00");
    choose("Unavailable");

    fireEvent.click(screen.getByRole("button", { name: "Save availability" }));

    expect(await screen.findByRole("alert")).toHaveTextContent("Saturday is not a working day.");
    expect(screen.getByText("Unsaved changes")).toBeInTheDocument();
  });
});

describe("AvailabilityGrid lunch break", () => {
  const lunchSlots = [
    { index: 0, start: "12:00", end: "12:30" },
    { index: 1, start: "14:30", end: "15:00" },
  ];

  it("shows a row that is not clickable and does not change the saved entries", async () => {
    apiRequest.mockImplementation((path, options) => {
      if (options?.method === "PUT") return Promise.resolve(JSON.parse(options.body));
      if (path === "/slot-config/grid") return Promise.resolve({ config: {}, grid: { Monday: lunchSlots } });
      return Promise.resolve([]);
    });
    render(<AvailabilityGrid teacherId={45} />);
    await screen.findByRole("button", { name: /^Monday 12:00/ });

    const gap = screen.getByText("Lunch break").closest("tr");
    expect(gap).toHaveTextContent("Lunch break 12:30–14:30");
    expect(within(gap).queryByRole("button")).toBeNull();

    cell("Monday 12:00").focus();
    fireEvent.keyDown(cell("Monday 12:00"), { key: "ArrowDown" });
    expect(document.activeElement).toBe(cell("Monday 14:30"));

    pick("Monday 12:00", "Monday 14:30");
    choose("Unavailable");
    fireEvent.click(screen.getByRole("button", { name: "Save availability" }));

    await screen.findByText("Availability saved.");
    expect(putBody().map((e) => [e.start_time, e.end_time])).toEqual([
      ["12:00:00", "12:30:00"], ["14:30:00", "15:00:00"],
    ]);
  });

  it("shows no break row when the blocks follow each other", async () => {
    mockApi();
    render(<AvailabilityGrid teacherId={45} />);
    await screen.findByRole("button", { name: /^Monday 09:00/ });

    expect(screen.queryByText("Lunch break")).toBeNull();
  });
});

describe("AvailabilityGrid read-only (KAN-73)", () => {
  it("cannot be changed while the availability window is closed", async () => {
    mockApi([{ weekday: 0, start_time: "09:00:00", end_time: "09:30:00", availability_type: "preferred" }]);
    render(<AvailabilityGrid teacherId={45} readOnly />);
    const monday = await screen.findByRole("button", { name: "Monday 09:00–09:30: Preferred" });

    expect(monday).toBeDisabled();
    fireEvent.pointerDown(monday, { button: 0 });
    fireEvent.click(monday, { detail: 0 });
    expect(monday).toHaveAccessibleName("Monday 09:00–09:30: Preferred");
    expect(screen.getByText("The availability window is closed: your availability is read-only.")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Save availability" })).toBeNull();
  });
});

describe("useLeaveWarning", () => {
  afterEach(() => vi.restoreAllMocks());

  it("asks before following a link only while changes are unsaved", () => {
    const confirm = vi.spyOn(window, "confirm").mockReturnValue(false);
    const link = document.body.appendChild(document.createElement("a"));
    link.href = "/";
    const { rerender, unmount } = renderHook(({ dirty }) => useLeaveWarning(dirty), { initialProps: { dirty: true } });

    const blocked = !fireEvent.click(link);
    expect(confirm).toHaveBeenCalledTimes(1);
    expect(blocked).toBe(true);

    rerender({ dirty: false });
    fireEvent.click(link);
    expect(confirm).toHaveBeenCalledTimes(1);
    unmount();
    link.remove();
  });
});
