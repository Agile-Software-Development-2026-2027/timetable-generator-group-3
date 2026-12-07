"""Build ASP facts from the existing SQLAlchemy models and KAN-14 slot grid."""
from __future__ import annotations

from dataclasses import dataclass, field
from datetime import time

from sqlalchemy import select
from sqlalchemy.orm import Session, selectinload

from app.models import (
    Course,
    Room,
    ScheduleSession,
    SlotConfig,
    TeacherAvailability,
    TeacherPreferences,
)
from app.slot_config import _build_grid, WEEKDAY_NAMES


DEFAULT_SESSION_MINUTES = 60


@dataclass(frozen=True)
class TeacherWorkload:
    """Optional teacher workload limits expressed in grid slots."""

    max_daily_slots: int | None = None
    max_teaching_days: int | None = None
    max_consecutive_slots: int | None = None
    preferred_part_of_day: str | None = None
    max_hours_per_day: int | None = None
    max_consecutive_hours: int | None = None


@dataclass
class Problem:
    courses: list[Course]
    rooms: list[Room]
    slots: dict[tuple[int, int], tuple[time, time]]
    facts: str
    group_capacity: dict[int, int]
    buffer_slots: int = 0
    busy_rooms: set[tuple[int, int, int]] = field(default_factory=set)
    busy_teachers: set[tuple[int, int, int]] = field(default_factory=set)
    busy_groups: set[tuple[int, int, int]] = field(default_factory=set)
    # KAN-57: (teacher_id, day, slot) from teacher availability ranges.
    unavailable_teachers: set[tuple[int, int, int]] = field(default_factory=set)
    preferred_slots: set[tuple[int, int, int]] = field(default_factory=set)
    # KAN-52: grid blocks per session and sessions per week, by course id.
    # A course missing from these maps uses one block per session and
    # weekly_hours sessions (the behaviour before multi-block sessions).
    session_blocks: dict[int, int] = field(default_factory=dict)
    sessions_per_week: dict[int, int] = field(default_factory=dict)
    # KAN-78: blocks of each session, by course id, when a course mixes session
    # lengths (e.g. [3, 2]). Takes precedence over the two maps above.
    session_parts: dict[int, list[int]] = field(default_factory=dict)
    # KAN-72: workload limits and existing teaching commitments.
    block_minutes: int = DEFAULT_SESSION_MINUTES
    teacher_workloads: dict[int, TeacherWorkload] = field(default_factory=dict)
    external_teaching: set[tuple[int, int, int]] = field(default_factory=set)

    existing_sessions: list[ScheduleSession] = field(default_factory=list)

    def session_lengths(self, course) -> list[int]:
        """Blocks of every weekly session of a course, longest first."""
        parts = self.session_parts.get(course.id)
        if parts:
            return parts
        sessions = self.sessions_per_week.get(course.id, course.weekly_hours)
        return [self.session_blocks.get(course.id, 1)] * sessions

    def blocks_of(self, course_id: int) -> int:
        """Blocks of the longest session of a course."""
        parts = self.session_parts.get(course_id)
        return max(parts) if parts else self.session_blocks.get(course_id, 1)

    def sessions_of(self, course) -> int:
        return len(self.session_lengths(course))

    def required_blocks(self, course) -> int:
        """Grid blocks a course occupies in one week."""
        return sum(self.session_lengths(course))

    def covered_slots(
        self, course_id: int, day: int, start: int, blocks: int | None = None
    ) -> list[tuple[int, int]]:
        """Every (day, slot) of a session that starts at (day, start).

        `blocks` is the length of that session; it defaults to the longest
        session of the course.
        """
        length = blocks or self.blocks_of(course_id)
        return [(day, start + offset) for offset in range(length)]


def _minute(t: time) -> int:
    return t.hour * 60 + t.minute


def start_slots(slots, blocks):
    return [
        (day, index)
        for day, index in sorted(slots)
        if all(
            (day, index + offset) in slots
            and (
                offset == 0
                or slots[(day, index + offset - 1)][1]
                == slots[(day, index + offset)][0]
            )
            for offset in range(blocks)
        )
    ]
    

def availability_slots(
    entries: list[TeacherAvailability],
    slots: dict[tuple[int, int], tuple[time, time]],
) -> tuple[set[tuple[int, int, int]], set[tuple[int, int, int]]]:
    """Map teacher availability ranges to the grid slots they overlap."""
    unavailable: set[tuple[int, int, int]] = set()
    preferred: set[tuple[int, int, int]] = set()

    for entry in entries:
        target = (
            unavailable
            if entry.availability_type == "unavailable"
            else preferred
        )
        for (day, index), (start, end) in slots.items():
            if (
                day == entry.weekday
                and _minute(entry.start_time) < _minute(end)
                and _minute(entry.end_time) > _minute(start)
            ):
                target.add((entry.teacher_id, day, index))

    return unavailable, preferred


