import json
from types import SimpleNamespace

import pytest

from app.engine.facts import session_lengths
from app.seed.seed_sample_data import DATA_DIR, validate


DATASET_FILES = sorted(DATA_DIR.glob("*.json"))


def test_all_seven_datasets_are_present():
    assert len(DATASET_FILES) == 7


@pytest.mark.parametrize("dataset_path", DATASET_FILES)
def test_dataset_passes_loader_validation(dataset_path):
    with dataset_path.open(encoding="utf-8") as file:
        data = json.load(file)

    validate(data)


@pytest.mark.parametrize("dataset_path", DATASET_FILES)
def test_every_semester_has_courses(dataset_path):
    if dataset_path.name == "ai_cs.json":
        pytest.skip("AI & CS is the reference sample dataset")
    with dataset_path.open(encoding="utf-8") as file:
        data = json.load(file)

    expected_slots = {
        (year["number"], semester)
        for year in data["years"]
        for semester in year["semesters"]
    }

    actual_slots = {
        (course["year"], course["semester"])
        for course in data["courses"]
    }

    assert expected_slots <= actual_slots


@pytest.mark.parametrize("dataset_path", DATASET_FILES)
def test_meeting_hours_match_weekly_hours(dataset_path):
    with dataset_path.open(encoding="utf-8") as file:
        data = json.load(file)

    for course in data["courses"]:
        duration = course["session_duration_minutes"]
        assert duration in (120, 180)

        adapted = SimpleNamespace(
            weekly_hours=course["weekly_hours"],
            session_duration_minutes=duration,
        )

        lengths = session_lengths(adapted, 30)

        assert lengths
        assert sum(lengths) * 30 == course["weekly_hours"] * 60
        assert all(0 < length * 30 <= duration for length in lengths)
        assert all(length * 30 in (120, 180) for length in lengths)



def test_shared_resources_and_room_eligibility():
    rooms = {}
    teachers = {}
    shared_teachers = set()
    datasets = []

    for path in DATASET_FILES:
        data = json.loads(path.read_text(encoding="utf-8"))
        datasets.append(data)

        for room in data["rooms"]:
            code = room["code"]

            if set(room) == {"code"}:
                assert code in rooms, f"Unresolved room: {code}"
            else:
                if code in rooms:
                    assert rooms[code] == room
                rooms[code] = room

        for teacher in data["teachers"]:
            identifier = teacher["identifier"]

            if identifier in teachers:
                assert teachers[identifier] == teacher["name"]
                shared_teachers.add(identifier)

            teachers[identifier] = teacher["name"]

    assert len(shared_teachers) >= 2

    for data in datasets:
        for course in data["courses"]:
            eligible = [
                room for room in rooms.values()
                if room["capacity"] >= course["enrolled_students"]
                and (
                    not course.get("requires_lab", False)
                    or room.get("is_lab", False)
                )
                and (
                    not course.get("requires_computers", False)
                    or room.get("has_computers", False)
                )
                and (
                    not course.get("requires_projector", False)
                    or room.get("has_projector", False)
                )
            ]

            assert eligible, f"No eligible room for {course['name']}"



def test_expanded_datasets_preview_and_import(
    auth_client, session_factory, engine, monkeypatch
):
    from sqlalchemy import func, select

    from app import seed_api
    from app.models import Course, Degree, Room, Teacher

    monkeypatch.setattr(seed_api, "SessionLocal", session_factory)
    monkeypatch.setattr(seed_api, "engine", engine)

    api = auth_client("director")

    for path in DATASET_FILES:
        data = json.loads(path.read_text(encoding="utf-8"))

        preview = api.post("/seed/validate", json=data)

        assert preview.status_code == 200, (
            path.name, preview.text
        )

        result = preview.json()

        assert result["valid"] is True
        assert result["room_conflicts"] == []

        expected_summary = {
            "degree": data["degree"]["name"],
            "years": len(data["years"]),
            "semesters": sum(
                len(year["semesters"]) for year in data["years"]
            ),
            "courses": len(data["courses"]),
            "teachers": len(data["teachers"]),
            "rooms": len(data["rooms"]),
        }

        assert result["summary"] == expected_summary

        imported = api.post("/seed/import", json=data)

        assert imported.status_code == 200, (
            path.name, imported.text
        )

        print(f"PASS: {path.name} preview and import")

    with session_factory() as session:
        for model, expected in (
            (Degree, 7),
            (Course, 127),
            (Teacher, 53),
            (Room, 20),
        ):
            actual = session.scalar(
                select(func.count()).select_from(model)
            )
            assert actual == expected

    visible_degrees = api.get("/degrees")
    assert visible_degrees.status_code == 200, visible_degrees.text
    assert {degree["name"] for degree in visible_degrees.json()} == {
        json.loads(path.read_text(encoding="utf-8"))["degree"]["name"]
        for path in DATASET_FILES
    }


def test_sync_links_existing_sample_degrees_only(
    auth_client, session_factory, engine, monkeypatch
):
    from app import seed_api
    from app.models import Degree

    monkeypatch.setattr(seed_api, "SessionLocal", session_factory)
    monkeypatch.setattr(seed_api, "engine", engine)
    sample_names = {
        "Artificial Intelligence and Computer Science",
        "Computer Engineering",
    }
    with session_factory() as session:
        session.add_all([
            Degree(name=name) for name in sample_names
        ] + [Degree(name="Private programme")])
        session.commit()

    api = auth_client("director")
    response = api.post("/seed/sync-sample-degrees")

    assert response.status_code == 200, response.text
    assert set(response.json()["degrees"]) == sample_names
    assert response.json()["synced"] == 2
    assert {degree["name"] for degree in api.get("/degrees").json()} == sample_names

    repeated = api.post("/seed/sync-sample-degrees")
    assert repeated.json()["synced"] == 0
