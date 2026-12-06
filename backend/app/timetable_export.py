"""KAN-63: export a degree's timetable as a CSV file (covers KAN-39 and KAN-23)."""
from __future__ import annotations

import csv
import io
import re
import unicodedata
from typing import Annotated, Literal

from fastapi import APIRouter, Depends, HTTPException, Query, Response
from sqlalchemy import select
from sqlalchemy.orm import Session, contains_eager, joinedload

from app.auth import CurrentUser, get_current_user, require_degree_access
from app.database import get_session
from app.models import Course, Degree, Room, Semester, Teacher, Year
from app.slot_config import WEEKDAY_NAMES
from app.timetable import linked_teacher_id, session_filters, visible_session_model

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
    year: Year | None = None,
) -> str:
    """e.g. "computer-science-year1-semester2.csv", "room-mt1.csv" or "teacher-ada-lovelace.csv"."""
    parts = []
    if degree is not None:
        parts.append(slugify(degree.name))
    if semester is not None:
        parts.append(f"year{semester.year.number}-semester{semester.number}")
    elif year is not None:
        parts.append(f"year{year.number}")
    if room is not None:
        parts.append(f"room-{slugify(room.code)}")
    if teacher is not None:
        parts.append(f"teacher-{slugify(teacher.name)}")
    return f"{'-'.join(parts) or 'timetable'}.csv"


def matches_search(record, search: str) -> bool:
    """The calendar's "Search classes" box: course, room or teacher name contains the text."""
    values = [record.course.name, record.room.code if record.room else ""]
    values += [teacher.name for teacher in record.course.teachers]
    return any(search in value.casefold() for value in values)


@router.get("/timetable/export/csv", response_class=Response)
def export_timetable_csv(
    session: Database,
    user: Annotated[CurrentUser, Depends(get_current_user)],
    degree_id: int | None = None,
    semester_id: int | None = None,
    # KAN-81: export exactly what the calendar shows: its year filter, the
    # room or teacher view, and the "Search classes" text.
    year_id: int | None = None,
    room_id: int | None = None,
    teacher_id: int | None = None,
    search: Annotated[str | None, Query(max_length=200)] = None,
    version: Literal["draft", "published"] | None = None,
) -> Response:
    model = visible_session_model(user, version)
    if degree_id is None and room_id is None and teacher_id is None:
        raise HTTPException(422, "Choose a degree, a room or a teacher to export.")
    if user.role == "teacher":
        # Teachers keep the degree export of KAN-63 (published timetable only).
        # The room and teacher views are for directors: a teacher may only
        # export their own week, never another teacher's or a room's.
        if room_id is not None:
            raise HTTPException(403, "Only directors can export a room's timetable.")
        if teacher_id is not None and teacher_id != linked_teacher_id(session, user):
            raise HTTPException(403, "Teachers can only export their own sessions.")
    degree = semester = year = room = teacher = None
    if degree_id is not None:
        degree = session.get(Degree, degree_id)
        if degree is None:
            raise HTTPException(404, "Degree not found.")
        require_degree_access(degree_id, user)  # KAN-60
    if year_id is not None:
        year = session.get(Year, year_id)
        if year is None or degree_id is None or year.degree_id != degree_id:
            raise HTTPException(404, "Year not found in this degree.")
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
        session, user, model, degree_id=degree_id, year_id=year_id, semester_id=semester_id,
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
    term = (search or "").strip().casefold()
    if term:
        rows = [record for record in rows if matches_search(record, term)]

    buffer = io.StringIO()
    writer = csv.writer(buffer)
    writer.writerow(CSV_HEADERS)
    for record in rows:
        course = record.course
        course_year: Year = course.semester.year
        writer.writerow([
            course.name,
            "; ".join(sorted(teacher.name for teacher in course.teachers)),
            WEEKDAY_NAMES[record.weekday],
            f"{record.start_time:%H:%M}",
            f"{record.end_time:%H:%M}",
            record.room.code if record.room else "",
            # A room or teacher can have sessions in several degrees.
            course_year.degree.name,
            f"Year {course_year.number}, Semester {course.semester.number}",
        ])

    # The byte order mark lets Excel open accented names (e.g. "Pirrò") as UTF-8.
    return Response(
        content="﻿" + buffer.getvalue(),
        media_type="text/csv",
        headers={"Content-Disposition": f'attachment; filename="{export_filename(degree, semester, room, teacher, year)}"'},
    )
