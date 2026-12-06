"""KAN-81: a teacher's whole teaching week, across every degree.

A director's calendar only shows the degrees they manage (KAN-60), but a
teacher's workload limits (KAN-72) apply to their whole week. This endpoint
returns totals only (no course or room details), so the room/teacher view can
compare the real load with the limits without showing other degrees' classes.
"""

from collections import defaultdict
from typing import Annotated, Literal

from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel
from sqlalchemy import select
from sqlalchemy.orm import Session

from app.auth import CurrentUser, get_current_user
from app.database import get_session
from app.models import Course, Teacher, course_teacher
from app.timetable import linked_teacher_id, visible_session_model

router = APIRouter(tags=["timetable"])
Database = Annotated[Session, Depends(get_session)]


class WorkloadView(BaseModel):
    teacher_id: int
    weekly_minutes: int
    teaching_days: int
    busiest_day_minutes: int
    sessions: int
    # Counted in the totals above, but in degrees the director does not manage,
    # so they are not on the director's calendar. Always 0 for a teacher.
    sessions_outside_scope: int


def _minutes(value) -> int:
    return value.hour * 60 + value.minute


@router.get("/teachers/{teacher_id}/workload", response_model=WorkloadView)
def teacher_workload(
    teacher_id: int,
    session: Database,
    user: Annotated[CurrentUser, Depends(get_current_user)],
    version: Literal["draft", "published"] | None = None,
) -> WorkloadView:
    # Students get 403 here; teachers only ever read the published timetable.
    model = visible_session_model(user, version)
    if user.role == "teacher" and teacher_id != linked_teacher_id(session, user):
        raise HTTPException(403, "Teachers can only see their own workload.")
    if session.get(Teacher, teacher_id) is None:
        raise HTTPException(404, "Teacher not found.")

    rows = session.execute(
        select(model.weekday, model.start_time, model.end_time, Course.degree_id)
        .join(model.course)
        .where(Course.id.in_(
            select(course_teacher.c.course_id).where(course_teacher.c.teacher_id == teacher_id)
        ))
    ).all()

    minutes_by_day: dict[int, int] = defaultdict(int)
    for row in rows:
        minutes_by_day[row.weekday] += _minutes(row.end_time) - _minutes(row.start_time)
    outside = 0
    if user.role == "director":
        outside = sum(1 for row in rows if row.degree_id not in user.degree_ids)

    return WorkloadView(
        teacher_id=teacher_id,
        weekly_minutes=sum(minutes_by_day.values()),
        teaching_days=len(minutes_by_day),
        busiest_day_minutes=max(minutes_by_day.values(), default=0),
        sessions=len(rows),
        sessions_outside_scope=outside,
    )
