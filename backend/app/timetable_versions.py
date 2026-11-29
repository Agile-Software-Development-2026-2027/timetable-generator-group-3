"""KAN-66: historical timetable versions."""
from typing import Annotated

from fastapi import APIRouter, Depends, HTTPException, Query
from pydantic import BaseModel
from sqlalchemy import delete, select
from sqlalchemy.orm import Session
from datetime import time

from app.auth import CurrentUser, get_current_user
from app.database import get_session
from app.models import Course, Degree, ScheduleSession, TimetableVersion

router = APIRouter(tags=["timetable versions"])
Database = Annotated[Session, Depends(get_session)]
Director = Annotated[CurrentUser, Depends(get_current_user)]


def check_degree_access(
    session: Session, user: CurrentUser, degree_id: int
) -> None:
    if user.role != "director":
        raise HTTPException(403, "Only directors can access timetable versions.")

    degree = session.get(Degree, degree_id)
    if degree is None:
        raise HTTPException(404, "Degree not found.")

    if degree_id not in user.degree_ids:
        raise HTTPException(403, "You cannot access this degree.")


class VersionSummary(BaseModel):
    id: int
    label: str | None
    published_at: str
    published_by: str
    session_count: int


@router.get("/timetable/versions", response_model=list[VersionSummary])
def list_versions(
    session: Database,
    user: Director,
    degree_id: Annotated[int, Query(gt=0)],
):
    check_degree_access(session, user, degree_id)

    versions = session.scalars(
        select(TimetableVersion)
        .where(TimetableVersion.degree_id == degree_id)
        .order_by(TimetableVersion.published_at.desc())
    ).all()

    return [
        VersionSummary(
            id=version.id,
            label=version.label,
            published_at=version.published_at.isoformat(),
            published_by=str(version.published_by),
            session_count=len(version.sessions),
        )
        for version in versions
    ]

@router.get("/timetable/versions/compare")
def compare_versions(
    session: Database,
    user: Director,
    a: Annotated[int, Query(gt=0)],
    b: Annotated[int, Query(gt=0)],
):
    version_a = session.get(TimetableVersion, a)
    version_b = session.get(TimetableVersion, b)

    if version_a is None or version_b is None:
        raise HTTPException(404, "Timetable version not found.")

    check_degree_access(session, user, version_a.degree_id)
    check_degree_access(session, user, version_b.degree_id)

    if version_a.degree_id != version_b.degree_id:
        raise HTTPException(400, "Versions must belong to the same degree.")

    sessions_a = list(version_a.sessions)
    sessions_b = list(version_b.sessions)

    def signature(item):
        return (
            item["course_id"],
            item.get("room_id"),
            item["weekday"],
            item["start_time"],
            item["end_time"],
        )

    remaining_b = sessions_b.copy()
    removed = []

    for item in sessions_a:
        match = next(
            (other for other in remaining_b if signature(other) == signature(item)),
            None,
        )
        if match is not None:
            remaining_b.remove(match)
        else:
            removed.append(item)

    added = remaining_b.copy()
    moved = []

    for old in removed[:]:
        match = next(
            (new for new in added if new["course_id"] == old["course_id"]),
            None,
        )
        if match is not None:
            moved.append({"from": old, "to": match})
            removed.remove(old)
            added.remove(match)

    return {
        "version_a": a,
        "version_b": b,
        "added": added,
        "removed": removed,
        "moved": moved,
    }

@router.get("/timetable/versions/{version_id}")
def get_version(
    version_id: int,
    session: Database,
    user: Director,
):
    version = session.get(TimetableVersion, version_id)

    if version is None:
        raise HTTPException(404, "Timetable version not found.")

    check_degree_access(session, user, version.degree_id)

    return {
        "id": version.id,
        "degree_id": version.degree_id,
        "label": version.label,
        "published_at": version.published_at.isoformat(),
        "published_by": str(version.published_by),
        "sessions": version.sessions,
    }

class VersionLabelUpdate(BaseModel):
    label: str | None = None

@router.patch("/timetable/versions/{version_id}")
def update_version_label(
    version_id: int,
    data: VersionLabelUpdate,
    session: Database,
    user: Director,
):
    version = session.get(TimetableVersion, version_id)

    if version is None:
        raise HTTPException(404, "Timetable version not found.")

    check_degree_access(session, user, version.degree_id)

    version.label = data.label
    session.commit()
    session.refresh(version)

    return {
        "id": version.id,
        "degree_id": version.degree_id,
        "label": version.label,
        "published_at": version.published_at.isoformat(),
        "published_by": str(version.published_by),
        "sessions": version.sessions,
    }

@router.post("/timetable/versions/{version_id}/restore")
def restore_version(
    version_id: int,
    session: Database,
    user: Director,
):
    version = session.get(TimetableVersion, version_id)

    if version is None:
        raise HTTPException(404, "Timetable version not found.")

    check_degree_access(session, user, version.degree_id)

    try:
        session.execute(
            delete(ScheduleSession).where(
                ScheduleSession.course_id.in_(
                    select(Course.id).where(
                        Course.degree_id == version.degree_id
                    )
                )
            )
        )

        for item in version.sessions:
            session.add(
                ScheduleSession(
                    course_id=item["course_id"],
                    room_id=item.get("room_id"),
                    weekday=item["weekday"],
                    start_time=time.fromisoformat(item["start_time"]),
                    end_time=time.fromisoformat(item["end_time"]),
                )
            )

        session.commit()
    except Exception:
        session.rollback()
        raise

    return {"message": "Timetable version restored to draft."}
