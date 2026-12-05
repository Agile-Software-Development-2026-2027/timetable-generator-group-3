"""Clingo integration: strict solution first, whole-course partial fallback."""
from __future__ import annotations

from dataclasses import dataclass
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
