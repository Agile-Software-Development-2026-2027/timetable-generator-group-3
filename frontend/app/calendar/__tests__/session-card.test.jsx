import { afterEach, describe, expect, it } from "vitest";
import { cleanup, render, screen } from "@testing-library/react";
import SessionCard, { detailLines } from "../session-card.jsx";

afterEach(cleanup);

describe("SessionCard", () => {
  it("shows fewer detail lines for shorter classes", () => {
    expect(detailLines("09:00–09:30")).toBe(0);
    expect(detailLines("09:00–10:00")).toBe(1);
    expect(detailLines("09:00–10:15")).toBe(2);
    expect(detailLines("09:00–10:30")).toBe(3);
  });

  it("renders the course, time, room and teachers, leaving out empty lines", () => {
    const { container } = render(<SessionCard courseName="Databases" timeRange="09:00–10:30"
      roomCode="MT1" teacherNames="" background="#fff" color="#000" />);

    expect(screen.getByText("Databases")).toBeInTheDocument();
    expect(screen.getByText("09:00–10:30")).toBeInTheDocument();
    expect(screen.getByText("MT1")).toBeInTheDocument();
    expect(container.querySelector(".calendar-event-teachers")).toBeNull();
    expect(container.firstChild).toHaveClass("session-card-lines-3");
  });

  it("always shows every line in a list", () => {
    const { container } = render(<SessionCard courseName="Databases" timeRange="09:00–09:30" fullDetails />);
    expect(container.firstChild).toHaveClass("session-card-lines-3");
  });
});
