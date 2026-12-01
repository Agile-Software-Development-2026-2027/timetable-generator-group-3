"""KAN-66: history of published timetables, compare two of them, restore one to the draft."""
from collections import Counter
from datetime import datetime, time
from typing import Annotated

from fastapi import APIRouter, Depends, HTTPException, Query
from pydantic import BaseModel, Field, field_validator
from sqlalchemy import delete, select
from sqlalchemy.orm import Session

from app.auth import CurrentUser, require_degree_access, require_role
from app.database import get_session
from app.engine.facts import build_problem
from app.engine.validation import validate_manual_session
from app.models import Course, Degree, Room, ScheduleSession, TimetableVersion

router = APIRouter(tags=["timetable versions"])
Database = Annotated[Session, Depends(get_session)]
Director = Annotated[CurrentUser, Depends(require_role("director"))]


class SnapshotSession(BaseModel):
    course_id: int
    course_name: str
    room_id: int | None
    room_code: str | None
    weekday: int
    start_time: str
    end_time: str


class VersionSummary(BaseModel):
    id: int
    degree_id: int
    label: str | None
    published_at: datetime
    published_by: str
    session_count: int


class VersionDetail(VersionSummary):
    sessions: list[SnapshotSession]


class LabelUpdate(BaseModel):
    label: str | None = Field(default=None, max_length=255)

    @field_validator("label")
    @classmethod
    def blank_is_none(cls, value: str | None) -> str | None:
        value = value.strip() if value else None
        return value or None


class MovedSession(BaseModel):
    before: SnapshotSession
    after: SnapshotSession


class VersionComparison(BaseModel):
    a: VersionSummary
    b: VersionSummary
    added: list[SnapshotSession]
    removed: list[SnapshotSession]
    moved: list[MovedSession]
    unchanged: int


class RestoreConflict(BaseModel):
    """A restored session that breaks a hard constraint as things are now."""

    course_name: str
    weekday: int
    start_time: str
    end_time: str
    messages: list[str]


class RestoreResult(BaseModel):
    restored: int
    skipped: int
    conflicts: list[RestoreConflict] = []


def summary(version: TimetableVersion) -> VersionSummary:
    return VersionSummary(
        id=version.id, degree_id=version.degree_id, label=version.label,
        published_at=version.published_at, published_by=str(version.published_by),
        session_count=len(version.sessions),
    )


def detail(version: TimetableVersion) -> VersionDetail:
    return VersionDetail(**summary(version).model_dump(), sessions=version.sessions)


def get_version(session: Session, version_id: int, user: CurrentUser) -> TimetableVersion:
    version = session.get(TimetableVersion, version_id)
    if version is None:
        raise HTTPException(404, "Timetable version not found.")
    require_degree_access(version.degree_id, user)  # KAN-60
    return version


def slot(item: dict) -> tuple:
    return (item["course_id"], item["room_id"], item["weekday"],
            item["start_time"], item["end_time"])


def compare_snapshots(before: list[dict], after: list[dict]):
    """Sessions in `after` but not `before` are added, the reverse removed.

    An added and a removed session of the same course are paired as one move
    (another day, time or room), earliest first, so the list reads naturally.
    """
    common = Counter(map(slot, before)) & Counter(map(slot, after))

    def only_in(items):
        left = common.copy()
        rest = []
        for item in sorted(items, key=lambda entry: (entry["weekday"], entry["start_time"])):
            if left[slot(item)] > 0:
                left[slot(item)] -= 1
            else:
                rest.append(item)
        return rest

    removed, added = only_in(before), only_in(after)
    moved = []
    for old in list(removed):
        new = next((item for item in added if item["course_id"] == old["course_id"]), None)
        if new is not None:
            moved.append({"before": old, "after": new})
            removed.remove(old)
            added.remove(new)
    return added, removed, moved, sum(common.values())


