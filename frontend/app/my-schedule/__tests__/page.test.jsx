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

vi.mock("../teacher-schedule.jsx", () => ({
  default: ({ teacherId }) => <div data-testid="teacher-schedule">{teacherId}</div>,
}));

vi.mock("../availability-grid.jsx", () => ({
  default: ({ teacherId }) => <div data-testid="availability-grid">{teacherId}</div>,
  useLeaveWarning: () => {},
}));

vi.mock("../../components/workload-preferences-form.jsx", () => ({
  default: ({ teacherId }) => (
    <div data-testid="workload-form">{teacherId}</div>
  ),
}));

describe("MySchedulePage - KAN-72", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    useAuth.mockReturnValue({
      status: "signed-in",
      role: "teacher",
      me: { teacher_id: 45 },
    });
  });

  afterEach(cleanup);

  it("shows the schedule, then the availability grid, then the workload form", () => {
    render(<MySchedulePage />);

    expect(screen.getByRole("heading", { name: "My schedule" })).toBeTruthy();
    expect(screen.queryByText("Coming soon")).toBeNull();
    expect(screen.getByTestId("navigation").textContent).toBe("/my-schedule");
    const order = ["teacher-schedule", "availability-grid", "workload-form"]
      .map((id) => screen.getByTestId(id));
    expect(order.map((element) => element.textContent)).toEqual(["45", "45", "45"]);
    expect(order[0].compareDocumentPosition(order[1]) & window.Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(order[1].compareDocumentPosition(order[2]) & window.Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });

  it("passes the authenticated teacher ID to the workload form", () => {
    render(<MySchedulePage />);

    expect(screen.getByTestId("workload-form").textContent).toBe("45");
  });

  it("uses the current teacher ID when the account changes", () => {
    const { rerender } = render(<MySchedulePage />);

    useAuth.mockReturnValue({
      status: "signed-in",
      role: "teacher",
      me: { teacher_id: 87 },
    });

    rerender(<MySchedulePage />);

    expect(screen.getByTestId("workload-form").textContent).toBe("87");
  });

  it.each([null, undefined, 0, -1, 2.5, "45"])(
    "does not render the form for invalid teacher ID %s",
    (teacherId) => {
      useAuth.mockReturnValue({
        status: "signed-in",
        role: "teacher",
        me: { teacher_id: teacherId },
      });

      render(<MySchedulePage />);

      expect(screen.queryByTestId("workload-form")).toBeNull();
      expect(screen.getByRole("alert").textContent).toContain(
        "Your account is not linked to a teacher record."
      );
    }
  );

  it.each(["director", "student"])(
    "does not render the workload form for role %s",
    (role) => {
      useAuth.mockReturnValue({
        status: "signed-in",
        role,
        me: { teacher_id: 45 },
      });

      render(<MySchedulePage />);

      expect(screen.queryByTestId("workload-form")).toBeNull();
    }
  );

  it.each(["loading", "signed-out"])(
    "does not render the form when authentication is %s",
    (status) => {
      useAuth.mockReturnValue({ status });

      render(<MySchedulePage />);

      expect(screen.queryByTestId("workload-form")).toBeNull();
    }
  );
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
