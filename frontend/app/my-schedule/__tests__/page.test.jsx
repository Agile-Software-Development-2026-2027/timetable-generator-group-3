import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import MySchedulePage from "../page.jsx";
import { useAuth } from "../../components/auth-provider.jsx";
import { redirectFor } from "../../../lib/auth-rules.js";

vi.mock("../../components/auth-provider.jsx", () => ({
  useAuth: vi.fn(),
}));

vi.mock("../../components/app-shell.jsx", () => ({
  AppNav: ({ current }) => <nav data-testid="navigation">{current}</nav>,
}));

vi.mock("../availability-banner.jsx", () => ({
  default: ({ editLink }) => <div data-testid="availability-banner">{editLink ? "with link" : ""}</div>,
}));

vi.mock("../teacher-schedule.jsx", () => ({
  default: ({ teacherId }) => <div data-testid="teacher-schedule">{teacherId}</div>,
}));

describe("MySchedulePage - KAN-58", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    useAuth.mockReturnValue({ status: "signed-in", role: "teacher", me: { teacher_id: 45 } });
  });

  afterEach(cleanup);

  it("shows only the teacher's weekly schedule", () => {
    render(<MySchedulePage />);

    expect(screen.getByRole("heading", { name: "My schedule" })).toBeTruthy();
    expect(screen.getByTestId("navigation").textContent).toBe("/my-schedule");
    expect(screen.getByTestId("teacher-schedule").textContent).toBe("45");
  });

  it("shows the availability deadline above the schedule, with a link to the grid (KAN-73)", () => {
    render(<MySchedulePage />);

    const banner = screen.getByTestId("availability-banner");
    expect(banner.textContent).toBe("with link");
    expect(banner.compareDocumentPosition(screen.getByTestId("teacher-schedule"))
      & window.Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });

  it.each([null, undefined, 0, -1, 2.5, "45"])("says the account is not linked for teacher ID %s", (teacherId) => {
    useAuth.mockReturnValue({ status: "signed-in", role: "teacher", me: { teacher_id: teacherId } });

    render(<MySchedulePage />);

    expect(screen.queryByTestId("teacher-schedule")).toBeNull();
    expect(screen.getByRole("alert").textContent).toContain("Your account is not linked to a teacher record.");
  });

  it.each([["director"], ["student"]])("shows nothing to a %s", (role) => {
    useAuth.mockReturnValue({ status: "signed-in", role, me: { teacher_id: 45 } });

    render(<MySchedulePage />);

    expect(screen.queryByTestId("teacher-schedule")).toBeNull();
  });
});

describe("MySchedulePage access - KAN-58", () => {
  it.each([
    ["director", "/"],
    ["student", "/my-timetable"],
  ])("redirects a %s away from /my-schedule", (role, home) => {
    expect(redirectFor("/my-schedule", { status: "signed-in", role })).toBe(home);
  });

  it("lets a teacher stay and sends signed-out visitors to the login page", () => {
    expect(redirectFor("/my-schedule", { status: "signed-in", role: "teacher" })).toBeNull();
    expect(redirectFor("/my-schedule", { status: "signed-out" })).toBe("/login");
  });
});
