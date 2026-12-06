"""KAN-64: minimise distinct rooms used by each course per week."""

from app.engine.engine import solve
from tests.test_engine import make_block_problem


def test_free_rooms_keep_multiblock_sessions_in_the_same_room():
    problem = make_block_problem(
        "room(1,100). room(2,100). students(1,10). group(1,1).",
        [(1, 2, 2)],
        slots_per_day=2,
        days=2,
        rooms=(1, 2),
    )

    solution = solve(problem)

    assert solution is not None
    assert solution.scheduled_ids == {1}
    assert len(solution.assignments) == 2
    assert {a.day for a in solution.assignments} == {0, 1}
    assert len({a.room_id for a in solution.assignments}) == 1
    assert solution.room_changes == 0


def test_busy_preferred_room_does_not_prevent_scheduling():
    """Each day has a different available room; both sessions must be kept."""
    facts = (
        "room(1,100). room(2,100). students(1,10). group(1,1). "
        "busy_room(2,0,0). busy_room(2,0,1). "
        "busy_room(1,1,0). busy_room(1,1,1)."
    )
    problem = make_block_problem(
        facts, [(1, 2, 2)], slots_per_day=2, days=2, rooms=(1, 2)
    )

    solution = solve(problem)

    assert solution is not None
    assert solution.scheduled_ids == {1}
    assert {(a.day, a.room_id) for a in solution.assignments} == {(0, 1), (1, 2)}
    assert solution.room_changes == 1
    assert isinstance(solution.score, list)


def test_three_rooms_count_two_extras_not_transitions():
    facts = (
        "room(1,100). room(2,100). room(3,100). "
        "students(1,10). group(1,1). "
        "busy_room(2,0,0). busy_room(3,0,0). "
        "busy_room(1,1,0). busy_room(3,1,0). "
        "busy_room(1,2,0). busy_room(2,2,0)."
    )
    problem = make_block_problem(
        facts, [(1, 3, 1)], slots_per_day=1, days=3, rooms=(1, 2, 3)
    )

    solution = solve(problem)

    assert solution is not None
    assert solution.scheduled_ids == {1}
    assert {a.room_id for a in solution.assignments} == {1, 2, 3}
    assert solution.room_changes == 2


def test_student_gaps_take_priority_over_room_consistency():
    """KAN-41 at @2 must dominate KAN-64 at @1."""
    facts = (
        "room(1,10). room(2,10). "
        "students(1,10). students(2,10). "
        "group(1,1). group(2,1). buffer_slots(0). "
        ":- not placed(1,1,1,0,0). "
        ":- not placed(2,1,2,1,0). "
        ":- placed(1,1,R,D,S), "
        "not allowed_course_one(R,D,S). "
        "allowed_course_one(1,0,0). "
        "allowed_course_one(2,1,1). "
        "allowed_course_one(1,1,2)."
    )

    courses = [(1, 2, 1), (2, 1, 1)]

    problem = make_block_problem(
        facts,
        courses,
        slots_per_day=3,
        days=2,
        rooms=(1, 2),
    )

    # Prove that keeping the same room is feasible,
    # but introduces a student gap.
    same_room_problem = make_block_problem(
        facts + " :- not placed(1,1,1,1,2).",
        courses,
        slots_per_day=3,
        days=2,
        rooms=(1, 2),
    )

    same_room = solve(same_room_problem)
    optimal = solve(problem)

    assert same_room is not None
    assert optimal is not None

    assert same_room.scheduled_ids == {1, 2}
    assert optimal.scheduled_ids == {1, 2}
    assert len(same_room.assignments) == len(optimal.assignments) == 3

    # Both solutions preserve the higher-priority spreading objective.
    assert same_room.same_day_sessions == optimal.same_day_sessions == 0

    # Same-room solution is valid but has one student gap.
    assert same_room.gaps == 1
    assert same_room.room_changes == 0

    # Optimal solution accepts an extra room to eliminate the gap.
    assert optimal.gaps == 0
    assert optimal.room_changes == 1

    course_one = [a for a in optimal.assignments if a.course_id == 1]
    assert {(a.day, a.room_id, a.slot) for a in course_one} == {
        (0, 1, 0),
        (1, 2, 1),
    }

    # The higher-priority gap improvement wins lexicographically.
    assert optimal.score < same_room.score
