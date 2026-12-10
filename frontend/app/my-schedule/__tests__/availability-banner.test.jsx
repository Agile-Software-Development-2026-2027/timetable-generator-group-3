import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import AvailabilityBanner from "../availability-banner.jsx";
import { bannerState, bannerText, hasSubmitted, isReadOnly } from "../availability-banner.mjs";
import { apiRequest } from "../../../lib/api.js";

vi.mock("../../../lib/api.js", () => ({ apiRequest: vi.fn() }));

const NOW = new Date("2026-12-09T12:00:00Z");
const OPEN = { is_open: true, opens_at: "2026-12-07T08:00:00Z", closes_at: "2026-12-18T17:00:00Z", submitted_at: null };
const SUBMITTED = { ...OPEN, submitted_at: "2026-12-08T10:00:00Z" };
const CLOSED = { is_open: false, opens_at: "2026-11-01T08:00:00Z", closes_at: "2026-11-15T17:00:00Z", submitted_at: null };
const UPCOMING = { is_open: false, opens_at: "2026-12-20T08:00:00Z", closes_at: "2026-12-30T17:00:00Z", submitted_at: null };
const NONE = { is_open: false, opens_at: null, closes_at: null, submitted_at: null };

function mockApi(view, submit = () => Promise.resolve(SUBMITTED)) {
  apiRequest.mockImplementation((path, options) => (options?.method === "POST" ? submit() : Promise.resolve(view)));
}

beforeEach(() => vi.clearAllMocks());
afterEach(cleanup);

describe("availability banner helpers", () => {
  it("names the window state, like the API's editing rule", () => {
    expect(bannerState(NONE, NOW)).toBeNull();
    expect(bannerState(OPEN, NOW)).toBe("open");
    expect(bannerState(UPCOMING, NOW)).toBe("upcoming");
    expect(bannerState(CLOSED, NOW)).toBe("closed");
    expect([NONE, OPEN, UPCOMING, CLOSED].map(isReadOnly)).toEqual([false, false, true, true]);
    // The server's state wins over a skewed browser clock.
    expect(bannerState({ ...CLOSED, state: "upcoming" }, NOW)).toBe("upcoming");
    expect(bannerState({ ...NONE, state: "none" }, NOW)).toBeNull();
  });

  it("only counts a submission made in the current window", () => {
    expect(hasSubmitted(SUBMITTED)).toBe(true);
    expect(hasSubmitted({ ...OPEN, submitted_at: "2026-11-02T10:00:00Z" })).toBe(false);
    expect(hasSubmitted(OPEN)).toBe(false);
  });

  it("tells the teacher the deadline or what happened", () => {
    expect(bannerText(OPEN, NOW).title).toMatch(/^Submit your availability by .*18 Dec/);
    expect(bannerText(SUBMITTED, NOW).title).toMatch(/^Availability submitted on .*8 Dec/);
    expect(bannerText(UPCOMING, NOW).title).toMatch(/^Availability opens on .*20 Dec/);
    expect(bannerText(CLOSED, NOW).detail).toBe("Your availability was not submitted. It is now read-only: contact your director.");
    expect(bannerText(NONE, NOW)).toBeNull();
  });
});

describe("AvailabilityBanner", () => {
  it("shows the deadline and submits the availability", async () => {
    mockApi(OPEN);
    const onChange = vi.fn();
    render(<AvailabilityBanner teacherId={45} onChange={onChange} />);

    expect(await screen.findByText(/^Submit your availability by/)).toBeInTheDocument();
    expect(apiRequest).toHaveBeenCalledWith("/teachers/45/availability/window");
    fireEvent.click(screen.getByRole("button", { name: "Submit availability" }));

    expect(await screen.findByText(/^Availability submitted on/)).toBeInTheDocument();
    expect(apiRequest).toHaveBeenCalledWith("/teachers/45/availability/submit", { method: "POST" });
    expect(screen.getByRole("button", { name: "Submit again" })).toBeEnabled();
    expect(onChange).toHaveBeenLastCalledWith(SUBMITTED);
  });

  it("asks to save the grid before submitting", async () => {
    mockApi(OPEN);
    render(<AvailabilityBanner teacherId={45} dirty />);

    expect(await screen.findByRole("button", { name: "Submit availability" })).toBeDisabled();
    expect(screen.getByText("Save your changes before submitting.")).toBeInTheDocument();
  });

  it("links to the grid from /my-schedule", async () => {
    mockApi(OPEN);
    render(<AvailabilityBanner teacherId={45} editLink />);

    expect(await screen.findByRole("link", { name: "Edit my availability" })).toHaveAttribute("href", "/my-availability");
  });

  it("has no submit button once the window is closed", async () => {
    mockApi(CLOSED);
    render(<AvailabilityBanner teacherId={45} />);

    expect(await screen.findByText(/^The availability window closed on/)).toBeInTheDocument();
    expect(screen.queryByRole("button")).toBeNull();
  });

  it("shows nothing while no window was set", async () => {
    mockApi(NONE);
    const onChange = vi.fn();
    const { container } = render(<AvailabilityBanner teacherId={45} onChange={onChange} />);

    await waitFor(() => expect(onChange).toHaveBeenLastCalledWith(NONE));
    expect(container).toBeEmptyDOMElement();
  });

  it("shows the API error when submitting fails", async () => {
    mockApi(OPEN, () => Promise.reject(new Error("The availability window is closed.")));
    render(<AvailabilityBanner teacherId={45} />);
    fireEvent.click(await screen.findByRole("button", { name: "Submit availability" }));

    expect(await screen.findByRole("alert")).toHaveTextContent("The availability window is closed.");
  });
});
