"""KAN-65: courses that require computers are only placed in rooms that have them."""

from datetime import time
from types import SimpleNamespace

import pytest
from sqlalchemy import select

from app import seed_api
from app.engine.engine import Assignment, Solution, solve
from app.engine.facts import Problem, build_problem
from app.engine.preflight import check_preflight
from app.engine.reasons import unscheduled_course_reason
from app.engine.validation import InvalidScheduleError, validate_solution
from app.models import Course, CourseMeeting, Degree, Room, ScheduleSession, Semester, Year
from app.seed.seed_sample_data import load_dataset, validate
from tests.conftest import manage_degrees


@pytest.fixture()
def degree(session, legacy_director_client):
    semester = Semester(number=1)
    year = Year(number=1, semesters=[semester])
    record = Degree(name="Computer Science Test", years=[year])
    session.add(record)
    session.commit()
    manage_degrees(session, legacy_director_client, record.id)
    return record


def add_course(session, degree, **fields):
    year = degree.years[0]
    weekly_hours = fields.pop("weekly_hours", 2)

    meeting_durations = {
        2: [120],
        3: [180],
        4: [120, 120],
        5: [120, 180],
        6: [180, 180],
    }

    values = {
        "name": "Programming Lab",
        "enrolled_students": 30,
        **fields,
    }

    course = Course(
        degree_id=degree.id,
        year_id=year.id,
        semester_id=year.semesters[0].id,
        weekly_hours=weekly_hours,
        meetings=[
            CourseMeeting(duration_minutes=duration)
            for duration in meeting_durations[weekly_hours]
        ],
        **values,
    )
    session.add(course)
    session.commit()
    return course


def add_rooms(session, *rooms):
    records = [Room(**room) for room in rooms]
    session.add_all(records)
    session.commit()
    return records


def generate(api, degree):
    response = api.post("/timetable/generate", json={"degree_id": degree.id})
    assert response.status_code == 200, response.text
    return response.json()


def rooms_used(session, course):
    session.expire_all()
    query = select(ScheduleSession).where(ScheduleSession.course_id == course.id)
    return [item.room.code for item in session.scalars(query).all()]


# --- Engine -----------------------------------------------------------------

def test_course_requiring_computers_only_lands_in_rooms_with_computers(
    legacy_director_client, session, degree
):
    course = add_course(session, degree, weekly_hours=4, requires_computers=True)
    # The smallest room has no computers: without the rule the engine would prefer it.
    add_rooms(
        session,
        {"code": "PLAIN", "capacity": 30},
        {"code": "PC1", "capacity": 60, "has_computers": True},
        {"code": "PC2", "capacity": 90, "has_computers": True},
    )

    body = generate(legacy_director_client, degree)

    assert body["status"] == "ok", body
    used = rooms_used(session, course)
    assert len(used) == 2
    assert set(used) <= {"PC1", "PC2"}


def test_course_without_the_requirement_can_use_any_room(legacy_director_client, session, degree):
    course = add_course(session, degree)
    add_rooms(session, {"code": "PLAIN", "capacity": 30}, {"code": "PC1", "capacity": 60, "has_computers": True})

    assert generate(legacy_director_client, degree)["status"] == "ok"
    assert rooms_used(session, course) == ["PLAIN"]


@pytest.mark.parametrize("rooms", [
    [{"code": "PLAIN", "capacity": 100}],
    # A computer room exists, but it is too small for the course.
    [{"code": "PLAIN", "capacity": 100}, {"code": "PC-SMALL", "capacity": 10, "has_computers": True}],
])
def test_reason_is_shown_when_no_room_with_computers_fits(legacy_director_client, session, degree, rooms):
    course = add_course(session, degree, requires_computers=True)
    add_rooms(session, *rooms)

    body = generate(legacy_director_client, degree)

    assert body["status"] == "infeasible"
    [unscheduled] = body["unscheduled"]
    assert unscheduled["reason"] == "Room equipment: no room with computers fits Programming Lab."
    assert rooms_used(session, course) == []


def test_facts_describe_the_requirement_and_the_equipment(session, degree):
    course = add_course(session, degree, requires_computers=True)
    other = add_course(session, degree, name="Theory")
    pc, plain = add_rooms(session, {"code": "PC1", "capacity": 60, "has_computers": True},
                          {"code": "PLAIN", "capacity": 60})

    facts = build_problem(session, degree.id, None).facts

    assert f"requires_computers({course.id})." in facts
    assert f"requires_computers({other.id})." not in facts
    assert f"has_computers({pc.id})." in facts
    assert f"has_computers({plain.id})." not in facts


def test_solver_never_places_the_course_without_computers(session, degree):
    add_course(session, degree, weekly_hours=3, requires_computers=True)
    plain, pc = add_rooms(session, {"code": "PLAIN", "capacity": 30},
                          {"code": "PC1", "capacity": 60, "has_computers": True})

    solution = solve(build_problem(session, degree.id, None))

    assert solution is not None
    assert {assignment.room_id for assignment in solution.assignments} == {pc.id}
    assert plain.id not in {assignment.room_id for assignment in solution.assignments}


# --- Validation (also used for manual edits, KAN-61) ------------------------

