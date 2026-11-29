"""KAN-63: export a degree's timetable as a CSV file (covers KAN-39 and KAN-23)."""
from __future__ import annotations

import csv
import io
from typing import Annotated, Literal

from fastapi import APIRouter, Depends, HTTPException, Response
from sqlalchemy import select
from sqlalchemy.orm import Session, contains_eager, joinedload

from app.auth import CurrentUser, get_current_user
from app.database import get_session
from app.models import Course, Degree, PublishedSession, Semester, Year
from app.slot_config import WEEKDAY_NAMES
from app.timetable import visible_session_model

router = APIRouter(tags=["timetable"])
Database = Annotated[Session, Depends(get_session)]

CSV_HEADERS = [
    "course_name", "teachers", "weekday", "start_time", "end_time",
    "room_code", "degree", "semester",
]


@router.get("/timetable/export/csv", response_class=Response)
def export_timetable_csv(
    session: Database,
    user: Annotated[CurrentUser, Depends(get_current_user)],
    degree_id: int,
    semester_id: int | None = None,
    version: Literal["draft", "published"] | None = None,
) -> Response:
    model = visible_session_model(user, version)
    degree = session.get(Degree, degree_id)
    if degree is None:
        raise HTTPException(404, "Degree not found.")
    filters = [Course.degree_id == degree_id]
    if model is PublishedSession:
        filters.append(PublishedSession.degree_id == degree_id)
    if semester_id is not None:
        semester = session.get(Semester, semester_id)
        if semester is None or semester.year.degree_id != degree_id:
            raise HTTPException(404, "Semester not found in this degree.")
        filters.append(Course.semester_id == semester_id)

    rows = session.scalars(
        select(model).join(model.course).where(*filters)
        .options(
            contains_eager(model.course).selectinload(Course.teachers),
            contains_eager(model.course).selectinload(Course.semester).selectinload(Semester.year),
            joinedload(model.room),
        )
        .order_by(model.weekday, model.start_time, Course.name, model.id)
    )

    buffer = io.StringIO()
    writer = csv.writer(buffer)
    writer.writerow(CSV_HEADERS)
    for record in rows:
        course = record.course
        year: Year = course.semester.year
        writer.writerow([
            course.name,
            "; ".join(sorted(teacher.name for teacher in course.teachers)),
            WEEKDAY_NAMES[record.weekday],
            f"{record.start_time:%H:%M}",
            f"{record.end_time:%H:%M}",
            record.room.code if record.room else "",
            degree.name,
            f"Year {year.number}, Semester {course.semester.number}",
        ])

    # The byte order mark lets Excel open accented names (e.g. "Pirrò") as UTF-8.
    return Response(
        content="﻿" + buffer.getvalue(),
        media_type="text/csv",
        headers={"Content-Disposition": 'attachment; filename="timetable.csv"'},
    )