def workload_limits(
    preferences: list[TeacherPreferences],
    block_minutes: int,
) -> dict[int, TeacherWorkload]:
    """Convert optional hour limits into whole-slot upper bounds."""

    def to_slots(hours: int | None) -> int | None:
        if hours is None:
            return None
        return hours * 60 // block_minutes

    return {
        entry.teacher_id: TeacherWorkload(
            max_daily_slots=to_slots(entry.max_hours_per_day),
            max_hours_per_day=entry.max_hours_per_day,
            max_consecutive_hours=entry.max_consecutive_hours,
            max_teaching_days=entry.max_teaching_days,
            max_consecutive_slots=to_slots(entry.max_consecutive_hours),
            preferred_part_of_day=(
                entry.preferred_part_of_day
                if entry.preferred_part_of_day in ("morning", "afternoon")
                else None
            ),
        )
        for entry in preferences
    }


def workload_facts(
    workloads: dict[int, TeacherWorkload],
    slots: dict[tuple[int, int], tuple[time, time]],
    external_teaching: set[tuple[int, int, int]],
) -> list[str]:
    """Build KAN-72 workload facts for the scheduling model."""
    lines: list[str] = []

    for teacher_id, workload in sorted(workloads.items()):
        limits = (
            ("max_daily_slots", workload.max_daily_slots),
            ("max_teaching_days", workload.max_teaching_days),
            ("max_consecutive_slots", workload.max_consecutive_slots),
        )
        for predicate, value in limits:
            if value is not None:
                lines.append(f"{predicate}({teacher_id},{value}).")

        if workload.preferred_part_of_day is not None:
            for (day, index), (start, _) in sorted(slots.items()):
                part = "morning" if start < time(13, 0) else "afternoon"
                if part == workload.preferred_part_of_day:
                    lines.append(
                        f"prefers_part_slot({teacher_id},{day},{index})."
                    )

    # External teaching is distinct from unavailable time.
    for teacher_id, day, index in sorted(external_teaching):
        if teacher_id in workloads:
            lines.append(f"external_teaching({teacher_id},{day},{index}).")

    # Consecutive slots must also be contiguous in actual clock time.
    if any(w.max_consecutive_slots is not None for w in workloads.values()):
        for (day, index), (_, end) in sorted(slots.items()):
            following = slots.get((day, index + 1))
            if following is not None and end == following[0]:
                lines.append(f"next_slot({day},{index},{index + 1}).")

    return lines

def lock_timetable_rooms(session: Session) -> None:
    """Serialize timetable generation and manual edits in PostgreSQL.

    Acquire shared room locks in a consistent order and hold them
    until the surrounding database transaction finishes.
    """
    session.scalars(
        select(Room).order_by(Room.id).with_for_update()
    ).all()
    

