"""Clingo integration: strict solution first, whole-course partial fallback."""

from __future__ import annotations

from dataclasses import dataclass, field
from pathlib import Path
from time import monotonic
from importlib import import_module

from app.engine.facts import Problem

MODEL_PATH = Path(__file__).with_name("model.lp")
SOLVER_BUDGET_SECONDS = 7.0


@dataclass(frozen=True)
class Assignment:
    course_id: int
    meeting_index: int
    room_id: int
    day: int
    slot: int
    duration_blocks: int


@dataclass
class Solution:
    assignments: list[Assignment]
    scheduled_ids: set[int]
    timed_out: bool = False
    # KAN-41: quality metrics from the selected Clingo model.
    score: list[int] = field(default_factory=list)
    gaps: int = 0
    same_day_sessions: int = 0
    edge_slots: int = 0
    room_changes: int = 0
    optimality_proven: bool = False


def _measure_quality(problem: Problem, solution: Solution) -> None:
    """Count descriptive edge-slot and per-course weekly room-use patterns.

    Edge slots count occupied group blocks at daily grid boundaries.
    KAN-64 room_changes counts extra distinct rooms per course over the week,
    matching extra_rooms/2 in model.lp (not room transitions per day).
    """
    group_by_course = {c.id: c.semester_id for c in problem.courses}

    daily_slots: dict[int, list[int]] = {}
    for day, slot in problem.slots:
        daily_slots.setdefault(day, []).append(slot)

    edges = {
        (day, slot)
        for day, slots in daily_slots.items()
        for slot in (min(slots), max(slots))
    }

    occupied_edges: set[tuple[int, int, int]] = set()
    course_rooms: dict[int, set[int]] = {}

    for assignment in solution.assignments:
        group = group_by_course[assignment.course_id]
        course_rooms.setdefault(assignment.course_id, set()).add(assignment.room_id)

        for day, slot in problem.covered_slots(
            assignment.course_id,
            assignment.day,
            assignment.slot,
            assignment.blocks,
        ):
            if (day, slot) in edges:
                occupied_edges.add((group, day, slot))

    solution.edge_slots = len(occupied_edges)
    solution.room_changes = sum(len(rooms) - 1 for rooms in course_rooms.values())


def _run_model(problem: Problem, mode: str, remaining: float) -> Solution | None:
    clingo = import_module("clingo")
    ctl = clingo.Control(["--models=0", "--warn=none"])
    ctl.add(
        "base",
        [],
        problem.facts + f"\nmode({mode}).\n"
        + MODEL_PATH.read_text(encoding="utf-8"),
    )
    ctl.ground([("base", [])])

    current: Solution | None = None

    courses_by_id = {course.id: course for course in problem.courses}

    def remember(model) -> None:
        nonlocal current
        atoms = model.symbols(shown=True)

        assignments = []
        for atom in atoms:
            if atom.name != "assign" or len(atom.arguments) != 5:
                continue

            course_id, meeting_index, room_id, day, slot = (
                argument.number for argument in atom.arguments
            )

            course = courses_by_id[course_id]
            meeting = course.meetings[meeting_index - 1]
            duration_blocks = meeting.duration_minutes // 60

            assignments.append(
                Assignment(
                    course_id=course_id,
                    meeting_index=meeting_index,
                    room_id=room_id,
                    day=day,
                    slot=slot,
                    duration_blocks=duration_blocks,
                )
            )

        scheduled = {
            atom.arguments[0].number
            for atom in atoms
            if atom.name == "scheduled"
        }

        current = Solution(assignments, scheduled)

    with ctl.solve(on_model=remember, async_=True) as handle:
        finished = handle.wait(max(0.01, remaining))
        if not finished:
            handle.cancel()
        handle.get()

    if current is not None:
        current.timed_out = not finished

    return current


def solve(problem: Problem) -> Solution | None:
    if not problem.courses:
        return Solution([], set())

    deadline = monotonic() + SOLVER_BUDGET_SECONDS
    slots_per_group = len(problem.slots)

    group_hours: dict[int, int] = {}
    for course in problem.courses:
        group_hours[course.semester_id] = (
            group_hours.get(course.semester_id, 0)
            + course.weekly_hours
        )

    impossible_capacity = any(
        hours > slots_per_group
        for hours in group_hours.values()
    )

    if not impossible_capacity:
        strict = _run_model(
            problem, "strict", deadline - monotonic()
        )
        if strict is not None and len(strict.scheduled_ids) == len(problem.courses):
            return strict

    if monotonic() >= deadline:
        return None

    return _run_model(
        problem, "partial", deadline - monotonic()
    )
