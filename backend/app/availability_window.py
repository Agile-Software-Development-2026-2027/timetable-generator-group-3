"""KAN-73: availability submission window and submission status."""
from __future__ import annotations

from datetime import UTC, datetime
from typing import Annotated, Literal

from fastapi import APIRouter, Depends, HTTPException, Query
from pydantic import BaseModel, model_validator
from sqlalchemy import select
from sqlalchemy.orm import Session

from app.auth import CurrentUser, get_current_user, require_degree_access, require_director
from app.database import get_session
from app.models import AppUser, AvailabilityWindow, Course, Degree, Teacher, course_teacher

router = APIRouter(tags=["availability-window"])
Database = Annotated[Session, Depends(get_session)]
SignedIn = Annotated[CurrentUser, Depends(get_current_user)]
Director = Annotated[CurrentUser, Depends(require_director)]
DegreeId = Annotated[int, Query(gt=0)]

CLOSED_MESSAGE = "The availability window is closed."


def utc(value: datetime) -> datetime:
    """SQLite returns naive datetimes: they are stored in UTC."""
    return value if value.tzinfo else value.replace(tzinfo=UTC)


def now() -> datetime:
    return datetime.now(UTC)


class WindowInput(BaseModel):
    opens_at: datetime
    closes_at: datetime

    @model_validator(mode="after")
    def check_order(self) -> WindowInput:
        if utc(self.closes_at) <= utc(self.opens_at):
            raise ValueError("closes_at must be after opens_at.")
        return self


WindowState = Literal["upcoming", "open", "closed"]


class WindowView(BaseModel):
    degree_id: int
    opens_at: datetime
    closes_at: datetime
    is_open: bool
    # Computed with the server's clock, so a skewed browser clock cannot disagree.
    state: WindowState


class TeacherStatus(BaseModel):
    id: int
    name: str
    identifier: str
    status: Literal["submitted", "pending"]
    submitted_at: datetime | None


class SubmissionStatus(BaseModel):
    degree_id: int
    window: WindowView | None
    submitted: int
    total: int
    teachers: list[TeacherStatus]


class TeacherWindowView(BaseModel):
    """What a teacher's /my-schedule banner needs."""
    is_open: bool
    state: Literal["none", "upcoming", "open", "closed"]
    opens_at: datetime | None
    closes_at: datetime | None
    submitted_at: datetime | None


def window_view(window: AvailabilityWindow) -> WindowView:
    opens_at, closes_at, current = utc(window.opens_at), utc(window.closes_at), now()
    state = "upcoming" if current < opens_at else "open" if current < closes_at else "closed"
    return WindowView(degree_id=window.degree_id, opens_at=opens_at, closes_at=closes_at,
                      is_open=state == "open", state=state)


def degree_teachers(session: Session, degree_id: int) -> list[Teacher]:
    """Teachers of at least one course of the degree."""
    query = (
        select(Teacher).join(course_teacher, course_teacher.c.teacher_id == Teacher.id)
        .join(Course, Course.id == course_teacher.c.course_id)
        .where(Course.degree_id == degree_id).distinct().order_by(Teacher.name, Teacher.id)
    )
    return list(session.scalars(query))


def teacher_windows(session: Session, teacher_id: int) -> list[AvailabilityWindow]:
    """Windows of the degrees the teacher teaches in."""
    query = (
        select(AvailabilityWindow)
        .join(Course, Course.degree_id == AvailabilityWindow.degree_id)
        .join(course_teacher, course_teacher.c.course_id == Course.id)
        .where(course_teacher.c.teacher_id == teacher_id).distinct()
    )
    return list(session.scalars(query))


def has_submitted(teacher: Teacher, window: AvailabilityWindow | None) -> bool:
    """A submission counts for the current window only, not for an earlier one."""
    if teacher.availability_submitted_at is None:
        return False
    return window is None or utc(teacher.availability_submitted_at) >= utc(window.opens_at)


