import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { VersionsPanel, describeSession } from "./versions-panel.jsx";
import { apiRequest } from "../../lib/api.js";

vi.mock("../../lib/api.js", () => ({ apiRequest: vi.fn() }));

beforeEach(() => vi.resetAllMocks());
afterEach(cleanup);

const session = (overrides = {}) => ({
  course_id: 1, course_name: "Databases", room_id: 3, room_code: "MT1",
  weekday: 0, start_time: "09:00:00", end_time: "10:00:00", ...overrides,
});
const older = { id: 1, degree_id: 7, label: null, published_at: "2026-11-20T10:00:00Z",
  published_by: "u1", session_count: 2 };
const newer = { id: 2, degree_id: 7, label: "Before exams", published_at: "2026-11-25T10:00:00Z",
  published_by: "u1", session_count: 1 };

function mockApi(overrides = {}) {
  apiRequest.mockImplementation(async (path, options) => {
    if (path === "/timetable/versions?degree_id=7") return [newer, older];
    if (path === "/timetable/versions/1" && options?.method === "PATCH") {
      return { ...older, label: JSON.parse(options.body).label };
    }
    if (path === "/timetable/versions/1/restore") return overrides.restore ?? { restored: 2, skipped: 0 };
    if (path === "/timetable/versions/compare?a=1&b=2") return {
      a: older, b: newer, unchanged: 0,
      added: [session({ course_id: 2, course_name: "Networks", weekday: 2 })],
      removed: [],
      moved: [{ before: session({ weekday: 1 }), after: session({ weekday: 3 }) }],
    };
    throw new Error(`Unexpected request ${path}`);
  });
}

async function openDialog(props = {}) {
  render(<VersionsPanel degreeId="7" degreeName="Computer Science" {...props} />);
  fireEvent.click(screen.getByRole("button", { name: "Versions" }));
  const dialog = await screen.findByRole("dialog", { name: "Published versions" });
  await within(dialog).findByText("Before exams");
  return dialog;
}

describe("KAN-66 versions panel", () => {
  it("lists the versions newest first with their labels and class counts", async () => {
    mockApi();
    const dialog = await openDialog();

    const items = within(dialog).getAllByRole("listitem");
    expect(items[0]).toHaveTextContent("Before exams");
    expect(items[0]).toHaveTextContent("1 class");
    expect(items[1]).toHaveTextContent(/Published /);
    expect(items[1]).toHaveTextContent("2 classes");
  });

  it("restores a version only after confirmation and reloads the calendar", async () => {
    mockApi({ restore: { restored: 1, skipped: 1 } });
    const onRestored = vi.fn();
    const dialog = await openDialog({ onRestored });

    fireEvent.click(within(dialog).getByRole("button", { name: /^Restore Published .* to draft$/ }));
    expect(apiRequest).not.toHaveBeenCalledWith("/timetable/versions/1/restore", expect.anything());
    const confirm = within(dialog).getByRole("group", { name: "Confirm restore" });
    expect(confirm).toHaveTextContent("The published timetable stays as it is");
    fireEvent.click(within(confirm).getByRole("button", { name: "Restore to draft" }));

    await waitFor(() => expect(onRestored).toHaveBeenCalled());
    expect(apiRequest).toHaveBeenCalledWith("/timetable/versions/1/restore", { method: "POST" });
    expect(await within(dialog).findByRole("status")).toHaveTextContent("1 classes restored, 1 skipped");
  });

  it("lists the restored classes that conflict with the timetable as it is now", async () => {
    mockApi({ restore: { restored: 1, skipped: 0, conflicts: [{
      course_name: "Databases", weekday: 0, start_time: "09:00:00", end_time: "10:00:00",
      messages: ["Room MT1 is already used by Mechanics on Monday 09:00-10:00."],
    }] } });
    const dialog = await openDialog({ onRestored: vi.fn() });

    fireEvent.click(within(dialog).getByRole("button", { name: /^Restore Published .* to draft$/ }));
    fireEvent.click(within(dialog).getByRole("button", { name: "Restore to draft" }));

    const alert = await within(dialog).findByRole("alert", { name: "Conflicts in the restored draft" });
    expect(alert).toHaveTextContent("1 restored class conflicts with the timetable as it is now");
    expect(alert).toHaveTextContent("Databases, Monday 09:00–10:00 · No room: Room MT1 is already used by Mechanics");
  });

  it("renames a version", async () => {
    mockApi();
    const dialog = await openDialog();

    fireEvent.click(within(dialog).getByRole("button", { name: /^Rename Published/ }));
    fireEvent.change(within(dialog).getByRole("textbox", { name: "Version label" }),
      { target: { value: "First draft" } });
    fireEvent.click(within(dialog).getByRole("button", { name: "Save" }));

    expect(await within(dialog).findByText("First draft")).toBeTruthy();
    expect(apiRequest).toHaveBeenCalledWith("/timetable/versions/1",
      { method: "PATCH", body: JSON.stringify({ label: "First draft" }) });
  });

  it("compares two versions from the older to the newer one", async () => {
    mockApi();
    const dialog = await openDialog();
    const compare = within(dialog).getByRole("button", { name: "Compare selected" });
    expect(compare).toBeDisabled();

    fireEvent.click(within(dialog).getByRole("checkbox", { name: "Compare Before exams" }));
    fireEvent.click(within(dialog).getByRole("checkbox", { name: /^Compare Published/ }));
    fireEvent.click(compare);

    const added = await within(dialog).findByRole("region", { name: "Added" });
    expect(added).toHaveTextContent("Networks Wednesday 09:00–10:00 · MT1");
    expect(within(dialog).getByRole("region", { name: "Removed" })).toHaveTextContent("None");
    expect(within(dialog).getByRole("region", { name: "Moved" }))
      .toHaveTextContent("Databases Tuesday 09:00–10:00 · MT1 → Thursday 09:00–10:00 · MT1");
  });

  it("says when nothing has been published yet", async () => {
    apiRequest.mockResolvedValue([]);
    render(<VersionsPanel degreeId="7" degreeName="Computer Science" />);
    fireEvent.click(screen.getByRole("button", { name: "Versions" }));

    expect(await screen.findByText(/Nothing has been published for this degree yet/)).toBeTruthy();
  });

  it("describes a session without a room", () => {
    expect(describeSession(session({ room_code: null, weekday: 4 }))).toBe("Friday 09:00–10:00 · No room");
  });
});