def restore_conflicts(
    session: Session, degree_id: int, restored: list[ScheduleSession],
) -> list[RestoreConflict]:
    """Check each restored session against the timetable as it is now.

    A snapshot was valid when it was published, but since then a room may be
    used by another degree, a teacher may have become unavailable or the slot
    configuration may have changed. The same checks as a manual edit (KAN-61)
    find these, so the director sees them before publishing again.
    """
    conflicts = []
    for record in restored:
        course = session.get(Course, record.course_id)
        room = session.get(Room, record.room_id) if record.room_id is not None else None
        problem = build_problem(
            session, degree_id=degree_id, semester_id=course.semester_id,
            manual_edit=True, exclude_session_id=record.id,
        )
        messages = validate_manual_session(
            problem=problem, course=course, room=room, weekday=record.weekday,
            start_time=record.start_time, end_time=record.end_time,
        )
        if messages:
            conflicts.append(RestoreConflict(
                course_name=course.name, weekday=record.weekday,
                start_time=record.start_time.isoformat(timespec="seconds"),
                end_time=record.end_time.isoformat(timespec="seconds"), messages=messages,
            ))
    return conflicts


@router.get("/timetable/versions", response_model=list[VersionSummary])
def list_versions(
    session: Database, user: Director, degree_id: Annotated[int, Query(gt=0)],
) -> list[VersionSummary]:
    if session.get(Degree, degree_id) is None:
        raise HTTPException(404, "Degree not found.")
    require_degree_access(degree_id, user)  # KAN-60
    versions = session.scalars(
        select(TimetableVersion).where(TimetableVersion.degree_id == degree_id)
        .order_by(TimetableVersion.published_at.desc(), TimetableVersion.id.desc())
    ).all()
    return [summary(version) for version in versions]


# Declared before /{version_id} so "compare" is not read as an id.
@router.get("/timetable/versions/compare", response_model=VersionComparison)
def compare_versions(
    session: Database, user: Director,
    a: Annotated[int, Query(gt=0)], b: Annotated[int, Query(gt=0)],
) -> VersionComparison:
    """What changed from version `a` to version `b`."""
    first, second = get_version(session, a, user), get_version(session, b, user)
    if first.degree_id != second.degree_id:
        raise HTTPException(400, "Both versions must belong to the same degree.")
    added, removed, moved, unchanged = compare_snapshots(first.sessions, second.sessions)
    return VersionComparison(a=summary(first), b=summary(second), added=added,
                             removed=removed, moved=moved, unchanged=unchanged)


@router.get("/timetable/versions/{version_id}", response_model=VersionDetail)
def read_version(version_id: int, session: Database, user: Director) -> VersionDetail:
    return detail(get_version(session, version_id, user))


@router.patch("/timetable/versions/{version_id}", response_model=VersionSummary)
def label_version(
    version_id: int, data: LabelUpdate, session: Database, user: Director,
) -> VersionSummary:
    version = get_version(session, version_id, user)
    version.label = data.label
    session.commit()
    return summary(version)


@router.post("/timetable/versions/{version_id}/restore", response_model=RestoreResult)
def restore_version(version_id: int, session: Database, user: Director) -> RestoreResult:
    """Replace the degree's draft with the snapshot. The published timetable
    does not change until the director publishes again.

    Sessions of courses that were deleted or moved to another degree are
    skipped; a deleted room leaves the session without a room.
    """
    version = get_version(session, version_id, user)
    degree_courses = set(session.scalars(
        select(Course.id).where(Course.degree_id == version.degree_id)
    ))
    rooms = set(session.scalars(select(Room.id)))
    try:
        # Replace this degree's draft only; other degrees and the published
        # timetable are not touched. Everything below commits together or not at all.
        session.execute(delete(ScheduleSession).where(
            ScheduleSession.course_id.in_(degree_courses)
        ))
        kept = [item for item in version.sessions if item["course_id"] in degree_courses]
        restored = [ScheduleSession(
            course_id=item["course_id"],
            room_id=item["room_id"] if item["room_id"] in rooms else None,
            weekday=item["weekday"],
            start_time=time.fromisoformat(item["start_time"]),
            end_time=time.fromisoformat(item["end_time"]),
        ) for item in kept]
        session.add_all(restored)
        session.flush()
        conflicts = restore_conflicts(session, version.degree_id, restored)
        session.commit()
    except Exception:
        session.rollback()
        raise
    return RestoreResult(
        restored=len(kept), skipped=len(version.sessions) - len(kept), conflicts=conflicts,
    )