def require_open_window_for_teacher(user: CurrentUser, teacher_id: int, session: Session) -> None:
    """KAN-73: teachers may only edit while one of their degrees' windows is open.

    Directors are never blocked. While no window was ever set for the teacher's
    degrees, editing stays allowed, as before KAN-73.
    """
    if user.role != "teacher":
        return
    views = [window_view(window) for window in teacher_windows(session, teacher_id)]
    if views and not any(view.is_open for view in views):
        raise HTTPException(403, CLOSED_MESSAGE)


def _own_teacher(user: CurrentUser, teacher_id: int, session: Session) -> Teacher:
    account = session.get(AppUser, user.id)
    allowed = user.role == "director" or (
        user.role == "teacher" and account is not None and account.teacher_id == teacher_id
    )
    if not allowed:
        raise HTTPException(403, "You can only use your own availability.")
    teacher = session.get(Teacher, teacher_id)
    if teacher is None:
        raise HTTPException(404, "Teacher not found.")
    return teacher


def _degree(session: Session, degree_id: int, user: CurrentUser) -> Degree:
    degree = session.get(Degree, degree_id)
    if degree is None:
        raise HTTPException(404, "Degree not found.")
    require_degree_access(degree_id, user)  # KAN-60
    return degree


@router.put("/availability/window", response_model=WindowView)
def set_window(
    data: WindowInput, session: Database, director: Director, degree_id: DegreeId,
) -> WindowView:
    _degree(session, degree_id, director)
    window = session.get(AvailabilityWindow, degree_id) or AvailabilityWindow(degree_id=degree_id)
    window.opens_at, window.closes_at = utc(data.opens_at), utc(data.closes_at)
    session.add(window)
    session.commit()
    return window_view(window)


@router.get("/availability/status", response_model=SubmissionStatus)
def submission_status(session: Database, director: Director, degree_id: DegreeId) -> SubmissionStatus:
    _degree(session, degree_id, director)
    window = session.get(AvailabilityWindow, degree_id)
    teachers = [
        TeacherStatus(
            id=teacher.id, name=teacher.name, identifier=teacher.identifier,
            status="submitted" if has_submitted(teacher, window) else "pending",
            submitted_at=utc(teacher.availability_submitted_at)
            if has_submitted(teacher, window) else None,
        )
        for teacher in degree_teachers(session, degree_id)
    ]
    return SubmissionStatus(
        degree_id=degree_id, window=window_view(window) if window else None,
        submitted=sum(item.status == "submitted" for item in teachers), total=len(teachers),
        teachers=teachers,
    )


@router.get("/teachers/{teacher_id}/availability/window", response_model=TeacherWindowView)
def teacher_window(teacher_id: int, session: Database, user: SignedIn) -> TeacherWindowView:
    teacher = _own_teacher(user, teacher_id, session)
    # Show the open window first, then the next one to open, then the last one that closed.
    order = {"open": 0, "upcoming": 1, "closed": 2}
    views = sorted((window_view(w) for w in teacher_windows(session, teacher_id)),
                   key=lambda view: (order[view.state], view.opens_at.timestamp()
                                     if view.state != "closed" else -view.closes_at.timestamp()))
    current = views[0] if views else None
    submitted = teacher.availability_submitted_at
    return TeacherWindowView(
        is_open=bool(current and current.is_open),
        state=current.state if current else "none",
        opens_at=current.opens_at if current else None,
        closes_at=current.closes_at if current else None,
        submitted_at=utc(submitted) if submitted else None,
    )


@router.post("/teachers/{teacher_id}/availability/submit", response_model=TeacherWindowView)
def submit_availability(teacher_id: int, session: Database, user: SignedIn) -> TeacherWindowView:
    if user.role != "teacher":
        raise HTTPException(403, "Only teachers submit their availability.")
    teacher = _own_teacher(user, teacher_id, session)
    if not any(window_view(w).is_open for w in teacher_windows(session, teacher_id)):
        raise HTTPException(403, CLOSED_MESSAGE)
    teacher.availability_submitted_at = now()
    session.commit()
    return teacher_window(teacher_id, session, user)


def pending_teachers(session: Session, degree_id: int) -> int | None:
    """Preflight (KAN-67): teachers who have not submitted, or None without a window."""
    window = session.get(AvailabilityWindow, degree_id)
    if window is None:
        return None
    return sum(not has_submitted(t, window) for t in degree_teachers(session, degree_id))
