"""KAN-66: every publication is kept, can be compared, and restored into the draft."""
from datetime import time

import pytest
from sqlalchemy import select

from app.models import (
    Course, Degree, PublishedSession, Room, ScheduleSession, Semester, TimetableVersion, Year,
)
from app.timetable_versions import compare_snapshots


@pytest.fixture()
def room(session):
    record = Room(code="MT1", capacity=100)
    session.add(record)
    session.commit()
    return record


@pytest.fixture()
def director(auth_client, course):
    return auth_client("director", degree_ids=[course.degree_id])


def draft(session, course, *slots, room=None):
    """Replace the degree's draft with sessions at (weekday, hour) of one hour each."""
    session.query(ScheduleSession).delete()
    session.add_all(ScheduleSession(
        course_id=course.id, room_id=room.id if room else None, weekday=weekday,
        start_time=time(hour), end_time=time(hour + 1),
    ) for weekday, hour in slots)
    session.commit()


def publish(api, course):
    response = api.post(f"/timetable/publish?degree_id={course.degree_id}")
    assert response.status_code == 200, response.text


def versions(api, course):
    response = api.get(f"/timetable/versions?degree_id={course.degree_id}")
    assert response.status_code == 200, response.text
    return response.json()


def test_publishing_stores_a_version_with_a_snapshot(session, course, room, director):
    draft(session, course, (0, 9), (2, 11), room=room)
    publish(director, course)

    [version] = versions(director, course)
    assert version["session_count"] == 2
    assert version["label"] is None
    assert version["published_by"] == str(director.user_id)

    snapshot = director.get(f"/timetable/versions/{version['id']}").json()["sessions"]
    assert snapshot[0] == {"course_id": course.id, "course_name": "Databases", "room_id": room.id,
                           "room_code": "MT1", "weekday": 0, "start_time": "09:00:00",
                           "end_time": "10:00:00"}


def test_versions_are_listed_newest_first(session, course, director):
    draft(session, course, (0, 9))
    publish(director, course)
    draft(session, course, (0, 9), (1, 9))
    publish(director, course)

    assert [item["session_count"] for item in versions(director, course)] == [2, 1]


def test_a_version_can_be_labelled_and_unlabelled(session, course, director):
    draft(session, course, (0, 9))
    publish(director, course)
    [version] = versions(director, course)
    path = f"/timetable/versions/{version['id']}"

    assert director.patch(path, json={"label": "  Before exams  "}).json()["label"] == "Before exams"
    assert director.patch(path, json={"label": "   "}).json()["label"] is None
    assert director.patch(path, json={"label": "x" * 256}).status_code == 422


def test_restore_puts_the_snapshot_in_the_draft_only(session, course, room, director):
    draft(session, course, (0, 9), room=room)
    publish(director, course)
    [first] = versions(director, course)
    draft(session, course, (3, 14), (4, 15))
    publish(director, course)

    response = director.post(f"/timetable/versions/{first['id']}/restore")

    assert response.status_code == 200, response.text
    assert response.json()["restored"] == 1
    assert response.json()["skipped"] == 0
    rows = session.scalars(select(ScheduleSession)).all()
    assert [(row.weekday, row.start_time, row.room_id) for row in rows] == [(0, time(9), room.id)]
    # The published timetable is still the second version until the director publishes again.
    published = session.scalars(select(PublishedSession).order_by(PublishedSession.weekday)).all()
    assert [(row.weekday, row.start_time) for row in published] == [(3, time(14)), (4, time(15))]
    assert director.get(f"/timetable/publication?degree_id={course.degree_id}").json()[
        "has_unpublished_changes"] is True
    assert len(versions(director, course)) == 2