def build_problem(
    session: Session,
    degree_id: int,
    semester_id: int | None,
    manual_edit: bool = False,
    exclude_session_id: int | None = None,
) -> Problem:
    query = select(Course).options(
        selectinload(Course.teachers),
        selectinload(Course.meetings),
    ).where(
        Course.degree_id == degree_id
    ).order_by(Course.id)
    if semester_id is not None:
        query = query.where(Course.semester_id == semester_id)
    courses = list(session.scalars(query).all())
    rooms = list(session.scalars(select(Room).order_by(Room.id)).all())

    config = session.get(SlotConfig, 1)
    if config is None:
        # Same defaults as KAN-14, 
        config = SlotConfig(id=1, working_days="[0,1,2,3,4]",
                            start_time=time(9, 0), end_time=time(18, 0),
                            block_minutes=30)
        # Use in-memory defaults without inserting configuration during generation.
    grid = _build_grid(config)
    slots: dict[tuple[int, int], tuple[time, time]] = {}
    for day_name, blocks in grid.items():
        weekday = WEEKDAY_NAMES.index(day_name)
        for block in blocks:
            slots[(weekday, block.index)] = (
                time.fromisoformat(block.start), time.fromisoformat(block.end)
            )

    # KAN-53: minimum 15-minute travel buffer, rounded up to whole slots.
    buffer_slots = (15 + config.block_minutes - 1) // config.block_minutes
    lines: list[str] = [f"buffer_slots({buffer_slots})."]
    session_parts: dict[int, list[int]] = {}
    lengths_in_use: set[int] = set()
    for c in courses:
        # KAN-52/KAN-78: part(C,B,N) — N weekly sessions of B consecutive blocks.
        parts = [     
            meeting.duration_minutes // config.block_minutes
            for meeting in c.meetings ]
        session_parts[c.id] = parts
        lengths_in_use.update(parts)
        lines.extend((
            f"course({c.id},{c.weekly_hours}).",
            f"students({c.id},{c.enrolled_students}).",
            f"group({c.id},{c.semester_id}).",
        ))

        for index, meeting in enumerate(c.meetings, start=1):
            duration_blocks = meeting.duration_minutes // 60
            lines.append(
                f"meeting({c.id},{index},{duration_blocks})."
            )

        if c.requires_lab:
            lines.append(f"requires_lab({c.id}).")
        if c.requires_computers:
            lines.append(f"requires_computers({c.id}).")
        if c.requires_projector:
            lines.append(f"requires_projector({c.id}).")

        for teacher in c.teachers:
            lines.append(f"teaches({teacher.id},{c.id}).")
    for r in rooms:
        lines.append(f"room({r.id},{r.capacity}).")
        if r.is_lab:
            lines.append(f"is_lab({r.id}).")
        if r.has_computers:
            lines.append(f"has_computers({r.id}).")
        if r.has_projector:
            lines.append(f"has_projector({r.id}).")
        if r.has_computers:
            lines.append(f"has_computers({r.id}).")
    for day, index in slots:
        lines.append(f"slot({day},{index}).")
    # fits(B,D,S): a session of B blocks can start at (D,S) without running past
    # the end of the day or across a gap in the grid (e.g. the lunch break).
    for blocks in sorted(lengths_in_use):
        lines.extend(f"fits({blocks},{day},{index})." for day, index in start_slots(slots, blocks))

    # Generation replaces selected courses. Manual editing preserves
    # every existing session except the session being updated.
    selected_ids = {c.id for c in courses}
    external = session.scalars(
        select(ScheduleSession)
        .options(selectinload(ScheduleSession.course).selectinload(Course.teachers))
    ).all()
    busy: set[str] = set()
    busy_rooms: set[tuple[int, int, int]] = set()
    busy_teachers: set[tuple[int, int, int]] = set()
    busy_groups: set[tuple[int, int, int]] = set()
    external_teaching: set[tuple[int, int, int]] = set()
    existing_sessions: list[ScheduleSession] = []
    for existing in external:
        if manual_edit:
            if existing.id == exclude_session_id:
                continue
        elif existing.course_id in selected_ids:
            continue

        if manual_edit:
            existing_sessions.append(existing)

        for (day, index), (start, end) in slots.items():
            if existing.weekday != day:
                continue
            if _minute(existing.start_time) >= _minute(end) or _minute(existing.end_time) <= _minute(start):
                continue
            if existing.room_id is not None:
                busy.add(f"busy_room({existing.room_id},{day},{index}).")
                busy_rooms.add((existing.room_id, day, index))
            for teacher in existing.course.teachers:
                busy.add(f"busy_teacher({teacher.id},{day},{index}).")
                busy_teachers.add((teacher.id, day, index))
                external_teaching.add((teacher.id, day, index))
            busy.add(f"busy_group({existing.course.semester_id},{day},{index}).")
            busy_groups.add((existing.course.semester_id, day, index))
    # KAN-57: unavailable ranges reuse the busy_teacher hard constraint;
    # preferred ranges feed the prefers_slot soft constraint in model.lp.
    teacher_ids = {teacher.id for c in courses for teacher in c.teachers}
    entries = list(session.scalars(
        select(TeacherAvailability).where(TeacherAvailability.teacher_id.in_(teacher_ids))
    )) if teacher_ids else []
    preferences = list(session.scalars(
        select(TeacherPreferences).where(
            TeacherPreferences.teacher_id.in_(teacher_ids)
        )
    )) if teacher_ids else []

    workloads = workload_limits(preferences, config.block_minutes)

    unavailable, preferred = availability_slots(entries, slots)
    for teacher_id, day, index in unavailable:
        busy.add(f"busy_teacher({teacher_id},{day},{index}).")
    busy_teachers |= unavailable
    lines.extend(sorted(busy))
    lines.extend(sorted(f"prefers_slot({t},{d},{s})." for t, d, s in preferred))
    lines.extend(workload_facts(workloads, slots, external_teaching))
    group_capacity = {c.semester_id: len(slots) for c in courses}
    return Problem(
        courses, rooms, slots, "\n".join(lines), group_capacity,
        busy_rooms=busy_rooms, busy_teachers=busy_teachers, busy_groups=busy_groups,
        buffer_slots=buffer_slots,
        session_parts=session_parts,
        unavailable_teachers=unavailable, preferred_slots=preferred,
        block_minutes=config.block_minutes,
        teacher_workloads=workloads,
        external_teaching=external_teaching,
        existing_sessions=existing_sessions,
    )
