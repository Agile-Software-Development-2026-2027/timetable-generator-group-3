"""KAN-80: reproducible ASP engine benchmarks using isolated seed data.

Run from backend:
    python -m app.engine.benchmark
    python -m app.engine.benchmark --scenario sequential
    python -m app.engine.benchmark --json-output benchmark-baseline.json

The benchmark never writes to the configured application database.
"""

from __future__ import annotations

import argparse
import hashlib
import os
import json
import platform
from dataclasses import asdict, dataclass, field
from importlib.metadata import version
from pathlib import Path
from time import monotonic

from sqlalchemy import create_engine, event, select
from sqlalchemy.orm import Session

from app.database import Base
from app.engine.engine import (
    SOLVER_BUDGET_SECONDS,
    SOLVER_OPTIONS,
    SolveMetrics,
    solve,
)
from app.engine.facts import build_problem
from app.engine.validation import validate_solution
from app.models import Degree, ScheduleSession
from app.seed.seed_sample_data import DATA_DIR, load_dataset, validate


@dataclass
class BenchmarkResult:
    degree: str
    courses: int
    rooms: int
    slots: int
    expected_sessions: int
    fact_build_seconds: float
    generation_seconds: float
    scheduled_courses: int = 0
    unscheduled_courses: int = 0
    scheduled_sessions: int = 0
    status: str = "infeasible"
    valid: bool | None = None
    timed_out: bool = False
    optimality_proven: bool = False
    cost: list[int] | None = None
    gaps: int | None = None
    same_day_sessions: int | None = None
    edge_slots: int | None = None
    room_changes: int | None = None
    attempts: list[SolveMetrics] = field(default_factory=list)


def benchmark_degree(
    session: Session,
    degree: Degree,
    *,
    preserve_schedule: bool = False,
) -> BenchmarkResult:
    """Benchmark one degree using the production scheduling engine."""
    started = monotonic()
    problem = build_problem(session, degree.id, None)
    fact_build_seconds = monotonic() - started

    attempts: list[SolveMetrics] = []
    solution = solve(problem, metrics=attempts)
    generation_seconds = monotonic() - started

    result = BenchmarkResult(
        degree=degree.name,
        courses=len(problem.courses),
        rooms=len(problem.rooms),
        slots=len(problem.slots),
        expected_sessions=sum(
            problem.sessions_of(course) for course in problem.courses
        ),
        fact_build_seconds=fact_build_seconds,
        generation_seconds=generation_seconds,
        unscheduled_courses=len(problem.courses),
        timed_out=any(attempt.timed_out for attempt in attempts),
        attempts=attempts,
    )

    if solution is None:
        if result.timed_out:
            result.status = "timeout"
        return result

    # Fail immediately if the production solver returns an invalid timetable.
    validate_solution(problem, solution)

    result.valid = True
    result.scheduled_courses = len(solution.scheduled_ids)
    result.unscheduled_courses = result.courses - result.scheduled_courses
    result.scheduled_sessions = len(solution.assignments)
    result.optimality_proven = solution.optimality_proven
    result.cost = solution.score
    result.gaps = solution.gaps
    result.same_day_sessions = solution.same_day_sessions
    result.edge_slots = solution.edge_slots
    result.room_changes = solution.room_changes

    if result.courses and not result.unscheduled_courses:
        result.status = "ok"
    elif solution.assignments:
        result.status = "partial"

    if preserve_schedule:
        for assignment in solution.assignments:
            covered = problem.covered_slots(
                assignment.course_id,
                assignment.day,
                assignment.slot,
                assignment.blocks,
            )
            session.add(
                ScheduleSession(
                    course_id=assignment.course_id,
                    room_id=assignment.room_id,
                    weekday=assignment.day,
                    start_time=problem.slots[covered[0]][0],
                    end_time=problem.slots[covered[-1]][1],
                )
            )
        session.flush()

    return result


def run_benchmark(
    paths: list[Path],
    *,
    scenario: str = "independent",
) -> list[BenchmarkResult]:
    """Load all datasets into a temporary database and benchmark each degree."""
    if scenario not in {"independent", "sequential"}:
        raise ValueError(f"Unknown benchmark scenario: {scenario}")
    if not paths:
        raise ValueError("No seed datasets supplied")

    datasets = []
    for path in paths:
        data = json.loads(path.read_text(encoding="utf-8"))
        validate(data)
        datasets.append(data)

    names = [data["degree"]["name"] for data in datasets]
    if len(names) != len(set(names)):
        raise ValueError("Duplicate degree names in benchmark datasets")

    database = create_engine("sqlite:///:memory:")

    @event.listens_for(database, "connect")
    def enable_foreign_keys(connection, _record):
        cursor = connection.cursor()
        cursor.execute("PRAGMA foreign_keys=ON")
        cursor.close()

    try:
        Base.metadata.create_all(database)

        with Session(database) as session:
            for data in datasets:
                load_dataset(session, data)
            session.flush()

            degrees = list(
                session.scalars(select(Degree).order_by(Degree.name))
            )

            return [
                benchmark_degree(
                    session,
                    degree,
                    preserve_schedule=scenario == "sequential",
                )
                for degree in degrees
            ]
    finally:
        database.dispose()


