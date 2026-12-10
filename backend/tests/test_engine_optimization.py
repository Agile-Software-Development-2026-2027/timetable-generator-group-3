"""KAN-80 regression tests for optimized ASP constraints."""

import clingo
import pytest

from app.engine.engine import MODEL_PATH


def is_satisfiable(facts):
    control = clingo.Control(["--warn=none", "--opt-mode=ignore"])
    control.add(
        "base",
        [],
        MODEL_PATH.read_text(encoding="utf-8")
        + "\nmode(strict).\n"
        + facts,
    )
    control.ground([("base", [])])
    return control.solve().satisfiable


BASE = """
room(1,100). room(2,100).
slot(0,0..4).
fits(1,0,0..4).
fits(2,0,0..3).
students(1,20). students(2,20).
"""


@pytest.mark.parametrize(
    "placements,expected",
    [
        ("placed(1,2,1,0,0). placed(1,2,1,0,1).", False),
        ("placed(1,2,1,0,0). placed(1,2,2,0,1).", False),
        ("placed(1,2,1,0,0). placed(1,2,2,0,0).", False),
        ("placed(1,2,1,0,0). placed(1,2,1,0,2).", True),
    ],
)
def test_same_course_overlap(placements, expected):
    facts = BASE + """
    course(1,4).
    sessions(1,2). duration(1,2).
    group(1,1). buffer_slots(0).
    """
    assert is_satisfiable(facts + placements) == expected


@pytest.mark.parametrize(
    "second_room,second_group,second_teacher,expected",
    [
        (1, 2, 2, False),
        (2, 1, 2, False),
        (2, 2, 1, False),
        (2, 2, 2, True),
    ],
)
def test_shared_resource_conflicts(
    second_room, second_group, second_teacher, expected
):
    facts = BASE + f"""
    course(1,2). course(2,2).
    sessions(1,1). duration(1,2).
    sessions(2,1). duration(2,2).
    group(1,1). group(2,{second_group}).
    teaches(1,1). teaches({second_teacher},2).
    buffer_slots(0).
    placed(1,2,1,0,0).
    placed(2,2,{second_room},0,1).
    """
    assert is_satisfiable(facts) == expected


@pytest.mark.parametrize(
    "second_room,second_start,expected",
    [
        (2, 2, False),
        (2, 3, True),
        (1, 2, True),
    ],
)
def test_room_transition_boundary(
    second_room, second_start, expected
):
    facts = BASE + f"""
    course(1,2). course(2,1).
    sessions(1,1). duration(1,2).
    sessions(2,1). duration(2,1).
    group(1,1). group(2,1).
    buffer_slots(1).
    placed(1,2,1,0,0).
    placed(2,1,{second_room},0,{second_start}).
    """
    assert is_satisfiable(facts) == expected


@pytest.mark.parametrize("second_start,expected", [(1, False), (2, True)])
def test_mixed_duration_overlap(second_start, expected):
    facts = BASE + f"""
    course(1,3).
    part(1,2,1). part(1,1,1).
    group(1,1). buffer_slots(0).
    placed(1,2,1,0,0).
    placed(1,1,1,0,{second_start}).
    """
    assert is_satisfiable(facts) == expected


@pytest.mark.parametrize("second_start,expected", [(1, False), (2, True)])
def test_legacy_start_facts(second_start, expected):
    facts = f"""
    room(1,100).
    course(1,4).
    students(1,20).
    sessions(1,2). duration(1,2).
    group(1,1). buffer_slots(0).
    start_ok(1,0,0).
    start_ok(1,0,{second_start}).
    placed(1,2,1,0,0).
    placed(1,2,1,0,{second_start}).
    """
    assert is_satisfiable(facts) == expected


