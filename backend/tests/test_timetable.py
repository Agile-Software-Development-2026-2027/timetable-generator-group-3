from datetime import time

import pytest

from app.models import (
    AppUser,
    Course,
    Degree,
    Room,
    ScheduleSession,
    Semester,
    Teacher,
    TeacherAvailability,
    TeacherPreferences,
    Year,
)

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
    """KAN-60: a director who manages the degree of the `course` fixture."""
    director = session.get(AppUser, director_client.user_id)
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

    created = director_timetable_client.post(
        "/timetable/sessions",
        json=session_payload(course.id, room_id=room["id"]),
    )
    assert created.status_code == 200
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


def test_session_requires_existing_course(director_timetable_client):
    response = director_timetable_client.post("/timetable/sessions", json=session_payload(999))

    assert response.status_code == 404
    assert response.json()["detail"] == "Course not found."


def test_missing_session_returns_404(director_timetable_client, course):
    response = director_timetable_client.put("/timetable/sessions/999", json=session_payload(course.id))

    assert response.status_code == 404
    assert director_timetable_client.delete("/timetable/sessions/999").status_code == 404

def test_session_exposes_teacher_ids(director_timetable_client, course):
    teachers = []

    for identifier in ("KAN21-T1", "KAN21-T2"):
        response = director_timetable_client.post(
            "/teachers",
            json={
                "name": "Same Teacher Name",
                "identifier": identifier,
                "course_ids": [course.id],
            },
        )

        assert response.status_code == 201
        teachers.append(response.json()["id"])

    room = director_timetable_client.post(
        "/rooms", json={"code": "KAN61-ROOM", "capacity": 110}
    ).json()

    created = director_timetable_client.post(
        "/timetable/sessions",
        json=session_payload(course.id, room_id=room["id"]),
    )

    assert created.status_code == 200
    assert created.json()["teacher_ids"] == sorted(teachers)

    response = director_timetable_client.get("/timetable/sessions")

    assert response.status_code == 200

    record = next(
        item for item in response.json()
        if item["id"] == created.json()["id"]
    )

    assert record["teacher_ids"] == sorted(teachers)
    assert record["teacher_names"] == [
        "Same Teacher Name",
        "Same Teacher Name",
    ]


def test_session_without_teachers_returns_empty_teacher_ids(director_timetable_client, course):
    response = director_timetable_client.put(
        f"/courses/{course.id}/teachers",
        json={"teacher_ids": []},
    )

    assert response.status_code == 200

    room = director_timetable_client.post(
        "/rooms", json={"code": "KAN61-ROOM", "capacity": 110}
    ).json()

    created = director_timetable_client.post(
        "/timetable/sessions",
        json=session_payload(course.id, room_id=room["id"]),
    )

    assert created.status_code == 200
    assert created.json()["teacher_ids"] == []
    assert created.json()["teacher_names"] == []



# KAN-61: manual draft session hard-constraint validation.


@pytest.fixture
def manual_session_context(session, course):
    room = Room(
        code="KAN61-MT1",
        capacity=120,
        is_lab=True,
        has_projector=True,
    )
    other_room = Room(
        code="KAN61-MT2",
        capacity=120,
        is_lab=True,
        has_projector=True,
    )
    teacher = Teacher(
        name="KAN61 Teacher",
        identifier="KAN61-T1",
    )

    course.teachers.append(teacher)

    session.add_all([room, other_room, teacher])
    session.commit()

    return course, room, other_room, teacher


def manual_payload(course, room, **overrides):
    return session_payload(
        course.id,
        room_id=room.id,
        weekday=0,
        start_time="09:00:00",
        end_time="10:00:00",
        **overrides,
    )


