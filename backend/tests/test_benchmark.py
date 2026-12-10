"""KAN-80 benchmark and performance instrumentation tests."""

import json

import pytest
from sqlalchemy import select

from app.engine import benchmark
from app.engine.engine import SolveMetrics, solve
from app.engine.facts import build_problem
from app.models import Degree, ScheduleSession
from app.seed.seed_sample_data import load_dataset, validate


def small_dataset(name="Benchmark Degree"):
    return {
        "degree": {"name": name},
        "years": [{"number": 1, "semesters": [1]}],
        "rooms": [
            {
                "code": "BENCH-ROOM",
                "capacity": 30,
                "is_lab": False,
                "has_computers": False,
                "has_projector": True,
            }
        ],
        "teachers": [
            {
                "name": "Benchmark Teacher",
                "identifier": "BENCH-TEACHER",
            }
        ],
        "courses": [
            {
                "name": "Benchmark Course",
                "year": 1,
                "semester": 1,
                "weekly_hours": 1,
                "session_duration_minutes": 60,
                "enrolled_students": 20,
                "requires_lab": False,
                "teacher_ids": ["BENCH-TEACHER"],
            }
        ],
    }


def write_dataset(tmp_path, name="Benchmark Degree", filename="degree.json"):
    path = tmp_path / filename
    path.write_text(
        json.dumps(small_dataset(name)),
        encoding="utf-8",
    )
    return path


def test_benchmark_generates_complete_timetable(tmp_path):
    path = write_dataset(tmp_path)

    results = benchmark.run_benchmark([path])

    assert len(results) == 1
    result = results[0]
    assert result.degree == "Benchmark Degree"
    assert result.status == "ok"
    assert result.courses == 1
    assert result.rooms == 1
    assert result.scheduled_courses == 1
    assert result.unscheduled_courses == 0
    assert result.expected_sessions == 1
    assert result.scheduled_sessions == 1
    assert result.valid is True
    assert result.fact_build_seconds >= 0
    assert result.generation_seconds >= result.fact_build_seconds


def test_benchmark_records_solver_metrics(tmp_path):
    result = benchmark.run_benchmark([write_dataset(tmp_path)])[0]

    assert len(result.attempts) == 1
    attempt = result.attempts[0]

    assert attempt.mode == "strict"
    assert attempt.budget_seconds > 0
    assert attempt.ground_atoms > 0
    assert attempt.ground_rules > 0
    assert attempt.grounding_seconds >= 0
    assert attempt.solving_seconds >= 0
    assert attempt.models_found >= 1
    assert attempt.first_model_seconds is not None
    assert attempt.best_model_seconds is not None

    assert (
        0
        <= attempt.first_model_seconds
        <= attempt.best_model_seconds
        <= attempt.total_seconds
    )

    assert attempt.total_seconds >= attempt.grounding_seconds
    assert attempt.cost == result.cost
    assert attempt.timed_out == result.timed_out
    assert attempt.optimality_proven == result.optimality_proven


@pytest.mark.parametrize("scenario", ["independent", "sequential"])
def test_benchmark_multiple_degrees(tmp_path, scenario):
    first = write_dataset(tmp_path, "Degree A", "a.json")
    second = write_dataset(tmp_path, "Degree B", "b.json")

    results = benchmark.run_benchmark(
        [second, first],
        scenario=scenario,
    )

    assert [result.degree for result in results] == [
        "Degree A",
        "Degree B",
    ]

    assert all(result.status == "ok" for result in results)
    assert all(result.valid is True for result in results)
    assert all(result.unscheduled_courses == 0 for result in results)


def test_sequential_generation_preserves_shared_resources(session):
    for name in ("Degree A", "Degree B"):
        data = small_dataset(name)
        validate(data)
        load_dataset(session, data)

    session.flush()

    degrees = list(
        session.scalars(select(Degree).order_by(Degree.name))
    )

    first = benchmark.benchmark_degree(
        session,
        degrees[0],
        preserve_schedule=True,
    )

    problem = build_problem(session, degrees[1].id, None)
    assert problem.busy_rooms
    assert problem.busy_teachers

    second = benchmark.benchmark_degree(
        session,
        degrees[1],
        preserve_schedule=True,
    )

    assert first.status == second.status == "ok"

    sessions = list(
        session.scalars(select(ScheduleSession))
    )

    assert len(sessions) == 2

    a, b = sessions

    assert a.room_id == b.room_id

    assert (
        a.weekday != b.weekday
        or a.end_time <= b.start_time
        or b.end_time <= a.start_time
    )


