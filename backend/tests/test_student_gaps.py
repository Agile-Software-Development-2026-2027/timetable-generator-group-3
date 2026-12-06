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
        BASE_FACTS + " :- not placed(1,1,1,0,0)." + " :- not placed(2,1,1,0,3).",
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


def test_room_changes_count_extra_rooms_per_course_not_group_transitions():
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
    # Two DIFFERENT courses in different rooms are not KAN-64 room changes.
    assert result.room_changes == 0


def test_single_slot_is_not_counted_twice_as_edge():
    problem = make_block_problem(
        BASE_FACTS,
        [(1, 1, 1)],
        slots_per_day=1,
    )

    result = solve(problem)

    assert result is not None
    assert result.edge_slots == 1


def test_spreading_wins_when_it_creates_student_gap():
    """KAN-55 @3 must dominate KAN-41 @2."""
    facts = (
        BASE_FACTS
        + " :- not placed(1,1,1,0,0)."
        + " :- not placed(2,1,1,1,0)."
        + " allowed_a(0,0)."
        + " allowed_a(0,1)."
        + " allowed_a(1,2)."
        + " :- placed(1,1,1,D,S), not allowed_a(D,S)."
    )

    courses = [(1, 2, 1), (2, 1, 1)]

    free_problem = make_block_problem(
        facts,
        courses,
        slots_per_day=4,
        days=2,
    )

    compact_problem = make_block_problem(
        facts + " :- not placed(1,1,1,0,1).",
        courses,
        slots_per_day=4,
        days=2,
    )

    spread = solve(free_problem)
    compact = solve(compact_problem)

    assert spread is not None
    assert compact is not None

    assert spread.scheduled_ids == {1, 2}
    assert compact.scheduled_ids == {1, 2}

    assert len(spread.assignments) == 3
    assert len(compact.assignments) == 3

    assert spread.same_day_sessions == 0
    assert spread.gaps == 1

    assert compact.same_day_sessions == 1
    assert compact.gaps == 0

    assert spread.score < compact.score

    assert {
        (a.day, a.slot)
        for a in spread.assignments
        if a.course_id == 1
    } == {(0, 0), (1, 2)}


def test_fixed_session_creates_internal_gap():
    """An existing group reservation is an occupied block."""
    problem = make_block_problem(
        BASE_FACTS
        + " busy_group(1,0,0)."
        + " :- not placed(1,1,1,0,2).",
        [(1, 1, 1)],
        slots_per_day=4,
    )

    result = solve(problem)

    assert result is not None
    assert result.scheduled_ids == {1}
    assert len(result.assignments) == 1
    assert result.assignments[0].slot == 2
    assert result.gaps == 1


def test_fixed_session_fills_internal_gap():
    """A fixed occupied slot must not be counted as idle."""
    problem = make_block_problem(
        BASE_FACTS
        + " busy_group(1,0,1)."
        + " :- not placed(1,1,1,0,0)."
        + " :- not placed(2,1,1,0,2).",
        [(1, 1, 1), (2, 1, 1)],
        slots_per_day=4,
    )

    result = solve(problem)

    assert result is not None
    assert result.scheduled_ids == {1, 2}
    assert {a.slot for a in result.assignments} == {0, 2}
    assert result.gaps == 0


def test_free_session_is_placed_next_to_fixed_session():
    """Optimisation should compact new and fixed sessions."""
    problem = make_block_problem(
        BASE_FACTS + " busy_group(1,0,0).",
        [(1, 1, 1)],
        slots_per_day=5,
    )

    result = solve(problem)

    assert result is not None
    assert result.scheduled_ids == {1}
    assert len(result.assignments) == 1
    assert result.assignments[0].slot == 1
    assert result.gaps == 0