def add_conflicting_course(session, course, same_group=False):
    if same_group:
        degree_id = course.degree_id
        year_id = course.year_id
        semester_id = course.semester_id
    else:
        semester = Semester(number=1)
        year = Year(number=1, semesters=[semester])
        degree = Degree(name="KAN61 Other Degree", years=[year])

        session.add(degree)
        session.flush()

        degree_id = degree.id
        year_id = year.id
        semester_id = semester.id

    other = Course(
        name="KAN61 Conflicting Course",
        degree_id=degree_id,
        year_id=year_id,
        semester_id=semester_id,
        weekly_hours=2,
        enrolled_students=30,
    )
    session.add(other)
    session.flush()
    return other


@pytest.mark.parametrize("method", ["POST", "PUT"])
@pytest.mark.parametrize(
    ("constraint", "expected_message"),
    [
        ("capacity", "capacity"),
        ("lab", "laboratory"),
        ("projector", "projector"),
        ("computers", "requires computers"),
        ("room_overlap", "already used"),
        ("teacher_overlap", "already teaching"),
        ("group_overlap", "student group"),
        ("unavailability", "unavailable"),
        ("buffer", "room-transition buffer"),
        ("working_day", "configured working"),
        ("working_hours", "configured working"),
        ("slot_alignment", "slot boundaries"),
        ("missing_room", "room must be assigned"),
        ("workload", "maximum daily"),
    ],
)
def test_manual_session_rejects_hard_constraint(
    director_timetable_client,
    session,
    manual_session_context,
    method,
    constraint,
    expected_message,
):
    course, room, other_room, teacher = manual_session_context

    original = None
    original_id = None

    if method == "PUT":
        original = ScheduleSession(
            course_id=course.id,
            room_id=room.id,
            weekday=2,
            start_time=time(9),
            end_time=time(10),
        )
        session.add(original)
        session.flush()
        original_id = original.id

    payload = manual_payload(course, room)

    if constraint == "capacity":
        room.capacity = 20

    elif constraint == "lab":
        course.requires_lab = True
        room.is_lab = False

    elif constraint == "projector":
        course.requires_projector = True
        room.has_projector = False

    elif constraint == "computers":
        course.requires_computers = True
        room.has_computers = False

    elif constraint == "missing_room":
        payload["room_id"] = None

    elif constraint == "working_day":
        payload["weekday"] = 6

    elif constraint == "working_hours":
        payload["start_time"] = "08:00:00"
        payload["end_time"] = "09:00:00"

    elif constraint == "slot_alignment":
        payload["start_time"] = "09:10:00"

    elif constraint == "unavailability":
        session.add(
            TeacherAvailability(
                teacher_id=teacher.id,
                weekday=0,
                start_time=time(9),
                end_time=time(10),
                availability_type="unavailable",
            )
        )

    elif constraint == "workload":
        session.add(
            TeacherPreferences(
                teacher_id=teacher.id,
                max_hours_per_day=1,
            )
        )
        payload["end_time"] = "11:00:00"

    else:
        same_group = constraint in ("group_overlap", "buffer")

        other_course = add_conflicting_course(
            session, course, same_group=same_group
        )

        if constraint == "teacher_overlap":
            other_course.teachers.append(teacher)

        conflicting_room = (
            room if constraint == "room_overlap" else other_room
        )

        session.add(
            ScheduleSession(
                course_id=other_course.id,
                room_id=conflicting_room.id,
                weekday=0,
                start_time=time(9),
                end_time=time(10),
            )
        )

        if constraint == "buffer":
            payload["start_time"] = "10:00:00"
            payload["end_time"] = "11:00:00"

    session.commit()

    before = director_timetable_client.get("/timetable/sessions").json()

    if method == "POST":
        response = director_timetable_client.post(
            "/timetable/sessions", json=payload
        )
    else:
        response = director_timetable_client.put(
            f"/timetable/sessions/{original_id}",
            json=payload,
        )

    assert response.status_code == 409, response.text

    conflicts = response.json()["detail"]

    assert isinstance(conflicts, list)
    assert conflicts
    assert all(isinstance(item, str) for item in conflicts)
    assert any(
        expected_message.lower() in message.lower()
        for message in conflicts
    ), conflicts

    # A rejected creation must not insert a row.
    # A rejected update must preserve the original row.
    assert director_timetable_client.get("/timetable/sessions").json() == before


