"""KAN-70: only directors change data; anonymous callers are rejected everywhere."""
from datetime import time

import pytest

from app.models import ScheduleSession, Teacher

# Every director-only endpoint, one or more per group. The auth check runs
# before the body is read, so an empty body is enough here.
DIRECTOR_ONLY = [
    ("post", "/degrees"),
    ("put", "/degrees/1"),
    ("delete", "/degrees/1"),
    ("post", "/courses"),
    ("put", "/courses/1"),
    ("delete", "/courses/1"),
    ("post", "/rooms"),
    ("put", "/rooms/1"),
    ("delete", "/rooms/1"),
    ("post", "/teachers"),
    ("put", "/teachers/1"),
    ("delete", "/teachers/1"),
    ("put", "/courses/1/teachers"),
    ("post", "/students"),
    ("put", "/students/1"),
    ("delete", "/students/1"),
    ("put", "/slot-config"),
    ("post", "/seed/validate"),
    ("post", "/seed/import"),
    ("get", "/seed/records"),
    ("get", "/timetable/preflight?degree_id=1"),
    ("post", "/timetable/generate"),
    ("post", "/timetable/sessions"),
    ("put", "/timetable/sessions/1"),
    ("delete", "/timetable/sessions/1"),
    ("delete", "/timetable/sessions?degree_id=1"),
    ("post", "/timetable/publish?degree_id=1"),
    ("post", "/users"),
    ("delete", "/users/00000000-0000-0000-0000-000000000000"),
    ("put", "/users/00000000-0000-0000-0000-000000000000/degrees"),
]

# Reading endpoints that any signed-in user may call.
SIGNED_IN = [
    ("get", "/degrees"),
    ("get", "/courses"),
    ("get", "/rooms"),
    ("get", "/teachers"),
    ("get", "/slot-config"),
    ("get", "/timetable/sessions"),
]


def call(api, method, path):
    if method in ("post", "put", "patch"):
        return getattr(api, method)(path, json={})
    return getattr(api, method)(path)


@pytest.mark.parametrize("method,path", DIRECTOR_ONLY + SIGNED_IN)
def test_anonymous_callers_get_401(client, method, path):
    assert call(client, method, path).status_code == 401


@pytest.mark.parametrize("role", ["teacher", "student"])
@pytest.mark.parametrize("method,path", DIRECTOR_ONLY)
def test_teachers_and_students_get_403_on_director_endpoints(auth_client, role, method, path):
    assert call(auth_client(role), method, path).status_code == 403


def _teaching(session, course, name):
    teacher = Teacher(name=name, identifier=name.lower().replace(" ", "-"))
    course.teachers.append(teacher)
    session.commit()
    return teacher


def test_teacher_only_sees_their_own_sessions(auth_client, session, course):
    own = _teaching(session, course, "Own Teacher")
    other = Teacher(name="Other Teacher", identifier="other-teacher")
    session.add(other)
    session.commit()
    director = auth_client("director", degree_ids=[course.degree_id])
    session.add(ScheduleSession(course_id=course.id, weekday=0,
                                start_time=time(9), end_time=time(10)))
    session.commit()
    director.post(f"/timetable/publish?degree_id={course.degree_id}")

    mine = auth_client("teacher", teacher=own).get("/timetable/sessions")
    theirs = auth_client("teacher", teacher=other).get("/timetable/sessions")

    assert mine.status_code == 200
    assert [item["course_id"] for item in mine.json()] == [course.id]
    assert theirs.status_code == 200
    assert theirs.json() == []


def test_teacher_cannot_ask_for_another_teachers_sessions(auth_client, session, course):
    own = _teaching(session, course, "Own Teacher")
    other = Teacher(name="Other Teacher", identifier="other-teacher")
    session.add(other)
    session.commit()

    response = auth_client("teacher", teacher=own).get(f"/timetable/sessions?teacher_id={other.id}")

    assert response.status_code == 403
    assert response.json()["detail"] == "Teachers can only see their own sessions."
