from datetime import time

import pytest

from app.models import AppUser, Degree

def session_payload(course_id, **overrides):
    return {
        "course_id": course_id,
        "room_id": None,
        "weekday": 2,
        "start_time": "09:00:00",
        "end_time": "11:00:00",
        **overrides,
    }

@pytest.fixture()
def director_timetable_client(director_client, session, course):
    director = session.query(AppUser).filter_by(role="director").one()
    director.degrees.append(session.get(Degree, course.degree_id))
    session.commit()
    return director_client

def test_list_courses(director_timetable_client, course):
    response = director_timetable_client.get("/courses")

    assert response.status_code == 200

    courses = response.json()
    assert len(courses) == 1

    listed_course = courses[0]
    assert listed_course["id"] == course.id
    assert listed_course["name"] == "Databases"
    assert listed_course["degree"] == "Computer Science"
    assert listed_course["weekly_hours"] == 4
    assert listed_course["enrolled_students"] == 80


def test_create_list_update_and_delete_session(director_timetable_client, course):
    room = director_timetable_client.post("/rooms", json={"code": "MT1", "capacity": 110}).json()

    created = director_timetable_client.post("/timetable/sessions", json=session_payload(course.id))
    assert created.status_code == 201
    session_id = created.json()["id"]
    assert director_timetable_client.get("/timetable/sessions").json() == [created.json()]

    updated = director_timetable_client.put(
        f"/timetable/sessions/{session_id}",
        json=session_payload(course.id, room_id=room["id"], weekday=4),
    )
    assert updated.status_code == 200
    assert updated.json()["room_id"] == room["id"]
    assert updated.json()["weekday"] == 4

    assert director_timetable_client.delete(f"/timetable/sessions/{session_id}").status_code == 204
    assert director_timetable_client.get("/timetable/sessions").json() == []


def test_session_end_must_follow_start(director_timetable_client, course):
    response = director_timetable_client.post(
        "/timetable/sessions",
        json=session_payload(course.id, start_time="11:00", end_time="09:00"),
    )

    assert response.status_code == 422


def test_session_requires_existing_course(director_client):
    response = director_client.post("/timetable/sessions", json=session_payload(999))

    assert response.status_code == 404
    assert response.json()["detail"] == "Course not found."


def test_missing_session_returns_404(director_timetable_client, course):
    response = director_timetable_client.put("/timetable/sessions/999", json=session_payload(course.id))

    assert response.status_code == 404
    assert director_timetable_client.delete("/timetable/sessions/999").status_code == 404