def test_fixed_session_from_other_group_does_not_create_gap():
    """Reservations from unrelated groups must not create gaps."""
    problem = make_block_problem(
        BASE_FACTS
        + " busy_group(99,0,0)."
        + " :- not placed(1,1,1,0,3).",
        [(1, 1, 1)],
        slots_per_day=5,
    )

    result = solve(problem)

    assert result is not None
    assert result.scheduled_ids == {1}
    assert result.assignments[0].slot == 3
    assert result.gaps == 0



def test_completed_search_proves_optimality():
    problem = make_block_problem(
        BASE_FACTS,
        [(1, 1, 1), (2, 1, 1)],
        slots_per_day=4,
    )

    result = solve(problem)

    assert result is not None
    assert result.scheduled_ids == {1, 2}
    assert result.timed_out is False
    assert result.optimality_proven is True


def test_interrupted_search_returns_best_found_model(monkeypatch):
    """Simulate interruption deterministically without timing races."""
    from types import SimpleNamespace

    import clingo

    from app.engine import engine

    problem = make_block_problem(
        BASE_FACTS,
        [(1, 1, 1), (2, 1, 1)],
        slots_per_day=4,
    )

    class InterruptedHandle:
        def __init__(self, callback):
            self.callback = callback
            self.cancelled = False

        def __enter__(self):
            atoms = [
                clingo.parse_term("placed(1,1,1,0,0)"),
                clingo.parse_term("placed(2,1,1,0,1)"),
                clingo.parse_term("scheduled(1)"),
                clingo.parse_term("scheduled(2)"),
            ]

            self.callback(
                SimpleNamespace(
                    symbols=lambda **kwargs: atoms,
                    cost=[0, 0, 180],
                )
            )
            return self

        def __exit__(self, *args):
            return False

        def wait(self, timeout):
            return False

        def cancel(self):
            self.cancelled = True

        def get(self):
            assert self.cancelled
            return SimpleNamespace(
                exhausted=False,
                interrupted=True,
            )

    class InterruptedControl:
        def __init__(self, *args):
            pass

        def add(self, *args):
            pass

        def ground(self, *args):
            pass

        def solve(self, *, on_model, async_):
            assert async_
            return InterruptedHandle(on_model)

    monkeypatch.setattr(
        engine,
        "import_module",
        lambda name: SimpleNamespace(Control=InterruptedControl),
    )

    result = engine._run_model(problem, "strict", 1.0)

    assert result is not None
    assert result.scheduled_ids == {1, 2}
    assert len(result.assignments) == 2
    assert result.score == [0, 0, 180]
    assert result.timed_out is True
    assert result.optimality_proven is False


def test_student_gaps_take_priority_over_edge_slots():
    """KAN-41 at @2 must dominate KAN-56 at @1."""
    facts = (
        "room(1,100). "
        "students(1,10). students(2,10). "
        "group(1,1). group(2,1). buffer_slots(0). "
        ":- not placed(1,1,1,0,1). "
        ":- placed(2,1,R,D,S), S != 0, S != 3. "
    )

    courses = [(1, 1, 1), (2, 1, 1)]

    problem = make_block_problem(
        facts,
        courses,
        slots_per_day=5,
    )

    interior_problem = make_block_problem(
        facts + " :- not placed(2,1,1,0,3).",
        courses,
        slots_per_day=5,
    )

    optimal = solve(problem)
    interior = solve(interior_problem)

    assert optimal is not None
    assert interior is not None

    assert optimal.scheduled_ids == {1, 2}
    assert interior.scheduled_ids == {1, 2}

    assert len(optimal.assignments) == 2
    assert len(interior.assignments) == 2

    assert optimal.same_day_sessions == 0
    assert interior.same_day_sessions == 0

    assert optimal.gaps == 0
    assert optimal.edge_slots == 1

    assert interior.gaps == 1
    assert interior.edge_slots == 0

    assert optimal.score < interior.score

    assert optimal.optimality_proven
    assert interior.optimality_proven

    assert {a.slot for a in optimal.assignments} == {0, 1}
    assert {a.slot for a in interior.assignments} == {1, 3}
