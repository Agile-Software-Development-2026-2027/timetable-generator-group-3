import { act, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ActivityBar, CalendarSkeleton, LoadingText, PageLoader, SkeletonRows } from "../loading.jsx";
import { changePendingRequests } from "../../../lib/request-activity.js";

describe("ActivityBar", () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  it("shows only for requests that take longer than a moment", () => {
    render(<ActivityBar />);
    const bar = screen.getByTestId("activity-bar");

    act(() => changePendingRequests(1));
    act(() => vi.advanceTimersByTime(100));
    act(() => changePendingRequests(-1));
    act(() => vi.advanceTimersByTime(200));
    expect(bar).not.toHaveClass("is-busy");

    act(() => changePendingRequests(1));
    act(() => vi.advanceTimersByTime(200));
    expect(bar).toHaveClass("is-busy");

    act(() => changePendingRequests(-1));
    expect(bar).not.toHaveClass("is-busy");
  });
});

describe("loading placeholders", () => {
  it("shows a spinner next to the message", () => {
    render(<p role="status"><LoadingText>Loading rooms…</LoadingText></p>);
    expect(screen.getByRole("status")).toHaveTextContent("Loading rooms…");
  });

  it("renders placeholder rows with one announced message", () => {
    render(<table><tbody><SkeletonRows columns={3} rows={4} label="Loading rooms…" /></tbody></table>);
    expect(screen.getAllByRole("row", { hidden: true })).toHaveLength(4);
    expect(screen.getByRole("status")).toHaveTextContent("Loading rooms…");
  });
});

describe("PageLoader and CalendarSkeleton", () => {
  it("announces the page loader message", () => {
    render(<PageLoader label="Checking your session…" />);
    expect(screen.getByRole("status")).toHaveTextContent("Checking your session…");
  });

  it("announces the calendar placeholder and draws placeholder classes", () => {
    const { container } = render(<CalendarSkeleton label="Loading your schedule…" />);
    expect(screen.getByRole("status")).toHaveTextContent("Loading your schedule…");
    expect(container.querySelectorAll(".calendar-skeleton-event").length).toBeGreaterThan(0);
  });
});
