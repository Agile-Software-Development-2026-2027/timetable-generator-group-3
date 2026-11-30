import { describe, expect, it, vi } from "vitest";
import {
  saveSessionChange,
  calendarEventChanges,
} from "../sessions.mjs";

const original = Object.freeze({
  id: 12,
  course_id: 4,
  room_id: 2,
  weekday: 0,
  start_time: "09:00:00",
  end_time: "10:00:00",
  course_name: "Databases",
  room_code: "MT1",
});

describe("KAN-61 manual session editing", () => {
  it("saves a valid session move using the existing PUT endpoint", async () => {
    const updated = {
      ...original,
      weekday: 2,
      start_time: "11:00:00",
      end_time: "12:00:00",
    };

    const request = vi.fn().mockResolvedValue(updated);
    const revert = vi.fn();

    const result = await saveSessionChange(
      request,
      original,
      {
        weekday: 2,
        start_time: "11:00:00",
        end_time: "12:00:00",
      },
      { revert }
    );

    expect(request).toHaveBeenCalledWith(
      "/timetable/sessions/12",
      {
        method: "PUT",
        body: JSON.stringify({
          course_id: 4,
          room_id: 2,
          weekday: 2,
          start_time: "11:00:00",
          end_time: "12:00:00",
        }),
      }
    );

    expect(result).toEqual({
      ok: true,
      session: updated,
      conflicts: [],
    });

    expect(revert).not.toHaveBeenCalled();
  });

  it("reverts a rejected move and returns every 409 conflict", async () => {
    const conflicts = [
      "Room MT1 is already used by another course.",
      "Teacher Rossi is unavailable.",
    ];

    const error = Object.assign(
      new Error("Scheduling conflict"),
      {
        status: 409,
        body: { detail: conflicts },
      }
    );

    const request = vi.fn().mockRejectedValue(error);
    const revert = vi.fn();

    const result = await saveSessionChange(
      request,
      original,
      { weekday: 1 },
      { revert }
    );

    expect(revert).toHaveBeenCalledTimes(1);

    expect(result).toEqual({
      ok: false,
      status: 409,
      session: original,
      conflicts,
    });

    expect(original.weekday).toBe(0);
  });

  it("reverts a rejected session resize", async () => {
    const error = Object.assign(
      new Error("Teacher clash"),
      {
        status: 409,
        body: { detail: ["Teacher has another session."] },
      }
    );

    const request = vi.fn().mockRejectedValue(error);
    const revert = vi.fn();

    const result = await saveSessionChange(
      request,
      original,
      { end_time: "12:00:00" },
      { revert }
    );

    expect(result.ok).toBe(false);
    expect(result.session.end_time).toBe("10:00:00");
    expect(revert).toHaveBeenCalledTimes(1);
  });

  it("supports changing a room without moving the session", async () => {
    const updated = {
      ...original,
      room_id: 7,
      room_code: "MT7",
    };

    const request = vi.fn().mockResolvedValue(updated);

    const result = await saveSessionChange(
      request,
      original,
      { room_id: 7 }
    );

    const payload = JSON.parse(
      request.mock.calls[0][1].body
    );

    expect(payload.room_id).toBe(7);
    expect(payload.weekday).toBe(original.weekday);
    expect(payload.start_time).toBe(original.start_time);
    expect(result.session).toEqual(updated);
  });

  it("reverts a failed network request", async () => {
    const request = vi.fn().mockRejectedValue(
      new Error("Network unavailable")
    );

    const revert = vi.fn();

    const result = await saveSessionChange(
      request,
      original,
      { weekday: 3 },
      { revert }
    );

    expect(result.ok).toBe(false);
    expect(result.conflicts).toEqual(["Network unavailable"]);
    expect(result.session).toBe(original);
    expect(revert).toHaveBeenCalledTimes(1);
  });

  it("handles authorization failures without saving the move", async () => {
    const error = Object.assign(
      new Error("Only directors can modify sessions."),
      { status: 403 }
    );

    const request = vi.fn().mockRejectedValue(error);
    const revert = vi.fn();

    const result = await saveSessionChange(
      request,
      original,
      { weekday: 4 },
      { revert }
    );

    expect(result.ok).toBe(false);
    expect(result.status).toBe(403);
    expect(result.session).toBe(original);
    expect(revert).toHaveBeenCalledTimes(1);
  });

  it("handles empty conflict responses", async () => {
    const error = Object.assign(
      new Error("Request failed (409)."),
      {
        status: 409,
        body: { detail: [] },
      }
    );

    const request = vi.fn().mockRejectedValue(error);

    const result = await saveSessionChange(
      request,
      original,
      { room_id: 7 }
    );

    expect(result.ok).toBe(false);
    expect(result.conflicts).toEqual(["Request failed (409)."]);
  });
});