def format_seconds(value: float | None) -> str:
    return "N/A" if value is None else f"{value:.3f}s"


def print_results(results: list[BenchmarkResult]) -> None:
    """Print per-degree results and per-attempt grounding/solving metrics."""
    for result in results:
        print(f"\n{result.degree}")
        print(
            f"  Courses: {result.courses} | Rooms: {result.rooms} "
            f"| Slots: {result.slots}"
        )
        print(
            f"  Status: {result.status} | "
            f"Scheduled: {result.scheduled_courses}/{result.courses} "
            f"| Unscheduled: {result.unscheduled_courses}"
        )
        print(
            f"  Sessions: {result.scheduled_sessions}/"
            f"{result.expected_sessions} | Valid: {result.valid}"
        )
        print(
            f"  Facts: {result.fact_build_seconds:.3f}s | "
            f"Generation: {result.generation_seconds:.3f}s | "
            f"Timeout: {result.timed_out}"
        )
        print(
            f"  Cost: {result.cost} | "
            f"Optimality proven: {result.optimality_proven}"
        )
        print(
            f"  Gaps: {result.gaps} | "
            f"Same-day sessions: {result.same_day_sessions} | "
            f"Edge slots: {result.edge_slots} | "
            f"Extra rooms: {result.room_changes}"
        )

        for attempt in result.attempts:
            print(
                f"  [{attempt.mode}] "
                f"Atoms: {attempt.ground_atoms} | "
                f"Rules: {attempt.ground_rules}"
            )
            print(
                f"    Grounding: {attempt.grounding_seconds:.3f}s | "
                f"Solving: {attempt.solving_seconds:.3f}s | "
                f"Total: {attempt.total_seconds:.3f}s"
            )
            print(
                f"    First model: "
                f"{format_seconds(attempt.first_model_seconds)} | "
                f"Best model: "
                f"{format_seconds(attempt.best_model_seconds)}"
            )
            print(
                f"    Models: {attempt.models_found} | "
                f"Budget: {attempt.budget_seconds:.3f}s | "
                f"Timeout: {attempt.timed_out} | "
                f"Cost: {attempt.cost}"
            )

    print("\nSummary")
    print(f"  Degrees: {len(results)}")
    print(
        f"  Complete: {sum(result.status == 'ok' for result in results)}"
        f"/{len(results)}"
    )
    print(
        f"  Unscheduled courses: "
        f"{sum(result.unscheduled_courses for result in results)}"
    )
    print(f"  Timeouts: {sum(result.timed_out for result in results)}")
    print(
        f"  Total generation time: "
        f"{sum(result.generation_seconds for result in results):.3f}s"
    )


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(
        description="Benchmark the ASP engine on isolated seed datasets."
    )
    parser.add_argument(
        "--file",
        type=Path,
        action="append",
        help="Seed JSON file (repeatable); defaults to all seed files.",
    )
    parser.add_argument(
        "--scenario",
        choices=("independent", "sequential"),
        default="independent",
    )
    parser.add_argument(
        "--json-output",
        type=Path,
        help="Optional path for machine-readable benchmark results.",
    )
    args = parser.parse_args(argv)

    paths = args.file or sorted(DATA_DIR.glob("*.json"))
    if not paths:
        parser.error("No seed datasets found")

    metadata = {
        "scenario": args.scenario,
        "solver_budget_seconds": SOLVER_BUDGET_SECONDS,
        "solver_options": list(SOLVER_OPTIONS),
        "python": platform.python_version(),
        "clingo": version("clingo"),
        "platform": platform.platform(),
        "processor": platform.processor(),
        "logical_cpus": os.cpu_count(),
        "datasets": [
            {
                "name": path.name,
                "sha256": hashlib.sha256(path.read_bytes()).hexdigest(),
            }
            for path in paths
        ],
    }

    print("KAN-80 ASP engine benchmark")
    print(f"Scenario: {args.scenario}")
    print(f"Solver budget: {SOLVER_BUDGET_SECONDS:.1f}s")
    print(f"Solver options: {' '.join(SOLVER_OPTIONS)}")
    print(f"Python: {metadata['python']} | Clingo: {metadata['clingo']}")
    print("Database: isolated in-memory SQLite")

    results = run_benchmark(paths, scenario=args.scenario)
    print_results(results)

    if args.json_output:
        report = {
            "metadata": metadata,
            "results": [asdict(result) for result in results],
        }
        args.json_output.write_text(
            json.dumps(report, indent=2) + "\n",
            encoding="utf-8",
        )
        print(f"\nJSON results saved to {args.json_output}")

    return 0


if __name__ == "__main__":
    raise SystemExit(main())
