"""KAN-66: historical timetable versions."""
from typing import Annotated

from fastapi import APIRouter, Depends, HTTPException, Query
from pydantic import BaseModel
from sqlalchemy import select
from sqlalchemy.orm import Session

from app.auth import CurrentUser, get_current_user
from app.database import get_session
from app.models import Degree, TimetableVersion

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
