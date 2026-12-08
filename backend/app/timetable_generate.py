"""KAN-15 automatic timetable generation endpoint."""
from __future__ import annotations

from typing import Annotated, Literal

from fastapi import APIRouter, Depends, HTTPException, Query
from pydantic import BaseModel, Field
from sqlalchemy import delete
from sqlalchemy.orm import Session

from app.auth import CurrentUser, require_degree_access, require_director
from app.database import get_session
from app.engine.engine import solve
from app.engine.facts import build_problem, lock_timetable_rooms
from app.engine.preflight import PreflightWarning, check_preflight
from app.availability_window import pending_teachers
from app.engine.reasons import unscheduled_course_reason
from app.engine.validation import validate_solution
from app.models import Degree, ScheduleSession, Semester

router = APIRouter(tags=["timetable"])
Database = Annotated[Session, Depends(get_session)]
Director = Annotated[CurrentUser, Depends(require_director)]

class GenerateInput(BaseModel):
    degree_id: int = Field(gt=0)
    semester_id: int | None = Field(default=None, gt=0)


class Unscheduled(BaseModel):
    course_id: int
    name: str
    reason: str


class OptimisationResult(BaseModel):
    score: list[int] = Field(default_factory=list)
    gaps: int = 0
    edge_slots: int = 0
    same_day_sessions: int = 0
    room_changes: int = 0
    optimality: Literal["optimal", "best_found", "no_solution"] = "no_solution"


class GenerateResult(BaseModel):
    status: Literal["ok", "partial", "infeasible"]
    sessions_created: int
    # KAN-77: sessions the generated scope needs (only the selected semester).
    total_sessions: int = 0
    unscheduled: list[Unscheduled]
    optimisation: OptimisationResult = Field(
        default_factory=OptimisationResult,
    )


class PreflightResult(BaseModel):
    warnings: list[PreflightWarning]


@router.get(
    "/timetable/preflight",
    response_model=PreflightResult,
    response_model_exclude_none=True,
)
def preflight_timetable(
    session: Database,
    director: Director,
    degree_id: Annotated[int, Query(gt=0)],
    semester_id: Annotated[int | None, Query(gt=0)] = None,
) -> PreflightResult:
    if session.get(Degree, degree_id) is None:
        raise HTTPException(404, "Degree not found.")
    require_degree_access(degree_id, director)  # KAN-60

    if semester_id is not None:
        sem = session.get(Semester, semester_id)
        if sem is None or sem.year.degree_id != degree_id:
            raise HTTPException(404, "Semester not found in selected degree.")

    problem = build_problem(session, degree_id, semester_id)
    warnings = check_preflight(problem)
    # KAN-73: warn while some of the degree's teachers have not submitted.
    pending = pending_teachers(session, degree_id)
    if pending:
        verb = "teacher has" if pending == 1 else "teachers have"
        warnings.append(PreflightWarning(
            type="availability_pending", severity="warning",
            message=f"{pending} {verb} not submitted their availability.",
        ))
    return PreflightResult(warnings=warnings)


@router.post("/timetable/generate", response_model=GenerateResult)
def generate_timetable(payload: GenerateInput, session: Database, director: Director):
    if session.get(Degree, payload.degree_id) is None:
        raise HTTPException(404, "Degree not found.")
    require_degree_access(payload.degree_id, director)  # KAN-60
    if payload.semester_id is not None:
        sem = session.get(Semester, payload.semester_id)
        if sem is None or sem.year.degree_id != payload.degree_id:
            raise HTTPException(404, "Semester not found in selected degree.")

    # Coordinate automatic generation with manual draft edits.
    lock_timetable_rooms(session)
    problem = build_problem(session, payload.degree_id, payload.semester_id)
    total = sum(problem.sessions_of(course) for course in problem.courses)
    if not problem.courses:
        session.rollback()
        return GenerateResult(status="infeasible", sessions_created=0, total_sessions=total, unscheduled=[])
    if not problem.rooms or not problem.slots:
        session.rollback()
        return GenerateResult(
            status="infeasible", sessions_created=0, total_sessions=total,
            unscheduled=[Unscheduled(course_id=c.id, name=c.name,
                                     reason=unscheduled_course_reason(problem, c, None))
                         for c in problem.courses],
        )

    try:
        solution = solve(problem)
        if solution is None:
            session.rollback()
            return GenerateResult(
                status="infeasible", sessions_created=0, total_sessions=total,
                unscheduled=[Unscheduled(course_id=c.id, name=c.name,
                         reason=unscheduled_course_reason(problem, c, None))
                         for c in problem.courses],
            )

        missing = [c for c in problem.courses if c.id not in solution.scheduled_ids]
        if missing and not solution.assignments:
            # Never erase an existing timetable on an infeasible result.
            session.rollback()
            return GenerateResult(
                status="infeasible", sessions_created=0, total_sessions=total,
                unscheduled=[Unscheduled(course_id=c.id, name=c.name,
                                         reason=unscheduled_course_reason(problem, c, solution))
                             for c in missing],
            )

        # Independent hard-constraint check, before deleting any existing rows.
        validate_solution(problem, solution)

        scoped_ids = [c.id for c in problem.courses]
        session.execute(delete(ScheduleSession).where(ScheduleSession.course_id.in_(scoped_ids)))
        for a in solution.assignments:
            start = problem.slots[(a.day, a.slot)][0]
            last_slot = a.slot + a.duration_blocks - 1
            end = problem.slots[(a.day, last_slot)][1]
        
            session.add(
                ScheduleSession(
                    course_id=a.course_id,
                    room_id=a.room_id,
                    weekday=a.day,
                    start_time=start,
                    end_time=end,
                )
            )
        session.commit()
        return GenerateResult(
            status="partial" if missing else "ok",
            optimisation=OptimisationResult(
                score=solution.score,
                gaps=solution.gaps,
                edge_slots=solution.edge_slots,
                same_day_sessions=solution.same_day_sessions,
                room_changes=solution.room_changes,
                optimality=(
                    "optimal" if solution.optimality_proven else "best_found"
                ),
            ),
            sessions_created=len(solution.assignments),
            total_sessions=total,
            unscheduled=[Unscheduled(
                course_id=c.id, name=c.name,
                reason=unscheduled_course_reason(problem, c, solution),
            ) for c in missing],
        )
    except Exception:
        session.rollback()
        raise