def test_restore_skips_deleted_courses_and_drops_deleted_rooms(session, course, room, director):
    other = Course(name="Networks", degree_id=course.degree_id, year_id=course.year_id,
                   semester_id=course.semester_id, weekly_hours=2, enrolled_students=10)
    session.add(other)
    session.commit()
    session.add(ScheduleSession(course_id=other.id, weekday=1, start_time=time(9), end_time=time(10)))
    draft_rows = [ScheduleSession(course_id=course.id, room_id=room.id, weekday=0,
                                  start_time=time(9), end_time=time(10))]
    session.add_all(draft_rows)
    session.commit()
    publish(director, course)
    [version] = versions(director, course)
    session.delete(session.get(Course, other.id))
    session.delete(session.get(Room, room.id))
    session.commit()

    response = director.post(f"/timetable/versions/{version['id']}/restore")

    assert (response.json()["restored"], response.json()["skipped"]) == (1, 1)
    [row] = session.scalars(select(ScheduleSession)).all()
    assert (row.course_id, row.room_id) == (course.id, None)
    # The session lost its room, so the director is told before publishing again.
    [conflict] = response.json()["conflicts"]
    assert conflict["course_name"] == "Databases"
    assert "A room must be assigned to the session." in conflict["messages"]


def test_compare_lists_added_removed_and_moved_sessions(session, course, director):
    other = Course(name="Networks", degree_id=course.degree_id, year_id=course.year_id,
                   semester_id=course.semester_id, weekly_hours=2, enrolled_students=10)
    session.add(other)
    session.commit()
    draft(session, course, (0, 9), (1, 9))
    publish(director, course)
    # Databases on Tuesday moves to Thursday; Networks is new.
    draft(session, course, (0, 9), (3, 9))
    session.add(ScheduleSession(course_id=other.id, weekday=2, start_time=time(9), end_time=time(10)))
    session.commit()
    publish(director, course)
    new, old = versions(director, course)

    response = director.get(f"/timetable/versions/compare?a={old['id']}&b={new['id']}")

    assert response.status_code == 200, response.text
    body = response.json()
    assert body["unchanged"] == 1
    assert [item["course_name"] for item in body["added"]] == ["Networks"]
    assert body["removed"] == []
    [moved] = body["moved"]
    assert (moved["before"]["weekday"], moved["after"]["weekday"]) == (1, 3)


def test_compare_snapshots_keeps_duplicates_apart():
    slot = {"course_id": 1, "room_id": None, "weekday": 0, "start_time": "09:00:00",
            "end_time": "10:00:00", "course_name": "A", "room_code": None}

    added, removed, moved, unchanged = compare_snapshots([slot], [slot, dict(slot)])

    assert (len(added), removed, moved, unchanged) == (1, [], [], 1)


def test_compare_rejects_versions_of_different_degrees(session, course, director, auth_client):
    other_degree = Degree(name="Mathematics", years=[Year(number=1, semesters=[Semester(number=1)])])
    session.add(other_degree)
    session.commit()
    user_id = director.user_id
    first = TimetableVersion(degree_id=course.degree_id, published_by=user_id, sessions=[])
    second = TimetableVersion(degree_id=other_degree.id, published_by=user_id, sessions=[])
    session.add_all([first, second])
    session.commit()
    both = auth_client("director", degree_ids=[course.degree_id, other_degree.id])

    response = both.get(f"/timetable/versions/compare?a={first.id}&b={second.id}")

    assert response.status_code == 400


def test_versions_are_director_only_and_scoped_to_their_degrees(
    session, course, director, auth_client, client,
):
    draft(session, course, (0, 9))
    publish(director, course)
    [version] = versions(director, course)
    paths = [
        ("get", f"/timetable/versions?degree_id={course.degree_id}"),
        ("get", f"/timetable/versions/{version['id']}"),
        ("patch", f"/timetable/versions/{version['id']}"),
        ("post", f"/timetable/versions/{version['id']}/restore"),
        ("get", f"/timetable/versions/compare?a={version['id']}&b={version['id']}"),
    ]
    outsider = auth_client("director")

    for method, path in paths:
        kwargs = {"json": {"label": "x"}} if method == "patch" else {}
        assert getattr(client, method)(path, **kwargs).status_code == 401, path
        assert getattr(auth_client("teacher"), method)(path, **kwargs).status_code == 403, path
        assert getattr(auth_client("student"), method)(path, **kwargs).status_code == 403, path
        assert getattr(outsider, method)(path, **kwargs).status_code == 403, path


