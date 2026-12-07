from copy import deepcopy

import pytest
from sqlalchemy import select

from app import seed_api
from app.models import Course, CourseMeeting
from app.seed.seed_sample_data import validate


@pytest.fixture
def dataset():
    return {
        "degree": {"name": "Computer Science"},
        "years": [
            {"number": 1, "semesters": [1]}
        ],
        "rooms": [],
        "teachers": [
            {"name": "Test Teacher", "identifier": "T001"}
        ],
        "courses": [
            {
                "name": "Software Engineering",
                "year": 1,
                "semester": 1,
                "weekly_hours": 6,
                "enrolled_students": 30,
                "requires_lab": False,
                "teacher_ids": ["T001"],
                "meetings": [180, 180],
            }
        ],
    }


def test_valid_meeting_durations(dataset):
    validate(dataset)


@pytest.mark.parametrize(
    "meetings, weekly_hours",
    [
        ([120, 120, 120], 6),
        ([180, 180], 6),
        ([120, 180], 5),
    ],
)
def test_valid_meeting_combinations(dataset, meetings, weekly_hours):
    data = deepcopy(dataset)
    data["courses"][0]["meetings"] = meetings
    data["courses"][0]["weekly_hours"] = weekly_hours

    validate(data)


@pytest.mark.parametrize("duration", [0, -30, 100, 12.5, True, 60, 90])
def test_invalid_meeting_durations(dataset, duration):
    data = deepcopy(dataset)
    data["courses"][0]["meetings"] = [duration]

    with pytest.raises(ValueError):
        validate(data)


def test_meeting_durations_must_match_weekly_hours(dataset):
    dataset["courses"][0]["meetings"] = [120, 120]

    with pytest.raises(ValueError, match="weekly_hours"):
        validate(dataset)


@pytest.fixture
def seed_api_client(client, auth_client, session_factory, engine, monkeypatch):
    monkeypatch.setattr(seed_api, "SessionLocal", session_factory)
    monkeypatch.setattr(seed_api, "engine", engine)
    return auth_client("director")


def test_seed_preview_accepts_valid_meetings(seed_api_client, dataset):
    response = seed_api_client.post("/seed/validate", json=dataset)

    assert response.status_code == 200
    assert response.json()["valid"] is True


def test_seed_preview_rejects_invalid_meeting(seed_api_client, dataset):
    dataset["courses"][0]["meetings"] = [90]

    response = seed_api_client.post("/seed/validate", json=dataset)

    assert response.status_code == 422


def test_seed_import_rejects_invalid_meeting(seed_api_client, dataset):
    dataset["courses"][0]["meetings"] = [90]

    response = seed_api_client.post("/seed/import", json=dataset)

    assert response.status_code == 422


def test_seed_import_saves_course_meetings(
    seed_api_client, dataset, session_factory
):
    response = seed_api_client.post("/seed/import", json=dataset)

    assert response.status_code == 200

    with session_factory() as session:
        course = session.scalar(
            select(Course).where(Course.name == "Software Engineering")
        )
        assert course is not None

        meetings = session.scalars(
            select(CourseMeeting).where(CourseMeeting.course_id == course.id)
        ).all()

        assert sorted(meeting.duration_minutes for meeting in meetings) == [
            180,
            180,
        ]