@pytest.mark.parametrize(
    "elapsed,expected_wait",
    [(2.0, 5.0), (7.0, 0.0), (9.0, 0.0)],
)
def test_grounding_consumes_solver_budget(
    monkeypatch, elapsed, expected_wait
):
    from types import SimpleNamespace

    from app.engine import engine

    clock = [0.0]
    waits = []
    cancelled = []

    class Handle:
        def __enter__(self):
            return self

        def __exit__(self, *args):
            return False

        def wait(self, timeout):
            waits.append(timeout)
            return False

        def cancel(self):
            cancelled.append(True)

        def get(self):
            return SimpleNamespace(
                exhausted=False, interrupted=True
            )

    class Control:
        def __init__(self, options):
            assert options == list(engine.SOLVER_OPTIONS)

        def add(self, *args):
            pass

        def ground(self, *args):
            clock[0] += elapsed

        def solve(self, *, on_model, async_):
            assert async_
            return Handle()

    monkeypatch.setattr(engine, "monotonic", lambda: clock[0])
    monkeypatch.setattr(
        engine,
        "import_module",
        lambda name: SimpleNamespace(Control=Control),
    )

    problem = SimpleNamespace(facts="")
    result = engine._run_model(problem, "strict", 7.0)

    assert result is None
    assert waits == [expected_wait]
    assert cancelled == [True]


@pytest.mark.parametrize(
    "second_group,busy,expected",
    [
        (1, "", True),
        (1, "busy_group(1,0,4).", False),
        (2, "", True),
        (2, "busy_group(1,0,4).", True),
        (2, "busy_group(2,0,0..3).", False),
    ],
)
def test_strict_group_occupancy(second_group, busy, expected):
    """Strict occupancy supports mixed lengths and separate group capacities."""
    facts = BASE + f"""
    course(1,3). course(2,2).
    part(1,1,1). part(1,2,1).
    part(2,2,1).
    group(1,1). group(2,{second_group}).
    buffer_slots(0).
    {busy}
    """
    assert is_satisfiable(facts) == expected


def test_configured_solver_budget():
    from app.engine import engine

    assert engine.SOLVER_BUDGET_SECONDS == 7.0
    assert engine.SOLVER_SAFETY_RESERVE_SECONDS == 0.25


def _deadline_problem(*, capacity=10):
    from types import SimpleNamespace

    return SimpleNamespace(
        courses=[SimpleNamespace(id=1, semester_id=1)],
        slots=list(range(10)),
        group_capacity={1: capacity},
        required_blocks=lambda course: 2,
    )


def test_strict_attempt_respects_safety_reserve(monkeypatch):
    from app.engine import engine

    calls = []
    solution = engine.Solution([], {1})

    def run_model(problem, mode, remaining, *, metrics=None):
        calls.append((mode, remaining))
        return solution

    monkeypatch.setattr(engine, "monotonic", lambda: 100.0)
    monkeypatch.setattr(engine, "_run_model", run_model)

    result = engine.solve(_deadline_problem())

    assert result is solution
    assert calls == [("strict", 6.75)]


@pytest.mark.parametrize("strict_elapsed", [1.0, 3.0, 6.5])
def test_strict_and_partial_share_deadline(
    monkeypatch, strict_elapsed
):
    from app.engine import engine

    clock = [100.0]
    calls = []
    partial = engine.Solution([], set())
    metrics = []

    def run_model(problem, mode, remaining, *, metrics=None):
        calls.append((mode, remaining, metrics))

        if mode == "strict":
            clock[0] += strict_elapsed
            return None

        return partial

    monkeypatch.setattr(engine, "monotonic", lambda: clock[0])
    monkeypatch.setattr(engine, "_run_model", run_model)

    result = engine.solve(_deadline_problem(), metrics=metrics)

    assert result is partial
    assert len(calls) == 2

    assert calls[0][0] == "strict"
    assert calls[0][1] == pytest.approx(6.75)

    assert calls[1][0] == "partial"
    assert calls[1][1] == pytest.approx(6.75 - strict_elapsed)

    assert calls[0][2] is metrics
    assert calls[1][2] is metrics


