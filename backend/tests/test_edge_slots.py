"""KAN-56: avoid the first and last teaching blocks of each day."""

from importlib import import_module

from app.engine.engine import MODEL_PATH, solve
from tests.test_engine import make_block_problem

BASE_FACTS = "room(1,40). students(1,40). group(1,1)."


def occupied_slots(solution):
    return {
        (a.day, a.slot + offset)
        for a in solution.assignments
        for offset in range(a.duration_blocks or 1)
    }


def optimal_cost(facts):
    """Inspect the actual Clingo objective for a small strict problem."""
    clingo = import_module("clingo")
    ctl = clingo.Control(["--models=0", "--warn=none"])
    ctl.add(
        "base",
        [],
        facts + "\nmode(strict).\n" + MODEL_PATH.read_text(encoding="utf-8"),
    )
    ctl.ground([("base", [])])
    costs = []
    result = ctl.solve(on_model=lambda model: costs.append(list(model.cost)))
    assert result.satisfiable
    assert costs
    return costs[-1]


def test_sessions_avoid_edges_when_interior_slots_are_available():
    problem = make_block_problem(
        BASE_FACTS, [(1, 2, 1)], slots_per_day=4,
    )

    solution = solve(problem)

    assert solution is not None
    assert solution.scheduled_ids == {1}
    assert occupied_slots(solution) == {(0, 1), (0, 2)}


def test_full_grid_still_schedules_all_sessions():
    problem = make_block_problem(
        BASE_FACTS, [(1, 4, 1)], slots_per_day=4,
    )

    solution = solve(problem)

    assert solution is not None
    assert solution.scheduled_ids == {1}
    assert len(solution.assignments) == 4
    assert occupied_slots(solution) == {(0, s) for s in range(4)}


def test_multiblock_session_avoids_both_edges():
    problem = make_block_problem(
        BASE_FACTS, [(1, 1, 2)], slots_per_day=4,
    )

    solution = solve(problem)

    assert solution is not None
    assert solution.scheduled_ids == {1}
    assert len(solution.assignments) == 1
    assert occupied_slots(solution) == {(0, 1), (0, 2)}


def test_multiblock_session_counts_both_occupied_edges():
    problem = make_block_problem(
        BASE_FACTS, [(1, 1, 3)], slots_per_day=3,
    )

    assert optimal_cost(problem.facts)[-1] == 2


def test_lunch_break_does_not_create_additional_edges():
    facts = BASE_FACTS + """
        course(1,2). part(1,1,2).
        slot(0,0). slot(0,1).
        slot(0,3). slot(0,4).
        fits(1,0,0). fits(1,0,1).
        fits(1,0,3). fits(1,0,4).
    """

    assert optimal_cost(facts)[-1] == 0


def test_single_slot_day_counts_edge_only_once():
    problem = make_block_problem(
        BASE_FACTS, [(1, 1, 1)], slots_per_day=1,
    )

    solution = solve(problem)

    assert solution is not None
    assert solution.scheduled_ids == {1}
    assert occupied_slots(solution) == {(0, 0)}
    assert optimal_cost(problem.facts)[-1] == 1


def test_teacher_preference_has_priority_over_edge_avoidance():
    facts = BASE_FACTS + " teaches(7,1). prefers_slot(7,0,0)."
    problem = make_block_problem(
        facts, [(1, 1, 1)], slots_per_day=3,
    )

    solution = solve(problem)

    assert solution is not None
    assert solution.scheduled_ids == {1}
    assert occupied_slots(solution) == {(0, 0)}


def test_edges_are_avoided_independently_on_each_day():
    problem = make_block_problem(
        BASE_FACTS, [(1, 2, 1)], slots_per_day=3, days=2,
    )

    solution = solve(problem)

    assert solution is not None
    assert solution.scheduled_ids == {1}
    assert occupied_slots(solution) == {(0, 1), (1, 1)}


def test_edge_penalty_does_not_reduce_partial_scheduling():
    facts = BASE_FACTS + " students(2,40). group(2,1)."
    problem = make_block_problem(
        facts, [(1, 1, 3), (2, 1, 1)], slots_per_day=3,
    )

    solution = solve(problem)

    assert solution is not None
    assert solution.scheduled_ids == {1}
    assert occupied_slots(solution) == {(0, 0), (0, 1), (0, 2)}
