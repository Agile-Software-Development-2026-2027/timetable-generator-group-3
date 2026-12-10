import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { AvailabilityPanel } from "../availability-panel.jsx";
import { progressLabel, toInputValue, toIsoString, windowFormError, windowState } from "../availability-window.mjs";
import { apiRequest } from "../../../lib/api.js";

vi.mock("../../../lib/api.js", () => ({ apiRequest: vi.fn() }));

const window_ = { degree_id: 7, opens_at: "2026-12-01T08:00:00Z", closes_at: "2026-12-15T17:00:00Z", is_open: true };
const teacher = (id, name, status) => ({ id, name, identifier: `T${id}`, status,
  submitted_at: status === "submitted" ? "2026-12-03T10:00:00Z" : null });
const statusBody = {
  degree_id: 7, window: window_, submitted: 2, total: 4,
  teachers: [teacher(1, "Ada Lovelace", "submitted"), teacher(2, "Alan Turing", "pending"),
    teacher(3, "Grace Hopper", "submitted"), teacher(4, "Linus Torvalds", "pending")],
};

function mockApi(body = statusBody) {
  apiRequest.mockImplementation((path, options) => {
    if (options?.method === "PUT") return Promise.resolve({ ...window_, ...JSON.parse(options.body) });
    if (path.startsWith("/availability/status")) return Promise.resolve(body);
    return Promise.reject(new Error(path));
  });
}

const puts = () => apiRequest.mock.calls.filter(([, options]) => options?.method === "PUT");

beforeEach(() => vi.clearAllMocks());
afterEach(cleanup);

describe("availability window helpers", () => {
  it("converts between API dates and datetime-local inputs", () => {
    const local = toInputValue("2026-12-15T17:00:00Z");
    expect(local).toMatch(/^2026-12-1[56]T\d{2}:00$/);
    expect(toIsoString(local)).toBe("2026-12-15T17:00:00.000Z");
    expect(toInputValue(null)).toBe("");
  });

  it("checks the window dates before saving", () => {
    expect(windowFormError({ opens_at: "", closes_at: "2026-12-15T17:00" })).toBe("Choose when the window opens and closes.");
    expect(windowFormError({ opens_at: "2026-12-15T17:00", closes_at: "2026-12-15T17:00" }))
      .toBe("The window must close after it opens.");
    expect(windowFormError({ opens_at: "2026-12-01T08:00", closes_at: "2026-12-15T17:00" })).toBe("");
  });

  it("names the window state and the progress", () => {
    expect(windowState(null)).toBeNull();
    expect(windowState(window_, new Date("2026-11-30T00:00:00Z"))).toBe("upcoming");
    expect(windowState(window_, new Date("2026-12-05T00:00:00Z"))).toBe("open");
    expect(windowState({ ...window_, is_open: false }, new Date("2026-12-20T00:00:00Z"))).toBe("closed");
    expect(progressLabel({ submitted: 12, total: 18 })).toBe("12 / 18 teachers submitted");
    // The server's state wins over a skewed browser clock.
    expect(windowState({ ...window_, is_open: false, state: "upcoming" }, new Date("2026-12-20T00:00:00Z")))
      .toBe("upcoming");
  });
});

describe("AvailabilityPanel", () => {
  it("shows the window, the progress bar and the pending teachers", async () => {
    mockApi();
    render(<AvailabilityPanel degreeId="7" degreeName="Computer Science" />);

    expect(await screen.findByText("2 / 4 teachers submitted")).toBeInTheDocument();
    expect(apiRequest).toHaveBeenCalledWith("/availability/status?degree_id=7");
    expect(screen.getByRole("progressbar", { name: "Teachers who submitted" })).toHaveAttribute("aria-valuenow", "2");
    expect(screen.getByText("Open")).toBeInTheDocument();
    expect(screen.getByText("2 pending")).toBeInTheDocument();
    expect(screen.getByText("Alan Turing")).toBeInTheDocument();
    expect(screen.queryByText("Ada Lovelace")).toBeNull();
    expect(screen.getByRole("button", { name: "Change window" })).toBeInTheDocument();
  });

  it("opens a window with the chosen dates", async () => {
    mockApi({ degree_id: 7, window: null, submitted: 0, total: 2,
      teachers: [teacher(1, "Ada Lovelace", "pending"), teacher(2, "Alan Turing", "pending")] });
    render(<AvailabilityPanel degreeId="7" />);
    await screen.findByText("0 / 2 teachers submitted");

    fireEvent.change(screen.getByLabelText("Opens"), { target: { value: "2026-12-01T09:00" } });
    fireEvent.change(screen.getByLabelText("Closes"), { target: { value: "2026-12-15T18:00" } });
    fireEvent.click(screen.getByRole("button", { name: "Open window" }));

    await waitFor(() => expect(puts()).toHaveLength(1));
    expect(puts()[0][0]).toBe("/availability/window?degree_id=7");
    expect(JSON.parse(puts()[0][1].body)).toEqual({
      opens_at: new Date("2026-12-01T09:00").toISOString(),
      closes_at: new Date("2026-12-15T18:00").toISOString(),
    });
  });

  it("shows inline errors instead of saving a wrong window", async () => {
    mockApi({ ...statusBody, window: null });
    render(<AvailabilityPanel degreeId="7" />);
    await screen.findByText("2 / 4 teachers submitted");

    fireEvent.click(screen.getByRole("button", { name: "Open window" }));

    expect(screen.getByRole("alert")).toHaveTextContent("Choose when the window opens and closes.");
    expect(puts()).toHaveLength(0);
  });

  it("shows nothing until a degree is selected", () => {
    mockApi();
    const { container } = render(<AvailabilityPanel degreeId="" />);

    expect(container).toBeEmptyDOMElement();
    expect(apiRequest).not.toHaveBeenCalled();
  });

  it("shows the API error", async () => {
    apiRequest.mockRejectedValue(new Error("You do not have access to this degree."));
    render(<AvailabilityPanel degreeId="7" />);

    expect(await screen.findByRole("alert")).toHaveTextContent("You do not have access to this degree.");
  });
});
