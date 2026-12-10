"""KAN-73: availability submission window and submission status."""
from datetime import UTC, datetime, timedelta

import pytest

from app.models import AvailabilityWindow, Teacher

NOW = datetime.now(UTC)
OPEN = {"opens_at": (NOW - timedelta(days=1)).isoformat(), "closes_at": (NOW + timedelta(days=6)).isoformat()}
CLOSED = {"opens_at": (NOW - timedelta(days=9)).isoformat(), "closes_at": (NOW - timedelta(days=2)).isoformat()}


@pytest.fixture()
def teachers(session, course):
    """Two teachers of the course's degree, and one teaching elsewhere."""
    ada, alan = Teacher(name="Ada Lovelace", identifier="T1"), Teacher(name="Alan Turing", identifier="T2")
    course.teachers = [ada, alan]
    session.add(Teacher(name="Grace Hopper", identifier="T3"))
    session.commit()
    return ada, alan


@pytest.fixture()
def director(auth_client, course):
    return auth_client("director", degree_ids=[course.degree_id])


def set_window(api, course, window):
    return api.put(f"/availability/window?degree_id={course.degree_id}", json=window)


def status(api, course):
    return api.get(f"/availability/status?degree_id={course.degree_id}").json()


# --- Window -------------------------------------------------------------------


def test_a_director_opens_and_changes_the_window(director, course):
    response = set_window(director, course, OPEN)

    assert response.status_code == 200
    assert response.json()["is_open"] is True
    assert set_window(director, course, CLOSED).json()["is_open"] is False


@pytest.mark.parametrize("window", [
    {"opens_at": "2026-12-10T09:00:00Z", "closes_at": "2026-12-10T09:00:00Z"},
    {"opens_at": "2026-12-10T09:00:00Z", "closes_at": "2026-12-01T09:00:00Z"},
])
def test_the_window_must_close_after_it_opens(director, course, window):
    assert set_window(director, course, window).status_code == 422


def test_only_the_degrees_directors_set_the_window(auth_client, course, teachers):
    assert set_window(auth_client("teacher", teacher=teachers[0]), course, OPEN).status_code == 403
    assert set_window(auth_client("director"), course, OPEN).status_code == 403
    assert auth_client("director").put("/availability/window?degree_id=999", json=OPEN).status_code == 404


# --- Submit -------------------------------------------------------------------


def test_a_teacher_submits_inside_the_window_and_can_submit_again(director, auth_client, course, teachers):
    set_window(director, course, OPEN)
    api = auth_client("teacher", teacher=teachers[0])

    first = api.post(f"/teachers/{teachers[0].id}/availability/submit")
    again = api.post(f"/teachers/{teachers[0].id}/availability/submit")

    assert first.status_code == 200 and again.status_code == 200
    assert first.json()["submitted_at"] is not None
    assert again.json()["submitted_at"] >= first.json()["submitted_at"]


@pytest.mark.parametrize("window", [CLOSED, None])
def test_submitting_outside_the_window_is_refused(director, auth_client, course, teachers, window):
    if window:
        set_window(director, course, window)
    api = auth_client("teacher", teacher=teachers[0])

    response = api.post(f"/teachers/{teachers[0].id}/availability/submit")

    assert response.status_code == 403
    assert response.json()["detail"] == "The availability window is closed."


def test_only_the_teacher_submits_their_own_availability(director, auth_client, course, teachers):
    set_window(director, course, OPEN)

    assert director.post(f"/teachers/{teachers[0].id}/availability/submit").status_code == 403
    other = auth_client("teacher", teacher=teachers[1])
    assert other.post(f"/teachers/{teachers[0].id}/availability/submit").status_code == 403


# --- Status -------------------------------------------------------------------


def test_status_counts_submitted_and_pending_teachers(director, auth_client, course, teachers):
    set_window(director, course, OPEN)
    auth_client("teacher", teacher=teachers[0]).post(f"/teachers/{teachers[0].id}/availability/submit")

    body = status(director, course)

    assert (body["submitted"], body["total"]) == (1, 2)
    assert body["window"]["is_open"] is True
    assert [(t["name"], t["status"]) for t in body["teachers"]] == [
        ("Ada Lovelace", "submitted"), ("Alan Turing", "pending"),
    ]
    assert body["teachers"][0]["submitted_at"] is not None
    assert body["teachers"][1]["submitted_at"] is None


def test_a_submission_from_an_earlier_window_does_not_count(director, session, course, teachers):
    teachers[0].availability_submitted_at = NOW - timedelta(days=30)
    session.commit()
    set_window(director, course, OPEN)

    assert status(director, course)["submitted"] == 0


def test_status_without_a_window(director, course, teachers):
    body = status(director, course)

    assert body["window"] is None
    assert (body["submitted"], body["total"]) == (0, 2)


