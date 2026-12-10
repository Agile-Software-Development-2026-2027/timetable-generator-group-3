import { useEffect } from "react";
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import MyAvailabilityPage from "../page.jsx";
import { useAuth } from "../../components/auth-provider.jsx";
import { redirectFor } from "../../../lib/auth-rules.js";

vi.mock("../../components/auth-provider.jsx", () => ({
  useAuth: vi.fn(),
}));

vi.mock("../../components/app-shell.jsx", () => ({
  AppNav: ({ current }) => <nav data-testid="navigation">{current}</nav>,
}));

vi.mock("../../my-schedule/availability-grid.jsx", () => ({
  default: ({ teacherId, readOnly }) => <div data-testid="availability-grid" data-read-only={String(Boolean(readOnly))}>{teacherId}</div>,
  useLeaveWarning: () => {},
}));

// KAN-73: the banner reports the teacher's window to the page.
const banner = vi.hoisted(() => ({ view: null }));
vi.mock("../../my-schedule/availability-banner.jsx", () => ({
  default: ({ onChange }) => {
    useEffect(() => { onChange?.(banner.view); }, [onChange]);
    return <div data-testid="availability-banner" />;
  },
}));

vi.mock("../../components/workload-preferences-form.jsx", () => ({
  default: ({ teacherId }) => <div data-testid="workload-form">{teacherId}</div>,
}));

describe("MyAvailabilityPage - KAN-58 + KAN-72", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    useAuth.mockReturnValue({ status: "signed-in", role: "teacher", me: { teacher_id: 45 } });
  });

  afterEach(cleanup);

  it("shows the availability grid, then the workload form", () => {
    render(<MyAvailabilityPage />);

    expect(screen.getByRole("heading", { name: "My availability" })).toBeTruthy();
    expect(screen.getByTestId("navigation").textContent).toBe("/my-availability");
    const [grid, form] = ["availability-grid", "workload-form"].map((id) => screen.getByTestId(id));
    expect([grid.textContent, form.textContent]).toEqual(["45", "45"]);
    expect(grid.compareDocumentPosition(form) & window.Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });

  it("uses the current teacher ID when the account changes", () => {
    const { rerender } = render(<MyAvailabilityPage />);
    useAuth.mockReturnValue({ status: "signed-in", role: "teacher", me: { teacher_id: 87 } });

    rerender(<MyAvailabilityPage />);

    expect(screen.getByTestId("workload-form").textContent).toBe("87");
  });

  it.each([null, undefined, 0, -1, 2.5, "45"])("does not render the forms for invalid teacher ID %s", (teacherId) => {
    useAuth.mockReturnValue({ status: "signed-in", role: "teacher", me: { teacher_id: teacherId } });

    render(<MyAvailabilityPage />);

    expect(screen.queryByTestId("workload-form")).toBeNull();
    expect(screen.getByRole("alert").textContent).toContain("Your account is not linked to a teacher record.");
  });

  it.each(["director", "student"])("does not render the forms for role %s", (role) => {
    useAuth.mockReturnValue({ status: "signed-in", role, me: { teacher_id: 45 } });

    render(<MyAvailabilityPage />);

    expect(screen.queryByTestId("workload-form")).toBeNull();
  });

  it.each(["loading", "signed-out"])("does not render the forms when authentication is %s", (status) => {
    useAuth.mockReturnValue({ status });

    render(<MyAvailabilityPage />);

    expect(screen.queryByTestId("workload-form")).toBeNull();
  });
});

describe("MyAvailabilityPage access", () => {
  it.each([["director", "/"], ["student", "/my-timetable"]])("redirects a %s away from /my-availability", (role, home) => {
    expect(redirectFor("/my-availability", { status: "signed-in", role })).toBe(home);
  });

  it("lets a teacher stay", () => {
    expect(redirectFor("/my-availability", { status: "signed-in", role: "teacher" })).toBeNull();
  });
});

describe("MyAvailabilityPage - KAN-73", () => {
  beforeEach(() => {
    useAuth.mockReturnValue({ status: "signed-in", role: "teacher", me: { teacher_id: 45 } });
  });

  afterEach(() => {
    cleanup();
    banner.view = null;
  });

  it("shows the deadline banner above an editable grid while the window is open", () => {
    banner.view = { is_open: true, opens_at: "2026-12-01T08:00:00Z", closes_at: "2026-12-18T17:00:00Z", submitted_at: null };
    render(<MyAvailabilityPage />);

    expect(screen.getByTestId("availability-banner")).toBeTruthy();
    expect(screen.getByTestId("availability-grid").dataset.readOnly).toBe("false");
    expect(screen.getByTestId("workload-form").closest("fieldset").disabled).toBe(false);
  });

  it("makes the grid and the workload form read-only once the window is closed", () => {
    banner.view = { is_open: false, opens_at: "2026-11-01T08:00:00Z", closes_at: "2026-11-15T17:00:00Z", submitted_at: null };
    render(<MyAvailabilityPage />);

    expect(screen.getByTestId("availability-grid").dataset.readOnly).toBe("true");
    expect(screen.getByTestId("workload-form").closest("fieldset").disabled).toBe(true);
  });
});
