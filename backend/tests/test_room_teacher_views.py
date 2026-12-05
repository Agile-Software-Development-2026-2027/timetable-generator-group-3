"""KAN-81: the week of one room or one teacher, across the degrees a director manages."""

import csv
import io
from datetime import time

import pytest

from app.models import Course, Degree, Room, ScheduleSession, Semester, Teacher, Year


def make_degree(session, name):
    semester = Semester(number=1)
    degree = Degree(name=name, years=[Year(number=1, semesters=[semester])])
    session.add(degree)
    session.flush()
    return degree


def make_course(session, degree, name, teachers):
    year = degree.years[0]
    course = Course(name=name, degree_id=degree.id, year_id=year.id, semester_id=year.semesters[0].id,
                    weekly_hours=2, enrolled_students=30, teachers=teachers)
    session.add(course)
    session.flush()
    return course


@pytest.fixture()
def campus(session):
    """Room MT1 and teacher Ada are shared by Computer Science and Mathematics."""
    cs, maths, physics = (make_degree(session, name) for name in ("Computer Science", "Mathematics", "Physics"))
    mt1, lab = Room(code="MT1", capacity=40), Room(code="LAB-A", capacity=30, has_computers=True)
    ada, alan = Teacher(name="Ada Lovelace", identifier="T1"), Teacher(name="Alan Turing", identifier="T2")
    session.add_all([mt1, lab, ada, alan])
    session.flush()
    databases = make_course(session, cs, "Databases", [ada])
    networks = make_course(session, cs, "Networks", [alan])
    algebra = make_course(session, maths, "Algebra", [ada])
    optics = make_course(session, physics, "Optics", [ada])
    rows = [
        (databases, mt1, 0, 9), (databases, lab, 2, 9), (networks, mt1, 1, 11),
        (algebra, mt1, 0, 14), (optics, mt1, 3, 10),
    ]
    session.add_all([
        ScheduleSession(course_id=course.id, room_id=room.id, weekday=day, start_time=time(hour), end_time=time(hour + 1))
        for course, room, day, hour in rows
    ])
    session.commit()
    return {"cs": cs, "maths": maths, "physics": physics, "mt1": mt1, "lab": lab, "ada": ada, "alan": alan}


@pytest.fixture()
def director(auth_client, campus):
    """Manages Computer Science and Mathematics, not Physics."""
    return auth_client("director", degree_ids=[campus["cs"].id, campus["maths"].id])


def courses_of(response):
    assert response.status_code == 200, response.text
    return sorted(item["course_name"] for item in response.json())


# --- GET /timetable/sessions ------------------------------------------------

def test_room_view_shows_every_degree_the_director_manages(director, campus):
    response = director.get(f"/timetable/sessions?room_id={campus['mt1'].id}")

    # Optics (Physics) also uses MT1, but this director does not manage Physics.
    assert courses_of(response) == ["Algebra", "Databases", "Networks"]
    assert {item["degree_name"] for item in response.json()} == {"Computer Science", "Mathematics"}
    assert response.headers["X-Total-Count"] == "3"


def test_teacher_view_shows_every_degree_the_director_manages(director, campus):
    response = director.get(f"/timetable/sessions?teacher_id={campus['ada'].id}")

    assert courses_of(response) == ["Algebra", "Databases", "Databases"]


def test_a_director_of_one_degree_sees_only_that_part_of_a_shared_room(auth_client, campus):
    director = auth_client("director", degree_ids=[campus["maths"].id])

    assert courses_of(director.get(f"/timetable/sessions?room_id={campus['mt1'].id}")) == ["Algebra"]
    assert courses_of(director.get(f"/timetable/sessions?teacher_id={campus['ada'].id}")) == ["Algebra"]


@pytest.mark.parametrize(("query", "expected"), [
    ("room_id={mt1}&teacher_id={ada}", ["Algebra", "Databases"]),
    ("room_id={mt1}&degree_id={cs}", ["Databases", "Networks"]),
    ("teacher_id={ada}&weekday=2", ["Databases"]),
    ("room_id={lab}&teacher_id={alan}", []),
])
def test_room_and_teacher_filters_combine_with_the_others(director, campus, query, expected):
    ids = {key: value.id for key, value in campus.items()}

    assert courses_of(director.get(f"/timetable/sessions?{query.format(**ids)}")) == expected


def test_a_degree_outside_the_directors_scope_is_refused(director, campus):
    response = director.get(f"/timetable/sessions?room_id={campus['mt1'].id}&degree_id={campus['physics'].id}")

    assert response.status_code == 403


def test_room_view_reads_the_published_timetable_too(director, campus):
    for degree in ("cs", "maths"):
        assert director.post(f"/timetable/publish?degree_id={campus[degree].id}").status_code == 200

    response = director.get(f"/timetable/sessions?room_id={campus['mt1'].id}&version=published")

    assert courses_of(response) == ["Algebra", "Databases", "Networks"]


def test_a_room_with_no_sessions_returns_an_empty_list(director, session):
    empty = Room(code="EMPTY", capacity=10)
    session.add(empty)
    session.commit()

    response = director.get(f"/timetable/sessions?room_id={empty.id}")

    assert response.json() == []
    assert response.headers["X-Total-Count"] == "0"


# --- CSV export (KAN-63) ----------------------------------------------------

def csv_rows(response):
    assert response.status_code == 200, response.text
    return list(csv.DictReader(io.StringIO(response.content.decode("utf-8-sig"))))


def test_room_export_lists_each_sessions_own_degree(director, campus):
    response = director.get(f"/timetable/export/csv?room_id={campus['mt1'].id}")

    rows = csv_rows(response)
    assert [(row["course_name"], row["degree"]) for row in rows] == [
        ("Databases", "Computer Science"), ("Algebra", "Mathematics"), ("Networks", "Computer Science"),
    ]
    assert response.headers["content-disposition"] == 'attachment; filename="room-mt1.csv"'


def test_teacher_export_is_named_after_the_teacher(director, campus):
    response = director.get(f"/timetable/export/csv?teacher_id={campus['ada'].id}")

    assert [row["course_name"] for row in csv_rows(response)] == ["Databases", "Algebra", "Databases"]
    assert response.headers["content-disposition"] == 'attachment; filename="teacher-ada-lovelace.csv"'


def test_export_combines_degree_and_room(director, campus):
    response = director.get(f"/timetable/export/csv?degree_id={campus['cs'].id}&room_id={campus['mt1'].id}")

    assert [row["course_name"] for row in csv_rows(response)] == ["Databases", "Networks"]
    assert response.headers["content-disposition"] == 'attachment; filename="computer-science-room-mt1.csv"'


def test_export_respects_the_directors_degrees(auth_client, campus):
    director = auth_client("director", degree_ids=[campus["maths"].id])

    rows = csv_rows(director.get(f"/timetable/export/csv?room_id={campus['mt1'].id}"))

    assert [row["course_name"] for row in rows] == ["Algebra"]


@pytest.mark.parametrize(("query", "status"), [
    ("", 422),
    ("room_id=999", 404),
    ("teacher_id=999", 404),
    ("room_id={mt1}&semester_id=1", 404),
    ("room_id={mt1}&degree_id={physics}", 403),
])
def test_invalid_exports(director, campus, query, status):
    ids = {key: value.id for key, value in campus.items()}

    assert director.get(f"/timetable/export/csv?{query.format(**ids)}").status_code == status