describe("KAN-61 calendar event conversion", () => {
  it("converts Monday into backend weekday zero", () => {
    expect(calendarEventChanges({
      start: new Date(2026, 10, 30, 9, 0),
      end: new Date(2026, 10, 30, 10, 0),
      allDay: false,
    })).toEqual({
      weekday: 0,
      start_time: "09:00:00",
      end_time: "10:00:00",
    });
  });

  it("converts Sunday into backend weekday six", () => {
    expect(calendarEventChanges({
      start: new Date(2026, 11, 6, 14, 30),
      end: new Date(2026, 11, 6, 16, 0),
      allDay: false,
    })).toEqual({
      weekday: 6,
      start_time: "14:30:00",
      end_time: "16:00:00",
    });
  });

  it("rejects sessions crossing midnight", () => {
    expect(() => calendarEventChanges({
      start: new Date(2026, 10, 30, 23, 30),
      end: new Date(2026, 11, 1, 0, 30),
    })).toThrow("same calendar day");
  });

  it("rejects an event without an end time", () => {
    expect(() => calendarEventChanges({
      start: new Date(2026, 10, 30, 9, 0),
      end: null,
    })).toThrow("same calendar day");
  });

  it("rejects all-day events", () => {
    expect(() => calendarEventChanges({
      start: new Date(2026, 10, 30, 9, 0),
      end: new Date(2026, 10, 30, 10, 0),
      allDay: true,
    })).toThrow("same calendar day");
  });
});



describe("KAN-61 session resizing", () => {
  it("persists an extended session without changing its room or course", async () => {
    const changes = calendarEventChanges({
      start: new Date(2026, 10, 30, 9, 0),
      end: new Date(2026, 10, 30, 10, 30),
      allDay: false,
    });

    const updated = { ...original, ...changes };
    const request = vi.fn().mockResolvedValue(updated);
    const revert = vi.fn();

    const result = await saveSessionChange(
      request,
      original,
      changes,
      { revert }
    );

    expect(result.ok).toBe(true);
    expect(result.session.end_time).toBe("10:30:00");

    expect(JSON.parse(request.mock.calls[0][1].body))
      .toEqual({
        course_id: original.course_id,
        room_id: original.room_id,
        weekday: 0,
        start_time: "09:00:00",
        end_time: "10:30:00",
      });

    expect(revert).not.toHaveBeenCalled();
  });

  it("supports shortening a session", async () => {
    const changes = calendarEventChanges({
      start: new Date(2026, 10, 30, 9, 0),
      end: new Date(2026, 10, 30, 9, 30),
      allDay: false,
    });

    const updated = { ...original, ...changes };
    const request = vi.fn().mockResolvedValue(updated);

    const result = await saveSessionChange(
      request,
      original,
      changes
    );

    expect(result.ok).toBe(true);
    expect(result.session.end_time).toBe("09:30:00");
    expect(original.end_time).toBe("10:00:00");
  });

  it("rejects a zero-duration session", () => {
    expect(() => calendarEventChanges({
      start: new Date(2026, 10, 30, 9, 0),
      end: new Date(2026, 10, 30, 9, 0),
      allDay: false,
    })).toThrow("same calendar day");
  });

  it("restores the original duration when a resize breaks a constraint", async () => {
    const conflicts = [
      "Room MT1 is already used by another course.",
    ];

    const request = vi.fn().mockRejectedValue(
      Object.assign(new Error("Scheduling conflict"), {
        status: 409,
        body: { detail: conflicts },
      })
    );

    const revert = vi.fn();

    const result = await saveSessionChange(
      request,
      original,
      { end_time: "11:00:00" },
      { revert }
    );

    expect(result.ok).toBe(false);
    expect(result.status).toBe(409);
    expect(result.conflicts).toEqual(conflicts);
    expect(result.session).toBe(original);
    expect(result.session.end_time).toBe("10:00:00");
    expect(revert).toHaveBeenCalledTimes(1);
  });
});
