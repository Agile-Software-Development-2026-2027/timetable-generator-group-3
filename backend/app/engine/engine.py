"""Clingo integration: strict solution first, whole-course partial fallback."""
from __future__ import annotations

from dataclasses import dataclass, field
from itertools import pairwise
from pathlib import Path
from time import monotonic

from importlib import import_module

from app.engine.facts import Problem

MODEL_PATH = Path(__file__).with_name("model.lp")
SOLVER_BUDGET_SECONDS = 7.0


@dataclass(frozen=True)
class Assignment:
    course_id: int
    room_id: int
    day: int
    slot: int
    # KAN-78: blocks of this session; None means the course's longest session.
    blocks: int | None = None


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
    """Count descriptive edge-slot and room-change patterns.

    Edge slots count occupied group blocks at daily grid boundaries.
    Room changes count consecutive sessions in different rooms,
    within the same semester group and day.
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
    grouped: dict[tuple[int, int], list[Assignment]] = {}

    for assignment in solution.assignments:
        group = group_by_course[assignment.course_id]
        grouped.setdefault((group, assignment.day), []).append(assignment)

        for day, slot in problem.covered_slots(
            assignment.course_id,
            assignment.day,
            assignment.slot,
            assignment.blocks,
        ):
            if (day, slot) in edges:
                occupied_edges.add((group, day, slot))

    solution.edge_slots = len(occupied_edges)

    solution.room_changes = 0
    for assignments in grouped.values():
        ordered = sorted(assignments, key=lambda a: a.slot)
        solution.room_changes += sum(
            first.room_id != second.room_id
            for first, second in pairwise(ordered)
        )


def _run_model(problem: Problem, mode: str, remaining: float) -> Solution | None:
    clingo = import_module("clingo")
    # Use --models=0 for both modes so Clingo searches for the optimal solution
    # (i.e. the room-preference minimisation in model.lp is actually honoured).
    # The on_model callback keeps the last (best) model seen within the time budget.
    ctl = clingo.Control(["--models=0", "--warn=none"])
    ctl.add("base", [], problem.facts + f"\nmode({mode}).\n" + MODEL_PATH.read_text(encoding="utf-8"))
    ctl.ground([("base", [])])

    current: Solution | None = None

    def remember(model) -> None:
        nonlocal current
        atoms = model.symbols(shown=True)
        # placed(C,B,R,D,S): a B-block session of course C in room R at (D,S).
        assignments = [
            Assignment(c.number, r.number, d.number, s.number, b.number)
            for c, b, r, d, s in (a.arguments for a in atoms
                                  if a.name == "placed" and len(a.arguments) == 5)
        ]
        scheduled = {a.arguments[0].number for a in atoms if a.name == "scheduled"}
        candidate = Solution(
            assignments=assignments,
            scheduled_ids=scheduled,
            score=list(model.cost),
            gaps=sum(
                atom.name == "student_gap"
                and len(atom.arguments) == 3
                for atom in atoms
            ),
            same_day_sessions=sum(
                atom.name == "same_day"
                and len(atom.arguments) == 3
                for atom in atoms
            ),
        )

        # Compare raw costs lexicographically, highest priority first.
        if current is None or candidate.score < current.score:
            current = candidate

    # wait/cancel is supported on the solve handle; never run unbounded.
    with ctl.solve(on_model=remember, async_=True) as handle:
        finished = handle.wait(max(0.01, remaining))
        if not finished:
            handle.cancel()
        solve_result = handle.get()
    if current is not None:
        current.timed_out = not finished
        current.optimality_proven = (
            finished
            and solve_result.exhausted
            and not solve_result.interrupted
        )
        _measure_quality(problem, current)
    return current


def solve(problem: Problem) -> Solution | None:
    if not problem.courses:
        return Solution([], set())
    deadline = monotonic() + SOLVER_BUDGET_SECONDS
    slots_per_group = len(problem.slots)
    group_blocks: dict[int, int] = {}
    for c in problem.courses:
        group_blocks[c.semester_id] = (
            group_blocks.get(c.semester_id, 0) + problem.required_blocks(c)
        )

    # Prove impossibility early when a group requires more than its available slots.
    impossible_capacity = any(blocks > slots_per_group for blocks in group_blocks.values())
    if not impossible_capacity:
        strict = _run_model(problem, "strict", deadline - monotonic())
        if strict is not None and len(strict.scheduled_ids) == len(problem.courses):
            return strict
    # Partial model schedules whole courses only. It never drops isolated hours.
    if monotonic() >= deadline:
        return None
    return _run_model(problem, "partial", deadline - monotonic())
