"""KAN-63: export a degree's timetable as a CSV file (covers KAN-39 and KAN-23)."""
from __future__ import annotations

import csv
import io
import re
import unicodedata
from typing import Annotated, Literal

from fastapi import APIRouter, Depends, HTTPException, Response
from sqlalchemy import select
from sqlalchemy.orm import Session, contains_eager, joinedload

from app.auth import CurrentUser, get_current_user, require_degree_access
from app.database import get_session
from app.models import Course, Degree, Room, Semester, Teacher, Year
from app.slot_config import WEEKDAY_NAMES
from app.timetable import session_filters, visible_session_model

router = APIRouter(tags=["timetable"])
Database = Annotated[Session, Depends(get_session)]

CSV_HEADERS = [
    "course_name", "teachers", "weekday", "start_time", "end_time",
    "room_code", "degree", "semester",
]


def slugify(text: str) -> str:
    """Lowercase letters, digits and hyphens only, so the name is safe in a header."""
    ascii_text = unicodedata.normalize("NFKD", text).encode("ascii", "ignore").decode()
    return re.sub(r"[^a-z0-9]+", "-", ascii_text.lower()).strip("-") or "timetable"


def export_filename(
    degree: Degree | None,
    semester: Semester | None,
    room: Room | None = None,
    teacher: Teacher | None = None,
) -> str:
    """e.g. "computer-science-year1-semester2.csv", "room-mt1.csv" or "teacher-ada-lovelace.csv"."""
    parts = []
    if degree is not None:
        parts.append(slugify(degree.name))
    if semester is not None:
        parts.append(f"year{semester.year.number}-semester{semester.number}")
    if room is not None:
        parts.append(f"room-{slugify(room.code)}")
    if teacher is not None:
        parts.append(f"teacher-{slugify(teacher.name)}")
    return f"{'-'.join(parts) or 'timetable'}.csv"


@router.get("/timetable/export/csv", response_class=Response)
def export_timetable_csv(
    session: Database,
    user: Annotated[CurrentUser, Depends(get_current_user)],
    degree_id: int | None = None,
    semester_id: int | None = None,
    # KAN-81: export the room or teacher view of the calendar.
    room_id: int | None = None,
    teacher_id: int | None = None,
    version: Literal["draft", "published"] | None = None,
) -> Response:
    model = visible_session_model(user, version)
    if degree_id is None and room_id is None and teacher_id is None:
        raise HTTPException(422, "Choose a degree, a room or a teacher to export.")
    degree = semester = room = teacher = None
    if degree_id is not None:
        degree = session.get(Degree, degree_id)
        if degree is None:
            raise HTTPException(404, "Degree not found.")
        require_degree_access(degree_id, user)  # KAN-60
    if semester_id is not None:
        semester = session.get(Semester, semester_id)
        if semester is None or degree_id is None or semester.year.degree_id != degree_id:
            raise HTTPException(404, "Semester not found in this degree.")
    if room_id is not None:
        room = session.get(Room, room_id)
        if room is None:
            raise HTTPException(404, "Room not found.")
    if teacher_id is not None:
        teacher = session.get(Teacher, teacher_id)
        if teacher is None:
            raise HTTPException(404, "Teacher not found.")
    # Same rules as the calendar's list, including the director's degrees (KAN-60).
    filters = session_filters(
        session, user, model, degree_id=degree_id, semester_id=semester_id,
        room_id=room_id, teacher_id=teacher_id,
        # The export has always let teachers download a degree's published
        # timetable (visible_session_model never gives them the draft).
        own_sessions_only=False,
    )

    rows = session.scalars(
        select(model).join(model.course).where(*filters)
        .options(
            contains_eager(model.course).selectinload(Course.teachers),
            contains_eager(model.course).selectinload(Course.semester).selectinload(Semester.year)
            .selectinload(Year.degree),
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
            # A room or teacher can have sessions in several degrees.
            year.degree.name,
            f"Year {year.number}, Semester {course.semester.number}",
        ])

    # The byte order mark lets Excel open accented names (e.g. "Pirrò") as UTF-8.
    return Response(
        content="﻿" + buffer.getvalue(),
        media_type="text/csv",
        headers={"Content-Disposition": f'attachment; filename="{export_filename(degree, semester, room, teacher)}"'},
    )