def test_benchmark_cli_json_output(tmp_path, capsys):
    path = write_dataset(tmp_path)
    output = tmp_path / "benchmark.json"

    exit_code = benchmark.main(
        [
            "--file",
            str(path),
            "--json-output",
            str(output),
        ]
    )

    assert exit_code == 0
    report = json.loads(output.read_text(encoding="utf-8"))

    assert report["metadata"]["scenario"] == "independent"
    assert report["metadata"]["solver_budget_seconds"] > 0
    assert report["metadata"]["solver_options"] == list(
        benchmark.SOLVER_OPTIONS
    )
    assert report["metadata"]["datasets"][0]["name"] == path.name
    assert len(report["metadata"]["datasets"][0]["sha256"]) == 64

    result = report["results"][0]
    assert result["status"] == "ok"
    assert result["valid"] is True
    assert result["attempts"][0]["ground_atoms"] > 0
    assert result["attempts"][0]["ground_rules"] > 0

    stdout = capsys.readouterr().out
    assert "Benchmark Degree" in stdout
    assert "First model:" in stdout
    assert "Best model:" in stdout
    assert "Atoms:" in stdout
    assert "Rules:" in stdout


def test_timeout_without_model(session, monkeypatch):
    load_dataset(session, small_dataset())
    session.flush()
    degree = session.scalar(select(Degree))

    def timed_out_solver(problem, *, metrics=None):
        metrics.append(
            SolveMetrics(
                mode="strict",
                budget_seconds=7.0,
                timed_out=True,
            )
        )
        return None

    monkeypatch.setattr(benchmark, "solve", timed_out_solver)

    result = benchmark.benchmark_degree(session, degree)

    assert result.status == "timeout"
    assert result.timed_out is True
    assert result.scheduled_courses == 0
    assert result.unscheduled_courses == 1
    assert result.valid is None
    assert result.cost is None
    assert result.attempts[0].first_model_seconds is None


def test_partial_generation_records_missing_courses(session):
    data = small_dataset()
    data["courses"][0]["enrolled_students"] = 100

    load_dataset(session, data)
    session.flush()
    degree = session.scalar(select(Degree))

    result = benchmark.benchmark_degree(session, degree)

    assert result.status == "infeasible"
    assert result.unscheduled_courses == 1
    assert result.scheduled_courses == 0
    assert any(attempt.mode == "partial" for attempt in result.attempts)


def test_metrics_are_optional(session):
    load_dataset(session, small_dataset())
    session.flush()
    degree = session.scalar(select(Degree))

    problem = build_problem(session, degree.id, None)

    without_metrics = solve(problem)
    metrics = []
    with_metrics = solve(problem, metrics=metrics)

    assert without_metrics is not None
    assert with_metrics is not None
    assert without_metrics.scheduled_ids == with_metrics.scheduled_ids
    assert without_metrics.score == with_metrics.score
    assert metrics


def test_invalid_scenario(tmp_path):
    with pytest.raises(ValueError, match="Unknown benchmark scenario"):
        benchmark.run_benchmark(
            [write_dataset(tmp_path)],
            scenario="unknown",
        )


def test_empty_dataset_selection():
    with pytest.raises(ValueError, match="No seed datasets"):
        benchmark.run_benchmark([])


def test_duplicate_degree_names(tmp_path):
    first = write_dataset(tmp_path, filename="first.json")
    second = write_dataset(tmp_path, filename="second.json")

    with pytest.raises(ValueError, match="Duplicate degree names"):
        benchmark.run_benchmark([first, second])


def test_benchmark_does_not_modify_existing_database(session, tmp_path):
    load_dataset(session, small_dataset("Existing Degree"))
    session.commit()

    result = benchmark.run_benchmark(
        [write_dataset(tmp_path, "Isolated Degree")]
    )

    assert result[0].degree == "Isolated Degree"

    session.expire_all()

    names = list(session.scalars(select(Degree.name)))

    assert names == ["Existing Degree"]
    assert list(session.scalars(select(ScheduleSession))) == []


def test_format_seconds():
    assert benchmark.format_seconds(None) == "N/A"
    assert benchmark.format_seconds(1.23456) == "1.235s"