def test_status_is_for_the_degrees_directors(auth_client, course, teachers):
    url = f"/availability/status?degree_id={course.degree_id}"
    assert auth_client("teacher", teacher=teachers[0]).get(url).status_code == 403
    assert auth_client("director").get(url).status_code == 403


# --- Editing while the window is closed (KAN-57, KAN-72) ----------------------


@pytest.mark.parametrize(("path", "body"), [("availability", []), ("preferences", {})])
def test_teachers_are_blocked_while_the_window_is_closed(director, auth_client, course, teachers, path, body):
    api = auth_client("teacher", teacher=teachers[0])
    url = f"/teachers/{teachers[0].id}/{path}"

    assert api.put(url, json=body).status_code == 200  # no window yet: allowed, as before KAN-73
    set_window(director, course, CLOSED)
    closed = api.put(url, json=body)
    assert closed.status_code == 403
    assert closed.json()["detail"] == "The availability window is closed."
    set_window(director, course, OPEN)
    assert api.put(url, json=body).status_code == 200


@pytest.mark.parametrize(("path", "body"), [("availability", []), ("preferences", {})])
def test_directors_are_never_blocked(director, course, teachers, path, body):
    set_window(director, course, CLOSED)

    assert director.put(f"/teachers/{teachers[0].id}/{path}", json=body).status_code == 200


# --- Teacher banner -----------------------------------------------------------


def test_a_teacher_reads_their_deadline_and_submission(director, auth_client, course, teachers):
    api = auth_client("teacher", teacher=teachers[0])
    url = f"/teachers/{teachers[0].id}/availability/window"

    assert api.get(url).json() == {"is_open": False, "state": "none", "opens_at": None, "closes_at": None,
                                   "submitted_at": None}
    set_window(director, course, OPEN)
    api.post(f"/teachers/{teachers[0].id}/availability/submit")
    body = api.get(url).json()
    assert body["is_open"] is True
    assert body["closes_at"].startswith((NOW + timedelta(days=6)).date().isoformat())
    assert body["submitted_at"] is not None
    assert auth_client("teacher", teacher=teachers[1]).get(url).status_code == 403


# --- Preflight (KAN-67) -------------------------------------------------------


def test_preflight_warns_about_pending_teachers(director, auth_client, session, course, teachers):
    url = f"/timetable/preflight?degree_id={course.degree_id}"
    kinds = lambda: [w["type"] for w in director.get(url).json()["warnings"]]  # noqa: E731

    assert "availability_pending" not in kinds()  # no window: nothing to track
    set_window(director, course, OPEN)
    auth_client("teacher", teacher=teachers[0]).post(f"/teachers/{teachers[0].id}/availability/submit")
    warning = next(w for w in director.get(url).json()["warnings"] if w["type"] == "availability_pending")
    assert warning == {"type": "availability_pending", "severity": "warning",
                       "message": "1 teacher has not submitted their availability."}

    session.get(AvailabilityWindow, course.degree_id).opens_at = NOW + timedelta(days=1)
    session.get(AvailabilityWindow, course.degree_id).closes_at = NOW + timedelta(days=5)
    session.commit()
    assert "2 teachers have not submitted their availability." in [
        w["message"] for w in director.get(url).json()["warnings"]]


# --- Window state from the server's clock --------------------------------------

UPCOMING = {"opens_at": (NOW + timedelta(days=2)).isoformat(), "closes_at": (NOW + timedelta(days=9)).isoformat()}


@pytest.mark.parametrize(("window", "state"), [(UPCOMING, "upcoming"), (OPEN, "open"), (CLOSED, "closed")])
def test_the_api_returns_the_window_state(director, auth_client, course, teachers, window, state):
    set_window(director, course, window)

    assert status(director, course)["window"]["state"] == state
    teacher_view = auth_client("teacher", teacher=teachers[0]).get(
        f"/teachers/{teachers[0].id}/availability/window").json()
    assert (teacher_view["state"], teacher_view["is_open"]) == (state, state == "open")


def test_a_teacher_sees_the_next_window_before_an_old_closed_one(session, director, auth_client, course, teachers):
    from app.models import Course, Degree, Semester, Year

    other = Degree(name="Mathematics", years=[Year(number=1, semesters=[Semester(number=1)])])
    session.add(other)
    session.flush()
    semester = other.years[0].semesters[0]
    session.add(Course(name="Algebra", degree_id=other.id, year_id=semester.year_id, semester_id=semester.id,
                       weekly_hours=2, enrolled_students=30, teachers=[teachers[0]]))
    session.commit()
    set_window(director, course, CLOSED)
    other_director = auth_client("director", degree_ids=[other.id])
    other_director.put(f"/availability/window?degree_id={other.id}", json=UPCOMING)

    view = auth_client("teacher", teacher=teachers[0]).get(f"/teachers/{teachers[0].id}/availability/window").json()

    assert view["state"] == "upcoming"
