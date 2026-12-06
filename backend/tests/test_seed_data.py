import json

import pytest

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
        assert sum(course["meetings"]) == course["weekly_hours"] * 60