def test_unknown_version_and_degree_are_404(director):
    assert director.get("/timetable/versions/999").status_code == 404
    assert director.post("/timetable/versions/999/restore").status_code == 404
    assert director.get("/timetable/versions?degree_id=999").status_code == 404


def other_degree_course(session, name="Physics"):
    degree = Degree(name=name, years=[Year(number=1, semesters=[Semester(number=1)])])
    session.add(degree)
    session.flush()
    year = degree.years[0]
    other = Course(name="Mechanics", degree_id=degree.id, year_id=year.id,
                   semester_id=year.semesters[0].id, weekly_hours=2, enrolled_students=10)
    session.add(other)
    session.commit()
    return other


def test_restore_reports_a_room_now_used_by_another_degree(session, course, room, director):
    draft(session, course, (0, 9), room=room)
    publish(director, course)
    [version] = versions(director, course)
    # Since that publication, another degree has put a class in the same room and hour.
    other = other_degree_course(session)
    session.add(ScheduleSession(course_id=other.id, room_id=room.id, weekday=0,
                                start_time=time(9), end_time=time(10)))
    session.commit()

    response = director.post(f"/timetable/versions/{version['id']}/restore")

    assert response.status_code == 200, response.text
    [conflict] = response.json()["conflicts"]
    assert (conflict["weekday"], conflict["start_time"]) == (0, "09:00:00")
    assert any("Room MT1 is already used by Mechanics" in message for message in conflict["messages"])
    # The other degree's draft is still there, untouched.
    assert session.scalars(select(ScheduleSession).where(ScheduleSession.course_id == other.id)).one()


def test_restore_without_changes_reports_no_conflicts(session, course, room, director):
    draft(session, course, (0, 9), (2, 11), room=room)
    publish(director, course)
    [version] = versions(director, course)

    response = director.post(f"/timetable/versions/{version['id']}/restore")

    assert response.json() == {"restored": 2, "skipped": 0, "conflicts": []}


def test_restore_failure_keeps_the_current_draft(session, course, room, director, monkeypatch):
    draft(session, course, (0, 9), room=room)
    publish(director, course)
    [version] = versions(director, course)
    draft(session, course, (4, 15), room=room)

    def broken(*args, **kwargs):
        raise RuntimeError("validation failed")

    monkeypatch.setattr("app.timetable_versions.restore_conflicts", broken)
    with pytest.raises(RuntimeError):
        director.post(f"/timetable/versions/{version['id']}/restore")

    session.expire_all()
    rows = session.scalars(select(ScheduleSession)).all()
    assert [(row.weekday, row.start_time) for row in rows] == [(4, time(15))]


def test_compare_pairs_several_changes_of_one_course():
    def slot(weekday, hour):
        return {"course_id": 1, "course_name": "Databases", "room_id": None, "room_code": None,
                "weekday": weekday, "start_time": f"{hour:02d}:00:00", "end_time": f"{hour + 1:02d}:00:00"}

    # Monday stays; Tuesday and Wednesday move to Thursday and Friday; Saturday is dropped.
    before = [slot(0, 9), slot(1, 9), slot(2, 9), slot(5, 9)]
    after = [slot(0, 9), slot(3, 9), slot(4, 9)]

    added, removed, moved, unchanged = compare_snapshots(before, after)

    assert unchanged == 1
    assert added == []
    assert [(item["before"]["weekday"], item["after"]["weekday"]) for item in moved] == [(1, 3), (2, 4)]
    assert [item["weekday"] for item in removed] == [5]


def test_compare_counts_a_new_extra_session_of_a_course_as_added():
    def slot(weekday):
        return {"course_id": 1, "course_name": "Databases", "room_id": None, "room_code": None,
                "weekday": weekday, "start_time": "09:00:00", "end_time": "10:00:00"}

    added, removed, moved, unchanged = compare_snapshots([slot(0)], [slot(0), slot(2)])

    assert ([item["weekday"] for item in added], removed, moved, unchanged) == ([2], [], [], 1)