def test_manual_session_valid_creation_and_move(
    director_timetable_client, manual_session_context
):
    course, room, other_room, teacher = manual_session_context

    payload = manual_payload(course, room)

    created = director_timetable_client.post(
        "/timetable/sessions", json=payload
    )

    assert created.status_code == 200, created.text

    session_id = created.json()["id"]

    # Saving the same session must not conflict with itself.
    unchanged = director_timetable_client.put(
        f"/timetable/sessions/{session_id}",
        json=payload,
    )

    assert unchanged.status_code == 200, unchanged.text

    payload.update(
        weekday=1,
        room_id=other_room.id,
        start_time="11:00:00",
        end_time="12:00:00",
    )

    moved = director_timetable_client.put(
        f"/timetable/sessions/{session_id}",
        json=payload,
    )

    assert moved.status_code == 200, moved.text
    assert moved.json()["id"] == session_id
    assert moved.json()["weekday"] == 1
    assert moved.json()["room_id"] == other_room.id
    assert moved.json()["start_time"] == "11:00:00"

    assert director_timetable_client.get("/timetable/sessions").json() == [moved.json()]



@pytest.mark.parametrize("method", ["POST", "PUT"])
def test_manual_session_rejects_lunch_break(
    director_timetable_client, manual_session_context, method
):
    course, room, _, _ = manual_session_context

    configured = director_timetable_client.put(
        "/slot-config",
        json={
            "working_days": [0, 1, 2, 3, 4],
            "start_time": "09:00",
            "end_time": "18:00",
            "block_minutes": 30,
            "break_start": "12:00",
            "break_end": "13:00",
        },
    )
    assert configured.status_code == 200, configured.text

    payload = manual_payload(course, room)

    if method == "PUT":
        created = director_timetable_client.post(
            "/timetable/sessions", json=payload
        )
        assert created.status_code == 200, created.text
        session_id = created.json()["id"]

    before = director_timetable_client.get("/timetable/sessions").json()

    payload.update(
        start_time="11:30:00",
        end_time="13:30:00",
    )

    if method == "POST":
        response = director_timetable_client.post(
            "/timetable/sessions", json=payload
        )
    else:
        response = director_timetable_client.put(
            f"/timetable/sessions/{session_id}",
            json=payload,
        )

    assert response.status_code == 409, response.text
    assert any(
        "break" in conflict.lower()
        for conflict in response.json()["detail"]
    )
    assert director_timetable_client.get("/timetable/sessions").json() == before


def test_manual_session_returns_multiple_conflicts(
    director_timetable_client, session, manual_session_context
):
    course, room, _, teacher = manual_session_context

    course.requires_lab = True
    course.requires_projector = True

    room.capacity = 20
    room.is_lab = False
    room.has_projector = False

    session.add(
        TeacherAvailability(
            teacher_id=teacher.id,
            weekday=0,
            start_time=time(9),
            end_time=time(10),
            availability_type="unavailable",
        )
    )
    session.commit()

    response = director_timetable_client.post(
        "/timetable/sessions",
        json=manual_payload(course, room),
    )

    assert response.status_code == 409, response.text

    conflicts = response.json()["detail"]

    for expected in (
        "capacity",
        "laboratory",
        "projector",
        "unavailable",
    ):
        assert any(
            expected in conflict.lower()
            for conflict in conflicts
        ), conflicts

    assert len(conflicts) == len(set(conflicts))
    assert director_timetable_client.get("/timetable/sessions").json() == []


