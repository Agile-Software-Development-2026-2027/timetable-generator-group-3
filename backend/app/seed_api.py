"""JSON seed preview and import endpoints for trusted local development only."""
import json
from typing import Annotated

from fastapi import APIRouter, Depends, HTTPException, Request
from sqlalchemy import inspect, select
from sqlalchemy.exc import IntegrityError

from app.database import SessionLocal, engine
from app.auth import CurrentUser, require_role
from app.models import AppUser, Degree
from app.seed.seed_sample_data import DATA_DIR, REQUIRED_TABLES, load_dataset, room_differences, validate, validate_course_grid
router = APIRouter(prefix="/seed", tags=["sample data"])
MAX_JSON_BYTES = 256 * 1024



async def parse_dataset(request: Request):
    # Check real request size even when Content-Length is absent or incorrect.
    body = bytearray()
    async for chunk in request.stream():
        body.extend(chunk)
        if len(body) > MAX_JSON_BYTES:
            raise HTTPException(413, "JSON dataset exceeds 256 KB.")
    try:
        data = json.loads(body)
        validate(data)
    except (ValueError, TypeError, KeyError, IndexError) as exc:
        raise HTTPException(422, f"Invalid dataset: {exc}") from exc
    return data


def summary(data):
    return {
        "degree": data["degree"]["name"],
        "years": len(data["years"]),
        "semesters": sum(len(y["semesters"]) for y in data["years"]),
        "courses": len(data["courses"]),
        "teachers": len(data["teachers"]),
        "rooms": len(data["rooms"]),
    }


@router.post(
    "/validate",
    dependencies=[Depends(require_role("director"))],
)
async def preview(request: Request):
    data = await parse_dataset(request)
    with SessionLocal() as session:
        try:
            validate_course_grid(session, data)
        except ValueError as exc:
            raise HTTPException(422, str(exc)) from exc
        differences = room_differences(session, data)
    return {"valid": True, "summary": summary(data),
            "room_conflicts": differences,
            "note": "Database room differences require explicit confirmation; existing room records are never overwritten."}


@router.post("/import")
async def import_dataset(
    request: Request,
    user: Annotated[CurrentUser, Depends(require_role("director"))],
    reuse_existing_rooms: bool = False,
):
    data = await parse_dataset(request)
    missing = REQUIRED_TABLES - set(inspect(engine).get_table_names())
    if missing:
        raise HTTPException(503, f"Missing database tables: {sorted(missing)}")
    try:
        with SessionLocal() as session, session.begin():
            try:
                validate_course_grid(session, data)
            except ValueError as exc:
                raise HTTPException(
                    status_code=422,
                    detail=str(exc),
                ) from exc

            conflicts = room_differences(session, data)
            if conflicts and not reuse_existing_rooms:
                raise ValueError("Existing rooms have different properties; validate and explicitly confirm reuse")
            degree = load_dataset(session, data, reuse_existing_rooms=reuse_existing_rooms)
            director = session.get(AppUser, user.id)
            if director is None:
                raise HTTPException(403, "User has no role assigned.")
            if all(existing.id != degree.id for existing in director.degrees):
                director.degrees.append(degree)
    except (ValueError, IntegrityError) as exc:
        raise HTTPException(409, f"Import conflict: {exc}") from exc
    return {"imported": True, "summary": summary(data),
            "room_conflicts_reused": len(conflicts),
            "message": "Import committed. Matching records and approved shared-room values were reused; no existing room was overwritten."}


@router.post("/sync-sample-degrees")
def sync_sample_degrees(
    user: Annotated[CurrentUser, Depends(require_role("director"))],
):
    sample_names = set()
    for path in DATA_DIR.glob("*.json"):
        with path.open(encoding="utf-8") as file:
            sample_names.add(json.load(file)["degree"]["name"])

    with SessionLocal() as session, session.begin():
        director = session.get(AppUser, user.id)
        if director is None:
            raise HTTPException(403, "User has no role assigned.")
        degrees = session.scalars(
            select(Degree).where(Degree.name.in_(sample_names)).order_by(Degree.name)
        ).all()
        linked_ids = {degree.id for degree in director.degrees}
        to_link = [degree for degree in degrees if degree.id not in linked_ids]
        director.degrees.extend(to_link)
        names = [degree.name for degree in degrees]
        synced = len(to_link)
    return {
        "synced": synced,
        "degrees": names,
        "message": (
            f"Added {synced} existing sample degree programme(s) to your catalogue."
            if synced
            else "All existing sample degree programmes are already in your catalogue."
        ),
    }


