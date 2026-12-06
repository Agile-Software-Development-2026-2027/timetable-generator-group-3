import { afterEach, describe, expect, it } from "vitest";
import { cleanup, render, screen, within } from "@testing-library/react";
import SessionDetailsDialog from "../session-details-dialog.jsx";

afterEach(cleanup);

const session = (id, roomId, roomCode, courseId = 1) => ({
  id,
  course_id: courseId,
  course_name: "Algorithms",
  room_id: roomId,
  room_code: roomCode,
  weekday: id - 1,
  start_time: "09:00:00",
  end_time: "11:00:00",
  teacher_names: [],
});

describe("KAN-64 weekly room consistency in session details", () => {
  it("shows Same room all week for two sessions in the same room", () => {
    const sessions = [session(1, 10, "A101"), session(2, 10, "A101")];
    render(
      <SessionDetailsDialog session={sessions[0]} courseSessions={sessions}
        onClose={() => {}} />
    );
    expect(screen.getByText("Same room all week")).toBeInTheDocument();
  });

  it("lists all distinct rooms for the course, not other courses", () => {
    const sessions = [
      session(1, 10, "A101"), session(2, 20, "B201"),
      session(3, 30, "C301", 2),
    ];
    render(
      <SessionDetailsDialog session={sessions[0]} courseSessions={sessions}
        onClose={() => {}} />
    );
    const dialog = screen.getByRole("dialog");
    expect(within(dialog).getByText("Rooms used this week: A101, B201")).toBeInTheDocument();
    expect(within(dialog).queryByText(/C301/)).not.toBeInTheDocument();
  });

  it("does not claim same room when another session is unassigned", () => {
    const sessions = [session(1, 10, "A101"), session(2, null, null)];
    render(
      <SessionDetailsDialog session={sessions[0]} courseSessions={sessions}
        onClose={() => {}} />
    );
    expect(screen.getByText(/Room assignments incomplete/)).toBeInTheDocument();
    expect(screen.queryByText("Same room all week")).not.toBeInTheDocument();
  });
});
