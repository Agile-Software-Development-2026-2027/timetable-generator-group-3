import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import TimetablePage from "../page.jsx";
import { downloadTimetableCsv, filenameFrom, timetableCsvPath } from "../export-csv.mjs";

vi.mock("@fullcalendar/react", () => ({ default: () => <div data-testid="calendar-events" /> }));
vi.mock("@fullcalendar/react/daygrid", () => ({ default: {} }));
vi.mock("@fullcalendar/react/timegrid", () => ({ default: {} }));
vi.mock("@fullcalendar/react/list", () => ({ default: {} }));
vi.mock("@fullcalendar/react/themes/breezy", () => ({ default: {} }));

const degreeStructure = {
  id: 7, name: "Computer Science",
  years: [{ id: 101, number: 1, semesters: [{ id: 1001, number: 1 }, { id: 1002, number: 2 }] }],
};
const json = (data, ok = true, status = 200) => Promise.resolve({
  ok, status, json: () => Promise.resolve(data), blob: () => Promise.resolve(new window.Blob(["csv"])),
  headers: { get: (name) => (name === "Content-Disposition"
    ? 'attachment; filename="computer-science-year1-semester2.csv"' : null) },
});

function mockApi(exportResponse = json(null)) {
  global.fetch = vi.fn((url) => {
    if (url.includes("/timetable/export/csv")) return exportResponse;
    if (url.endsWith("/degrees/7")) return json(degreeStructure);
    // Answer a little later, as on a slow CI runner: tests must wait for the options.
    if (url.endsWith("/degrees")) return new Promise((resolve) => setTimeout(resolve, 50))
      .then(() => json([{ id: 7, name: "Computer Science" }]));
    if (url.endsWith("/slot-config")) return json({ working_days: [0, 1, 2, 3, 4], start_time: "09:00:00",
      end_time: "18:00:00", block_minutes: 30 });
    return json([]);
  });
}

// Wait for the degrees to load: choosing "7" before its option exists does nothing.
async function degreeFilter() {
  const degree = await screen.findByRole("combobox", { name: "Filter by degree" });
  await within(degree).findByRole("option", { name: "Computer Science" });
  return degree;
}

const exportCalls = () => global.fetch.mock.calls.filter(([url]) => url.includes("/timetable/export/csv"));

beforeEach(() => {
  window.URL.createObjectURL = vi.fn(() => "blob:timetable");
  window.URL.revokeObjectURL = vi.fn();
  vi.spyOn(window.HTMLAnchorElement.prototype, "click").mockImplementation(() => {});
});

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

it("builds the export path with an optional semester", () => {
  expect(timetableCsvPath(7)).toBe("/timetable/export/csv?degree_id=7");
  expect(timetableCsvPath("7", "1002")).toBe("/timetable/export/csv?degree_id=7&semester_id=1002");
});

it("reads the filename from the Content-Disposition header", () => {
  expect(filenameFrom('attachment; filename="computer-science.csv"')).toBe("computer-science.csv");
  expect(filenameFrom(null)).toBe("timetable.csv");
});

it("downloads the file with the access token and the backend's filename", async () => {
  mockApi();

  await downloadTimetableCsv(7, null, { token: "abc" });

  expect(exportCalls()[0][1].headers).toEqual({ Authorization: "Bearer abc" });
  expect(window.URL.createObjectURL).toHaveBeenCalled();
  expect(window.HTMLAnchorElement.prototype.click).toHaveBeenCalled();
  expect(window.URL.revokeObjectURL).toHaveBeenCalledWith("blob:timetable");
  expect(window.HTMLAnchorElement.prototype.click.mock.contexts[0].download)
    .toBe("computer-science-year1-semester2.csv");
});

it("exports the degree and semester selected in the calendar filters", async () => {
  mockApi();
  render(<TimetablePage />);
  const degree = await degreeFilter();
  const button = screen.getByRole("button", { name: "Export CSV" });

  fireEvent.change(degree, { target: { value: "" } });
  expect(button).toBeDisabled();

  fireEvent.change(degree, { target: { value: "7" } });
  await screen.findByRole("option", { name: "Year 1, Semester 2" });
  fireEvent.change(screen.getByRole("combobox", { name: "Filter by semester" }), { target: { value: "1002" } });
  fireEvent.click(button);

  await waitFor(() => expect(exportCalls()).toHaveLength(1));
  expect(exportCalls()[0][0]).toMatch(/\/timetable\/export\/csv\?degree_id=7&semester_id=1002$/);
  await waitFor(() => expect(window.HTMLAnchorElement.prototype.click).toHaveBeenCalled());
});

it("shows the API error when the export fails", async () => {
  mockApi(json({ detail: "Degree not found." }, false, 404));
  render(<TimetablePage />);
  fireEvent.change(await degreeFilter(), { target: { value: "7" } });
  const button = screen.getByRole("button", { name: "Export CSV" });
  await waitFor(() => expect(button).toBeEnabled());

  fireEvent.click(button);

  expect(await screen.findByText(/Could not export the timetable: Degree not found\./)).toBeInTheDocument();
});