# Read-only catalogue for the Data Loader.
@router.get(
    "/records",
    dependencies=[Depends(require_role("director"))],
)
def list_imported_records(degree_id: int | None = None):
    from sqlalchemy.orm import selectinload
    from app.models import Course, Room, Teacher, Year

    with SessionLocal() as session:
        degrees = session.scalars(select(Degree).order_by(Degree.name)).all()
        if degree_id is not None and not any(d.id == degree_id for d in degrees):
            raise HTTPException(404, "Degree not found.")

        query = select(Course).options(selectinload(Course.teachers)).order_by(Course.name, Course.id)
        if degree_id is not None:
            query = query.where(Course.degree_id == degree_id)
        courses = session.scalars(query).all()
        degree_by_id = {d.id: d.name for d in degrees}
        course_rows = [{
            "id": c.id, "name": c.name, "degree_id": c.degree_id,
            "degree": degree_by_id.get(c.degree_id, ""),
            "year_id": c.year_id, "semester_id": c.semester_id,
            "weekly_hours": c.weekly_hours, "enrolled_students": c.enrolled_students,
            "requires_lab": c.requires_lab,
            "requires_computers": c.requires_computers,
            "teachers": [{"id": t.id, "name": t.name, "identifier": t.identifier} for t in c.teachers],
        } for c in courses]

        years_query = select(Year).options(selectinload(Year.semesters)).order_by(Year.degree_id, Year.number)
        if degree_id is not None:
            years_query = years_query.where(Year.degree_id == degree_id)
        years = session.scalars(years_query).all()
        semester_info = {s.id: (y.number, s.number) for y in years for s in y.semesters}
        for row in course_rows:
            year_number, semester_number = semester_info.get(row["semester_id"], (None, None))
            row["year"] = year_number
            row["semester"] = semester_number

        # Teachers are shared globally; limit to those attached to selected courses
        # when a programme is chosen. Otherwise show the entire catalogue.
        teachers_query = select(Teacher).order_by(Teacher.name, Teacher.id)
        if degree_id is not None:
            teacher_ids = {t["id"] for c in course_rows for t in c["teachers"]}
            teachers = session.scalars(teachers_query.where(Teacher.id.in_(teacher_ids))).all() if teacher_ids else []
        else:
            teachers = session.scalars(teachers_query).all()
        course_names_by_teacher = {}
        for c in course_rows:
            for teacher in c["teachers"]:
                course_names_by_teacher.setdefault(teacher["id"], []).append(c["name"])
        teacher_rows = [{"id": t.id, "name": t.name, "identifier": t.identifier,
                         "courses": sorted(set(course_names_by_teacher.get(t.id, [])))} for t in teachers]

        # Rooms are global shared resources: no degree-room relationship exists.
        rooms = session.scalars(select(Room).order_by(Room.code)).all()
        room_rows = [{"id": r.id, "code": r.code, "capacity": r.capacity,
                      "is_lab": r.is_lab, "has_computers": r.has_computers,
                      "has_projector": r.has_projector} for r in rooms]
        year_rows = [{"id": y.id, "degree_id": y.degree_id,
                      "degree": degree_by_id.get(y.degree_id, ""), "number": y.number,
                      "semesters": [{"id": s.id, "number": s.number} for s in y.semesters]} for y in years]
        return {"degrees": [{"id": d.id, "name": d.name} for d in degrees],
                "courses": course_rows, "teachers": teacher_rows,
                "rooms": room_rows, "years": year_rows}
