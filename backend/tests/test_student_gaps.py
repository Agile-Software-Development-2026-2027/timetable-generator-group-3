"""KAN-41 student timetable gap minimisation tests."""

from app.engine.engine import solve
from tests.test_engine import make_block_problem


BASE_FACTS = (
    "room(1,100). "
    "students(1,10). students(2,10). "
    "group(1,1). group(2,1). "
    "buffer_slots(0)."
)


def test_same_group_sessions_are_back_to_back():
    problem = make_block_problem(
        BASE_FACTS,
        [(1, 1, 1), (2, 1, 1)],
        slots_per_day=5,
    )

    result = solve(problem)

    assert result is not None
    assert result.scheduled_ids == {1, 2}
    slots = sorted(a.slot for a in result.assignments)
    assert slots[1] - slots[0] == 1
    assert result.gaps == 0


def test_multi_block_sessions_are_not_false_gaps():
    problem = make_block_problem(
        BASE_FACTS,
        [(1, 1, 2), (2, 1, 2)],
        slots_per_day=6,
    )

    result = solve(problem)

    assert result is not None
    assert result.scheduled_ids == {1, 2}
    slots = sorted(a.slot for a in result.assignments)
    assert slots[1] - slots[0] == 2
    assert result.gaps == 0


def test_unavoidable_gap_does_not_prevent_generation():
    problem = make_block_problem(
        BASE_FACTS + " busy_room(1,0,1).",
        [(1, 1, 1), (2, 1, 1)],
        slots_per_day=3,
    )

    result = solve(problem)

    assert result is not None
    assert result.scheduled_ids == {1, 2}
    assert len(result.assignments) == 2
    assert result.gaps == 1


def test_multiple_idle_slots_are_counted_individually():
    problem = make_block_problem(
        BASE_FACTS + " busy_room(1,0,1). busy_room(1,0,2).",
        [(1, 1, 1), (2, 1, 1)],
        slots_per_day=4,
    )

    result = solve(problem)

    assert result is not None
    assert result.scheduled_ids == {1, 2}
    assert result.gaps == 2


def test_free_slots_outside_sessions_are_not_gaps():
    problem = make_block_problem(
        BASE_FACTS,
        [(1, 1, 2)],
        slots_per_day=6,
    )

    result = solve(problem)

    assert result is not None
    assert result.gaps == 0


def test_optimisation_score_is_returned():
    problem = make_block_problem(
        BASE_FACTS,
        [(1, 1, 1), (2, 1, 1)],
        slots_per_day=5,
    )

    result = solve(problem)

    assert result is not None
    assert isinstance(result.score, list)
    assert result.score
    assert all(isinstance(cost, int) for cost in result.score)


def test_better_timetable_has_lower_score():
    courses = [(1, 1, 1), (2, 1, 1)]

    free_problem = make_block_problem(
        BASE_FACTS,
        courses,
        slots_per_day=4,
    )

    forced_problem = make_block_problem(
        BASE_FACTS
        + " :- not placed(1,1,1,0,0)."
        + " :- not placed(2,1,1,0,3).",
        courses,
        slots_per_day=4,
    )

    better = solve(free_problem)
    worse = solve(forced_problem)

    assert better is not None
    assert worse is not None
    assert better.scheduled_ids == worse.scheduled_ids == {1, 2}
    assert better.gaps == 0
    assert worse.gaps == 2
    assert better.score < worse.score


def test_session_spreading_retains_higher_priority():
    problem = make_block_problem(
        BASE_FACTS,
        [(1, 2, 1)],
        slots_per_day=4,
        days=2,
    )

    result = solve(problem)

    assert result is not None
    assert len({a.day for a in result.assignments}) == 2
    assert result.same_day_sessions == 0
    assert result.gaps == 0



def test_edge_slots_count_multiblock_occupancy():
    problem = make_block_problem(
        BASE_FACTS + " :- not placed(1,2,1,0,0).",
        [(1, 1, 2)],
        slots_per_day=2,
    )

    result = solve(problem)

    assert result is not None
    assert result.edge_slots == 2
    assert result.room_changes == 0


def test_room_changes_count_consecutive_group_sessions():
    problem = make_block_problem(
        BASE_FACTS
        + " room(2,100)."
        + " :- not placed(1,1,1,0,0)."
        + " :- not placed(2,1,2,0,2).",
        [(1, 1, 1), (2, 1, 1)],
        slots_per_day=3,
        rooms=(1, 2),
    )

    result = solve(problem)

    assert result is not None
    assert result.gaps == 1
    assert result.edge_slots == 2
    assert result.room_changes == 1


def test_single_slot_is_not_counted_twice_as_edge():
    problem = make_block_problem(
        BASE_FACTS,
        [(1, 1, 1)],
        slots_per_day=1,
    )

    result = solve(problem)

    assert result is not None
    assert result.edge_slots == 1