def namespace_problem(**course_fields):
    course = SimpleNamespace(
        id=1,
        name="Programming Lab",
        semester_id=1,
        weekly_hours=2,
        meetings=[SimpleNamespace(duration_minutes=120)],
        enrolled_students=20,
        requires_lab=False,
        requires_projector=False,
        requires_computers=False,
        teachers=[],
    )
    for field, value in course_fields.items():
        setattr(course, field, value)

    rooms = [
        SimpleNamespace(
            id=1, code="PLAIN", capacity=50, is_lab=False,
            has_projector=True, has_computers=False,
        ),
        SimpleNamespace(
            id=2, code="PC1", capacity=50, is_lab=False,
            has_projector=False, has_computers=True,
        ),
    ]

    return Problem(
        courses=[course],
        rooms=rooms,
        slots={(0, 0): (time(9), time(10)), (0, 1): (time(10), time(11))},
        facts="",
        group_capacity={1: 2},
    )


def test_validation_rejects_a_room_without_computers():
    problem = namespace_problem(requires_computers=True)

    with pytest.raises(InvalidScheduleError, match="requires computers"):
        validate_solution(problem, Solution([Assignment(1, 1, 1, 0, 0, 2)], {1}))

    validate_solution(problem, Solution([Assignment(1, 1, 2, 0, 0, 2)], {1}))


def test_reason_mentions_computers_before_other_equipment():
    problem = namespace_problem(requires_computers=True, enrolled_students=60)
    problem.rooms[0].capacity = 80

    reason = unscheduled_course_reason(problem, problem.courses[0], None)

    assert reason == "Room equipment: no room with computers fits Programming Lab."


# --- Preflight (KAN-67) -----------------------------------------------------

def warning_types(problem):
    return [warning.type for warning in check_preflight(problem)]


def test_preflight_warns_when_no_room_has_computers():
    problem = namespace_problem(requires_computers=True)
    problem.rooms = problem.rooms[:1]
    problem.courses[0].teachers = [SimpleNamespace(id=1, name="Ada")]

    [warning] = [item for item in check_preflight(problem) if item.type == "missing_computers"]

    assert warning.severity == "error"
    assert warning.course_id == 1
    assert warning.message == "Programming Lab: No room with computers is configured."


def test_preflight_is_quiet_when_a_computer_room_fits():
    problem = namespace_problem(requires_computers=True)

    assert "missing_computers" not in warning_types(problem)
    assert "room_suitability" not in warning_types(problem)


def test_preflight_reports_requirements_that_no_single_room_meets():
    # One room has a projector, the other computers: none has both.
    problem = namespace_problem(requires_computers=True, requires_projector=True)

    assert "missing_computers" not in warning_types(problem)
    assert "room_suitability" in warning_types(problem)


# --- Courses API ------------------------------------------------------------

def payload(degree, **fields):
    year = degree.years[0]
    return {"name": "Databases", "degree_id": degree.id, "year_id": year.id, "semester_id": year.semesters[0].id,
            "weekly_hours": 2, "enrolled_students": 40, **fields}


def test_courses_api_accepts_and_returns_requires_computers(legacy_director_client, degree):
    created = legacy_director_client.post("/courses", json=payload(degree, requires_computers=True))

    assert created.status_code == 201, created.text
    assert created.json()["requires_computers"] is True
    course_id = created.json()["id"]
    assert legacy_director_client.get(f"/courses/{course_id}").json()["requires_computers"] is True
    assert legacy_director_client.get("/courses").json()[0]["requires_computers"] is True

    updated = legacy_director_client.put(f"/courses/{course_id}", json=payload(degree, requires_computers=False))

    assert updated.json()["requires_computers"] is False


def test_courses_api_defaults_requires_computers_to_false(legacy_director_client, degree):
    response = legacy_director_client.post("/courses", json=payload(degree))

    assert response.json()["requires_computers"] is False


# --- Data loader ------------------------------------------------------------

def dataset(**course_fields):
    return {
        "degree": {"name": "Data Science"},
        "years": [{"number": 1, "semesters": [1]}],
        "rooms": [{     
            "code": "PC1",     
            "capacity": 30,     
            "is_lab": False,     
            "has_computers": True,     
            "has_projector": False, 
        }],
        "teachers": [{"name": "Ada Lovelace", "identifier": "T001"}],
        "courses": [{"name": "Programming Lab", "year": 1, "semester": 1, "weekly_hours": 2, "meetings": [120],
                     "enrolled_students": 20, "requires_lab": False, "teacher_ids": ["T001"],
                     **course_fields}],
    }


def loaded_course(session):
    session.expire_all()
    return session.scalar(select(Course).where(Course.name == "Programming Lab"))


@pytest.mark.parametrize("fields,expected", [({"requires_computers": True}, True), ({}, False)])
def test_data_loader_accepts_the_optional_column(session, fields, expected):
    data = dataset(**fields)
    validate(data)

    load_dataset(session, data)
    session.commit()

    assert loaded_course(session).requires_computers is expected


def test_data_loader_rejects_a_non_boolean_value():
    with pytest.raises(ValueError, match="requires_computers must be boolean"):
        validate(dataset(requires_computers="yes"))


def test_reimport_without_the_column_keeps_a_requirement_set_in_the_app(session):
    load_dataset(session, dataset())
    session.commit()
    course = loaded_course(session)
    course.requires_computers = True
    session.commit()

    load_dataset(session, dataset())
    session.commit()

    assert loaded_course(session).requires_computers is True


def test_loaded_records_include_requires_computers(
    legacy_director_client, session, session_factory, engine, monkeypatch,
):
    monkeypatch.setattr(seed_api, "SessionLocal", session_factory)
    monkeypatch.setattr(seed_api, "engine", engine)
    load_dataset(session, dataset(requires_computers=True))
    session.commit()

    response = legacy_director_client.get("/seed/records")

    assert response.status_code == 200, response.text
    assert response.json()["courses"][0]["requires_computers"] is True
