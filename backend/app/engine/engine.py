"""Clingo integration: strict solution first, whole-course partial fallback."""

from __future__ import annotations

from dataclasses import dataclass, field
from pathlib import Path
from time import monotonic

from importlib import import_module

from app.engine.facts import Problem

MODEL_PATH = Path(__file__).with_name("model.lp")
SOLVER_BUDGET_SECONDS = 7.0
# KAN-80: leave headroom for cancellation, statistics and
# solution finalization within the configured solver budget.
SOLVER_SAFETY_RESERVE_SECONDS = 0.25
SOLVER_OPTIONS = (
    "--models=0",
    "--warn=none",
    "--configuration=frumpy",
    "--parallel-mode=4",
)


@dataclass
class SolveMetrics:
    """Optional performance measurements for one Clingo attempt (KAN-80)."""

    mode: str
    budget_seconds: float
    ground_atoms: int = 0
    ground_rules: int = 0
    grounding_seconds: float = 0.0
    solving_seconds: float = 0.0
    first_model_seconds: float | None = None
    best_model_seconds: float | None = None
    total_seconds: float = 0.0
    models_found: int = 0
    timed_out: bool = False
    optimality_proven: bool = False
    cost: list[int] | None = None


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


def _run_model(
    problem: Problem,
    mode: str,
    remaining: float,
    *,
    metrics: list[SolveMetrics] | None = None,
) -> Solution | None:
    attempt = SolveMetrics(mode=mode, budget_seconds=remaining) if metrics is not None else None
    started = monotonic()
    clingo = import_module("clingo")
    # Use --models=0 for both modes so Clingo searches for the optimal solution
    # (i.e. the room-preference minimisation in model.lp is actually honoured).
    # The on_model callback keeps the last (best) model seen within the time budget.
    ctl = clingo.Control(list(SOLVER_OPTIONS))
    ctl.add(
        "base",
        [],
        problem.facts + f"\nmode({mode}).\n" + MODEL_PATH.read_text(encoding="utf-8"),
    )
    grounding_started = monotonic() if attempt is not None else 0.0
    ctl.ground([("base", [])])
    if attempt is not None:
        attempt.grounding_seconds = monotonic() - grounding_started

    current: Solution | None = None

    def remember(model) -> None:
        nonlocal current
        if attempt is not None:
            elapsed = monotonic() - started
            attempt.models_found += 1
            if attempt.first_model_seconds is None:
                attempt.first_model_seconds = elapsed
        atoms = model.symbols(shown=True)
        # placed(C,B,R,D,S): a B-block session of course C in room R at (D,S).
        assignments = [
            Assignment(c.number, r.number, d.number, s.number, b.number)
            for c, b, r, d, s in (
                a.arguments
                for a in atoms
                if a.name == "placed" and len(a.arguments) == 5
            )
        ]
        scheduled = {a.arguments[0].number for a in atoms if a.name == "scheduled"}
        candidate = Solution(
            assignments=assignments,
            scheduled_ids=scheduled,
            score=list(model.cost),
            gaps=sum(
                atom.name == "student_gap" and len(atom.arguments) == 3
                for atom in atoms
            ),
            same_day_sessions=sum(
                atom.name == "same_day" and len(atom.arguments) == 3 for atom in atoms
            ),
        )

        # Compare raw costs lexicographically, highest priority first.
        if current is None or candidate.score < current.score:
            current = candidate
            if attempt is not None:
                attempt.best_model_seconds = elapsed

    # wait/cancel is supported on the solve handle; never run unbounded.
    solving_started = monotonic() if attempt is not None else 0.0
    # Grounding and initialization consume the same attempt budget.
    # Grounding is synchronous, so cancellation applies to solving only.
    with ctl.solve(on_model=remember, async_=True) as handle:
        solve_remaining = max(0.0, remaining - (monotonic() - started))
        finished = handle.wait(solve_remaining)
        if not finished:
            handle.cancel()
        solve_result = handle.get()

    if attempt is not None:
        attempt.solving_seconds = monotonic() - solving_started
        attempt.timed_out = not finished
        attempt.optimality_proven = (
            current is not None
            and finished
            and solve_result.exhausted
            and not solve_result.interrupted
        )
        attempt.cost = list(current.score) if current is not None else None
        program = ctl.statistics["problem"]["lp"]
        attempt.ground_atoms = int(program["atoms"])
        attempt.ground_rules = int(program["rules"])

    if current is not None:
        current.timed_out = not finished
        current.optimality_proven = (
            finished
            and solve_result.exhausted
            and not solve_result.interrupted
        )
        _measure_quality(problem, current)

    if attempt is not None:
        attempt.total_seconds = monotonic() - started
        metrics.append(attempt)

    return current


def solve(
    problem: Problem,
    *,
    metrics: list[SolveMetrics] | None = None,
) -> Solution | None:
    if not problem.courses:
        return Solution([], set())
    deadline = (
        monotonic()
        + SOLVER_BUDGET_SECONDS
        - SOLVER_SAFETY_RESERVE_SECONDS
    )
    group_blocks: dict[int, int] = {}
    for c in problem.courses:
        group_blocks[c.semester_id] = group_blocks.get(
            c.semester_id, 0
        ) + problem.required_blocks(c)

    # Prove impossibility early when a group requires more than its available
    # slots (KAN-68: the grid minus the slots other sessions already use).
    impossible_capacity = any(
        blocks > problem.group_capacity.get(semester_id, len(problem.slots))
        for semester_id, blocks in group_blocks.items()
    )
    if not impossible_capacity:
        strict = _run_model(
            problem, "strict", deadline - monotonic(), metrics=metrics
        )
        if strict is not None and len(strict.scheduled_ids) == len(problem.courses):
            return strict
    # Partial model schedules whole courses only. It never drops isolated hours.
    if monotonic() >= deadline:
        return None
    return _run_model(
        problem, "partial", deadline - monotonic(), metrics=metrics
    )
