"""KAN-68: a group's capacity leaves out the slots its other sessions already use."""
from datetime import time
from types import SimpleNamespace

from app.engine.engine import SolveMetrics, solve
from app.engine.facts import Problem, build_problem
from app.engine.reasons import unscheduled_course_reason
from app.models import Course, Room, ScheduleSession, Semester, SlotConfig


def _one_day_grid(session, hours=4):
    # One day of 1-hour slots from 09:00: slots 0..hours-1.
    session.add(SlotConfig(id=1, working_days="[0]", start_time=time(9),
                           end_time=time(9 + hours), block_minutes=60))
    session.commit()


def _sibling(session, course, name="Algorithms", semester_id=None, weekly_hours=1):
    sibling = Course(
        name=name, degree_id=course.degree_id, year_id=course.year_id,
        semester_id=semester_id or course.semester_id, weekly_hours=weekly_hours,
        enrolled_students=20,
    )
    session.add(sibling)
    session.commit()
    return sibling


def _session(session, course, start, end):
    item = ScheduleSession(course_id=course.id, weekday=0,
                           start_time=time(start), end_time=time(end))
    session.add(item)
    session.commit()
    return item


def test_capacity_is_the_whole_grid_without_other_sessions(session, course):
    _one_day_grid(session)

    problem = build_problem(session, course.degree_id, course.semester_id)

    assert problem.group_capacity == {course.semester_id: 4}


def test_capacity_subtracts_the_slots_other_sessions_of_the_group_use(session, course):
    _one_day_grid(session)
    sibling = _sibling(session, course)
    _session(session, sibling, 9, 11)  # slots 0 and 1
    edited = _session(session, course, 12, 13)

    # Manual editing keeps every other session of the semester in place.
    problem = build_problem(session, course.degree_id, course.semester_id,
                            manual_edit=True, exclude_session_id=edited.id)

    assert problem.group_capacity == {course.semester_id: 2}


def test_sessions_of_another_semester_do_not_reduce_the_capacity(session, course):
    _one_day_grid(session)
    other_semester = Semester(number=2, year_id=course.year_id)
    session.add(other_semester)
    session.commit()
    other = _sibling(session, course, "Networks", semester_id=other_semester.id)
    _session(session, other, 9, 12)  # outside the generated semester

    problem = build_problem(session, course.degree_id, course.semester_id)

    assert problem.group_capacity == {course.semester_id: 4}


def test_reason_reports_the_slots_left_after_other_sessions(session, course):
    _one_day_grid(session)
    session.add(Room(code="LECTURE", capacity=100))
    sibling = _sibling(session, course)
    _session(session, sibling, 9, 12)  # 3 of the 4 slots are taken
    edited = _session(session, course, 12, 13)

    problem = build_problem(session, course.degree_id, course.semester_id,
                            manual_edit=True, exclude_session_id=edited.id)

    # Databases needs 4 one-hour sessions but only 1 slot of the semester is free.
    assert problem.group_capacity[course.semester_id] == 1
    assert unscheduled_course_reason(problem, course, None).startswith(
        "Grid capacity: Grid has 1 slot of 60 min; this semester needs"
    )


def test_solver_skips_the_strict_model_when_busy_slots_leave_too_little_room():
    # 3 slots, one already used by another session of the group: 2 are left
    # for 3 hours of courses, so the strict model cannot succeed.
    facts = """
    course(1,1). course(2,2).
    students(1,20). students(2,20).
    room(1,100).
    group(1,1). group(2,1).
    slot(0,0). slot(0,1). slot(0,2).
    busy_group(1,0,0).
    sessions(1,1). duration(1,1). sessions(2,2). duration(2,1).
    start_ok(1,0,0). start_ok(1,0,1). start_ok(1,0,2).
    start_ok(2,0,0). start_ok(2,0,1). start_ok(2,0,2).
    """
    courses = [SimpleNamespace(id=1, semester_id=1, weekly_hours=1),
               SimpleNamespace(id=2, semester_id=1, weekly_hours=2)]
    problem = Problem(courses=courses, rooms=[1],
                      slots={(0, s): (None, None) for s in range(3)},
                      facts=facts, group_capacity={1: 2},
                      busy_groups={(1, 0, 0)})
    metrics: list[SolveMetrics] = []

    solution = solve(problem, metrics=metrics)

    assert [attempt.mode for attempt in metrics] == ["partial"]
    assert solution is not None
    assert solution.scheduled_ids == {2}  # the 2-hour course fills both free slots
    assert all(a.slot != 0 for a in solution.assignments)
