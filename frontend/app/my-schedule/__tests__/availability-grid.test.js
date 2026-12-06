import { describe, expect, it } from "vitest";
import {
  cellKey, cellsFromEntries, daysFromGrid, entriesFromCells, gapBefore, keysBetween, nextState, sameCells, setCells,
} from "../availability-grid.mjs";

const slots = [
  { index: 0, start: "09:00", end: "09:30" },
  { index: 1, start: "09:30", end: "10:00" },
  { index: 2, start: "10:00", end: "10:30" },
  { index: 3, start: "10:30", end: "11:00" },
];
const gridResponse = { config: {}, grid: { Wednesday: slots, Monday: slots } };
const days = daysFromGrid(gridResponse);

describe("availability grid", () => {
  it("orders the working days from the slot grid", () => {
    expect(days.map((day) => [day.weekday, day.name])).toEqual([[0, "Monday"], [2, "Wednesday"]]);
  });

  it("cycles a cell through available, unavailable and preferred", () => {
    expect(nextState("available")).toBe("unavailable");
    expect(nextState("unavailable")).toBe("preferred");
    expect(nextState("preferred")).toBe("available");
  });

  it("sets and clears cells", () => {
    const cells = setCells({}, [cellKey(0, 0), cellKey(0, 1)], "unavailable");
    expect(cells).toEqual({ "0:0": "unavailable", "0:1": "unavailable" });
    expect(setCells(cells, [cellKey(0, 1)], "available")).toEqual({ "0:0": "unavailable" });
  });

  it("selects the rectangle between two dragged cells", () => {
    expect(keysBetween(days, { dayIndex: 1, slotIndex: 2 }, { dayIndex: 0, slotIndex: 1 }))
      .toEqual(["0:1", "0:2", "2:1", "2:2"]);
  });

  it("merges neighbouring cells of the same state into one time range", () => {
    const cells = { "0:0": "unavailable", "0:1": "unavailable", "0:3": "preferred", "2:2": "preferred" };

    expect(entriesFromCells(cells, days)).toEqual([
      { weekday: 0, start_time: "09:00:00", end_time: "10:00:00", availability_type: "unavailable" },
      { weekday: 0, start_time: "10:30:00", end_time: "11:00:00", availability_type: "preferred" },
      { weekday: 2, start_time: "10:00:00", end_time: "10:30:00", availability_type: "preferred" },
    ]);
  });

  it("splits a range when the state changes", () => {
    const cells = { "0:0": "unavailable", "0:1": "preferred", "0:2": "preferred" };

    expect(entriesFromCells(cells, days).map((e) => [e.start_time, e.end_time, e.availability_type])).toEqual([
      ["09:00:00", "09:30:00", "unavailable"],
      ["09:30:00", "10:30:00", "preferred"],
    ]);
  });

  it("reads saved ranges back into every block they overlap", () => {
    const entries = [
      { weekday: 0, start_time: "09:15:00", end_time: "10:00:00", availability_type: "unavailable" },
      { weekday: 2, start_time: "10:30:00", end_time: "11:00:00", availability_type: "preferred" },
      { weekday: 4, start_time: "09:00:00", end_time: "10:00:00", availability_type: "preferred" },
    ];

    expect(cellsFromEntries(entries, days)).toEqual({ "0:0": "unavailable", "0:1": "unavailable", "2:3": "preferred" });
  });

  it("round-trips cells through the API format", () => {
    const cells = { "0:1": "preferred", "0:2": "preferred", "2:0": "unavailable" };

    expect(cellsFromEntries(entriesFromCells(cells, days), days)).toEqual(cells);
  });

  it("compares two sets of cells", () => {
    expect(sameCells({ "0:0": "preferred" }, { "0:0": "preferred" })).toBe(true);
    expect(sameCells({ "0:0": "preferred" }, {})).toBe(false);
  });

  it("finds the lunch break where a block does not end when the next one starts", () => {
    const withLunch = [
      { index: 0, start: "12:00", end: "12:30" },
      { index: 1, start: "14:30", end: "15:00" },
      { index: 2, start: "15:00", end: "15:30" },
    ];

    expect(gapBefore(withLunch, 0)).toBeNull();
    expect(gapBefore(withLunch, 1)).toEqual({ start: "12:30", end: "14:30" });
    expect(gapBefore(withLunch, 2)).toBeNull();
  });

  it("never merges a range across the lunch break", () => {
    const lunchDays = daysFromGrid({ grid: { Monday: [
      { index: 0, start: "12:00", end: "12:30" },
      { index: 1, start: "14:30", end: "15:00" },
    ] } });

    expect(entriesFromCells({ "0:0": "unavailable", "0:1": "unavailable" }, lunchDays)
      .map((e) => [e.start_time, e.end_time])).toEqual([["12:00:00", "12:30:00"], ["14:30:00", "15:00:00"]]);
  });
});