def test_manual_session_allows_valid_room_transition(
    director_timetable_client, manual_session_context
):
    course, room, other_room, _ = manual_session_context

    first = director_timetable_client.post(
        "/timetable/sessions",
        json=manual_payload(course, room),
    )
    assert first.status_code == 200, first.text

    payload = manual_payload(course, other_room)
    payload.update(
        start_time="10:30:00",
        end_time="11:30:00",
    )

    second = director_timetable_client.post(
        "/timetable/sessions", json=payload
    )

    assert second.status_code == 200, second.text
    assert len(director_timetable_client.get("/timetable/sessions").json()) == 2


def test_manual_session_rejects_same_course_overlap(
    director_timetable_client, manual_session_context
):
    course, room, other_room, _ = manual_session_context

    first = director_timetable_client.post(
        "/timetable/sessions",
        json=manual_payload(course, room),
    )
    assert first.status_code == 200, first.text

    response = director_timetable_client.post(
        "/timetable/sessions",
        json=manual_payload(course, other_room),
    )

    assert response.status_code == 409, response.text

    assert any(
        "student group" in conflict.lower()
        for conflict in response.json()["detail"]
    )

    assert director_timetable_client.get("/timetable/sessions").json() == [
        first.json()
    ]


def test_manual_move_preserves_published_snapshot(
    director_timetable_client, manual_session_context
):
    course, room, other_room, _ = manual_session_context

    payload = manual_payload(course, room)

    created = director_timetable_client.post(
        "/timetable/sessions", json=payload
    )
    assert created.status_code == 200, created.text

    session_id = created.json()["id"]
    degree_id = course.degree_id

    published = director_timetable_client.post(
        f"/timetable/publish?degree_id={degree_id}"
    )
    assert published.status_code == 200, published.text

    published_path = (
        f"/timetable/sessions?degree_id={degree_id}"
        "&version=published"
    )

    snapshot = director_timetable_client.get(published_path).json()
    assert len(snapshot) == 1

    payload.update(
        room_id=other_room.id,
        weekday=1,
        start_time="11:00:00",
        end_time="12:00:00",
    )

    moved = director_timetable_client.put(
        f"/timetable/sessions/{session_id}",
        json=payload,
    )

    assert moved.status_code == 200, moved.text
    assert moved.json()["weekday"] == 1
    assert moved.json()["room_id"] == other_room.id

    # Manual edits must change only the draft timetable.
    assert director_timetable_client.get(published_path).json() == snapshot

    draft = director_timetable_client.get(
        f"/timetable/sessions?degree_id={degree_id}"
        "&version=draft"
    ).json()

    assert draft == [moved.json()]

    publication = director_timetable_client.get(
        f"/timetable/publication?degree_id={degree_id}"
    )

    assert publication.status_code == 200
    assert publication.json()["has_unpublished_changes"] is True


# KAN-70: only directors write the timetable.
@pytest.mark.parametrize("role", ["teacher", "student"])
def test_only_directors_can_write_timetable(auth_client, course, role):
    api = auth_client(role)

    payload = session_payload(course.id)

    assert api.post("/timetable/sessions", json=payload).status_code == 403
    assert api.put("/timetable/sessions/999", json=payload).status_code == 403
    assert api.delete("/timetable/sessions/999").status_code == 403
    assert api.delete(
        f"/timetable/sessions?degree_id={course.degree_id}"
    ).status_code == 403


def test_students_must_use_personal_timetable(auth_client):
    api = auth_client("student")

    response = api.get("/timetable/sessions")

    assert response.status_code == 403
    assert response.json()["detail"] == (
        "Students must use /students/me/timetable."
    )


def test_timetable_writes_require_authentication(client, course):
    payload = session_payload(course.id)

    assert client.post("/timetable/sessions", json=payload).status_code == 401
    assert client.put("/timetable/sessions/999", json=payload).status_code == 401
    assert client.delete("/timetable/sessions/999").status_code == 401
    assert client.delete(
        f"/timetable/sessions?degree_id={course.degree_id}"
    ).status_code == 401
