"""KAN-63: GET /timetable/export/csv."""
import csv
import io
from datetime import time

import pytest

from app.models import Course, Degree, Room, ScheduleSession, Semester, Teacher, Year
from app.timetable_export import slugify

HEADER = "course_name,teachers,weekday,start_time,end_time,room_code,degree,semester"


@pytest.fixture()
def timetable(session, course):
    """Databases (Y1 S1) on Monday 09-11 in MT1, Algorithms (Y1 S2) on Tuesday 14-15."""
    year = session.get(Year, course.year_id)
    second = Semester(number=2, year=year)
    session.add(second)
    session.flush()
    algorithms = Course(name="Algorithms", degree_id=course.degree_id, year_id=year.id,
                        semester_id=second.id, weekly_hours=1, enrolled_students=50)
    course.teachers = [Teacher(name="Mario Rossi", identifier="T1"),
                       Teacher(name="Giuseppe Pirrò", identifier="T2")]
    room = Room(code="MT1", capacity=100)
    session.add_all([algorithms, room])
    session.flush()
    session.add_all([
        ScheduleSession(course_id=algorithms.id, weekday=1, start_time=time(14), end_time=time(15)),
        ScheduleSession(course_id=course.id, room_id=room.id, weekday=0,
                        start_time=time(9), end_time=time(11)),
    ])
    session.commit()
    return course, second


def rows(response):
    return list(csv.reader(io.StringIO(response.content.decode("utf-8-sig"))))


def test_exports_a_csv_file_with_the_expected_headers(auth_client, timetable):
    course, _ = timetable

    response = auth_client("director", degree_ids=[timetable[0].degree_id]).get(f"/timetable/export/csv?degree_id={course.degree_id}")

    assert response.status_code == 200
    assert response.headers["content-type"].startswith("text/csv")
    assert response.headers["content-disposition"] == 'attachment; filename="computer-science.csv"'
    assert response.content.decode("utf-8-sig").splitlines()[0] == HEADER
    assert rows(response)[1:] == [
        ["Databases", "Giuseppe Pirrò; Mario Rossi", "Monday", "09:00", "11:00", "MT1",
         "Computer Science", "Year 1, Semester 1"],
        ["Algorithms", "", "Tuesday", "14:00", "15:00", "", "Computer Science",
         "Year 1, Semester 2"],
    ]


def test_semester_filter_is_optional(auth_client, timetable):
    course, second = timetable
    api = auth_client("director", degree_ids=[timetable[0].degree_id])

    only_second = api.get(f"/timetable/export/csv?degree_id={course.degree_id}&semester_id={second.id}")

    assert [row[0] for row in rows(only_second)[1:]] == ["Algorithms"]


def test_other_degrees_are_not_exported(auth_client, session, timetable):
    other = Degree(name="Physics", years=[Year(number=1, semesters=[Semester(number=1)])])
    session.add(other)
    session.commit()

    director = auth_client("director", degree_ids=[timetable[0].degree_id, other.id])
    response = director.get(f"/timetable/export/csv?degree_id={other.id}")

    assert rows(response) == [HEADER.split(",")]


def test_teachers_export_the_published_timetable_only(auth_client, timetable):
    course, _ = timetable
    url = f"/timetable/export/csv?degree_id={course.degree_id}"
    director, teacher = auth_client("director", degree_ids=[timetable[0].degree_id]), auth_client("teacher")

    assert len(rows(teacher.get(url))) == 1  # header only: nothing published yet
    assert teacher.get(url + "&version=draft").status_code == 403
    director.post(f"/timetable/publish?degree_id={course.degree_id}")
    assert len(rows(teacher.get(url))) == 3


@pytest.mark.parametrize(("query", "status"), [
    ("degree_id=999", 404),
    ("", 422),
])
def test_invalid_requests(auth_client, timetable, query, status):
    assert auth_client("director", degree_ids=[timetable[0].degree_id]).get(f"/timetable/export/csv?{query}").status_code == status


def test_a_semester_of_another_degree_is_rejected(auth_client, session, timetable):
    course, _ = timetable
    other = Degree(name="Physics", years=[Year(number=1, semesters=[Semester(number=1)])])
    session.add(other)
    session.commit()
    other_semester = other.years[0].semesters[0]

    response = auth_client("director", degree_ids=[timetable[0].degree_id]).get(
        f"/timetable/export/csv?degree_id={course.degree_id}&semester_id={other_semester.id}")

    assert response.status_code == 404
    assert response.json()["detail"] == "Semester not found in this degree."


def test_students_and_anonymous_users_cannot_export(auth_client, client, timetable):
    course, _ = timetable
    url = f"/timetable/export/csv?degree_id={course.degree_id}"

    assert auth_client("student").get(url).status_code == 403
    assert client.get(url).status_code == 401


def test_filename_names_the_degree_and_the_semester(auth_client, timetable):
    course, second = timetable
    api = auth_client("director", degree_ids=[timetable[0].degree_id])

    whole = api.get(f"/timetable/export/csv?degree_id={course.degree_id}")
    one = api.get(f"/timetable/export/csv?degree_id={course.degree_id}&semester_id={second.id}")

    assert whole.headers["content-disposition"] == 'attachment; filename="computer-science.csv"'
    assert one.headers["content-disposition"] == (
        'attachment; filename="computer-science-year1-semester2.csv"'
    )


@pytest.mark.parametrize(("name", "slug"), [
    ("Artificial Intelligence and Computer Science", "artificial-intelligence-and-computer-science"),
    ("Ingegneria Gestionale – Università", "ingegneria-gestionale-universita"),
    ('Maths "B" / Physics', "maths-b-physics"),
    ("???", "timetable"),
])
def test_slug_only_uses_lowercase_letters_digits_and_hyphens(name, slug):
    assert slugify(name) == slug


def test_the_frontend_can_read_the_filename(client):
    response = client.options("/timetable/export/csv", headers={
        "Origin": "http://localhost:3000", "Access-Control-Request-Method": "GET"})
    exposed = client.get("/health", headers={"Origin": "http://localhost:3000"})

    assert response.status_code == 200
    assert "Content-Disposition" in exposed.headers["access-control-expose-headers"]