@pytest.mark.parametrize("strict_elapsed", [6.75, 7.0, 8.0])
def test_no_partial_attempt_after_deadline(
    monkeypatch, strict_elapsed
):
    from app.engine import engine

    clock = [100.0]
    calls = []

    def run_model(problem, mode, remaining, *, metrics=None):
        calls.append(mode)
        clock[0] += strict_elapsed
        return None

    monkeypatch.setattr(engine, "monotonic", lambda: clock[0])
    monkeypatch.setattr(engine, "_run_model", run_model)

    assert engine.solve(_deadline_problem()) is None
    assert calls == ["strict"]


def test_capacity_bypass_preserves_partial_budget(monkeypatch):
    from app.engine import engine

    calls = []
    partial = engine.Solution([], set())

    def run_model(problem, mode, remaining, *, metrics=None):
        calls.append((mode, remaining))
        return partial

    monkeypatch.setattr(engine, "monotonic", lambda: 100.0)
    monkeypatch.setattr(engine, "_run_model", run_model)

    result = engine.solve(_deadline_problem(capacity=1))

    assert result is partial
    assert calls == [("partial", 6.75)]


def test_complete_solution_retained_after_timeout(monkeypatch):
    from app.engine import engine

    clock = [100.0]
    calls = []

    complete = engine.Solution(
        assignments=[engine.Assignment(1, 1, 0, 0, 2)],
        scheduled_ids={1},
        timed_out=True,
        optimality_proven=False,
    )

    def run_model(problem, mode, remaining, *, metrics=None):
        calls.append(mode)
        clock[0] += remaining
        return complete

    monkeypatch.setattr(engine, "monotonic", lambda: clock[0])
    monkeypatch.setattr(engine, "_run_model", run_model)

    result = engine.solve(_deadline_problem())

    assert result is complete
    assert result.timed_out
    assert not result.optimality_proven
    assert calls == ["strict"]


def test_best_model_preserved_on_cancellation(monkeypatch):
    from types import SimpleNamespace

    from app.engine import engine

    clock = [0.0]
    cancelled = []
    waits = []

    class Handle:
        def __enter__(self):
            return self

        def __exit__(self, *args):
            return False

        def wait(self, timeout):
            waits.append(timeout)
            clock[0] += timeout
            return False

        def cancel(self):
            cancelled.append(True)

        def get(self):
            return SimpleNamespace(
                exhausted=False,
                interrupted=True,
            )

    class Control:
        def __init__(self, options):
            self.statistics = {
                "problem": {
                    "lp": {"atoms": 10, "rules": 20}
                }
            }

        def add(self, *args):
            pass

        def ground(self, *args):
            clock[0] += 1.0

        def solve(self, *, on_model, async_):
            assert async_

            atoms = [
                SimpleNamespace(
                    name="placed",
                    arguments=[
                        SimpleNamespace(number=n)
                        for n in (1, 2, 1, 0, 0)
                    ],
                ),
                SimpleNamespace(
                    name="scheduled",
                    arguments=[SimpleNamespace(number=1)],
                ),
            ]

            for cost in ([0, 10], [0, 5], [0, 8]):
                on_model(
                    SimpleNamespace(
                        cost=cost,
                        symbols=lambda **kwargs: atoms,
                    )
                )

            return Handle()

    monkeypatch.setattr(engine, "monotonic", lambda: clock[0])
    monkeypatch.setattr(
        engine,
        "import_module",
        lambda name: SimpleNamespace(Control=Control),
    )
    monkeypatch.setattr(
        engine, "_measure_quality", lambda problem, solution: None
    )

    metrics = []

    result = engine._run_model(
        SimpleNamespace(facts=""),
        "strict",
        6.75,
        metrics=metrics,
    )

    assert result is not None
    assert result.scheduled_ids == {1}
    assert len(result.assignments) == 1
    assert result.score == [0, 5]
    assert result.timed_out
    assert not result.optimality_proven

    assert waits == [5.75]
    assert cancelled == [True]

    assert len(metrics) == 1
    assert metrics[0].models_found == 3
    assert metrics[0].cost == [0, 5]
    assert metrics[0].timed_out
    assert not metrics[0].optimality_proven
    assert metrics[0].grounding_seconds == pytest.approx(1.0)
    assert metrics[0].total_seconds == pytest.approx(6.75)
