"""Independent validation of an ASP solution before replacing database rows."""
from __future__ import annotations

from collections import Counter
from datetime import time

from app.engine.engine import Solution
from app.engine.facts import Problem
from app.models import Course, Room
from app.slot_config import WEEKDAY_NAMES


class InvalidScheduleError(ValueError):
    """Clingo returned an assignment that violates scheduling rules."""


def room_conflicts(course, room) -> list[str]:
    """Return all hard room eligibility conflicts."""
    conflicts = []

    if room.capacity < course.enrolled_students:
        conflicts.append(
            f"Room capacity too small for course {course.id}."
        )

    if course.requires_lab and not room.is_lab:
        conflicts.append(
            f"Course {course.id} requires a laboratory."
        )

    if course.requires_projector and not room.has_projector:
        conflicts.append(
            f"Course {course.id} requires a projector."
        )

    # KAN-65: used by the solver check and by manual edits (KAN-61).
    if course.requires_computers and not room.has_computers:
        conflicts.append(
            f"Course {course.id} requires computers."
        )

    return conflicts


def violates_room_transition(
    first_slot: int,
    first_room: int,
    second_slot: int,
    second_room: int,
    buffer_slots: int,
) -> bool:
    """Check the existing KAN-53 room-transition rule."""
    return (
        first_room != second_room
        and abs(second_slot - first_slot) <= buffer_slots
    )


def _check_session_fits(
    problem: Problem, course_id: int, covered: list[tuple[int, int]]
) -> None:
    """Every block of a session must exist and follow the previous one without a gap."""
    for index, slot in enumerate(covered):
        if slot not in problem.slots:
            raise InvalidScheduleError(
                f"Course {course_id}: slot {slot} of the session does not exist."
            )
        if index == 0:
            continue
        previous_end = problem.slots[covered[index - 1]][1]
        current_start = problem.slots[slot][0]
        if None not in (previous_end, current_start) and previous_end != current_start:
            raise InvalidScheduleError(
                f"Course {course_id}: the session crosses a gap in the grid at {slot}."
            )


class ConsecutiveWorkloadError(InvalidScheduleError):
    """A teacher's consecutive teaching limit was exceeded."""


def _check_teacher_workloads(
    problem: Problem,
    occupied_teachers: set[tuple[int, int, int]],
) -> None:
    """KAN-72: independently validate hard teacher workload limits.

    External teaching contributes to workload, but unavailable time does not.
    Existing external-only violations may remain when new assignments do
    not worsen them.
    """
    for teacher_id, workload in problem.teacher_workloads.items():
        new_slots = {
            (day, slot)
            for tid, day, slot in occupied_teachers
            if tid == teacher_id
        }

        if not new_slots:
            continue

        external_slots = {
            (day, slot)
            for tid, day, slot in problem.external_teaching
            if tid == teacher_id
        }

        all_slots = new_slots | external_slots

        # Maximum teaching hours per day.
        if workload.max_daily_slots is not None:
            external_counts = Counter(day for day, _ in external_slots)
            daily_counts = Counter(day for day, _ in all_slots)

            for day, count in sorted(daily_counts.items()):
                limit = max(
                    workload.max_daily_slots,
                    external_counts[day],
                )

                if count > limit:
                    raise InvalidScheduleError(
                        f"Teacher {teacher_id} exceeds the maximum daily "
                        f"teaching workload on day {day}: "
                        f"{count} slots, allowed {limit}."
                    )

        # Maximum distinct teaching days.
        if workload.max_teaching_days is not None:
            external_days = {day for day, _ in external_slots}
            teaching_days = {day for day, _ in all_slots}

            limit = max(
                workload.max_teaching_days,
                len(external_days),
            )

            if len(teaching_days) > limit:
                raise InvalidScheduleError(
                    f"Teacher {teacher_id} exceeds the maximum teaching "
                    f"days: {len(teaching_days)}, allowed {limit}."
                )

        # Maximum consecutive teaching hours.
        if workload.max_consecutive_slots is not None:
            previous: tuple[int, int] | None = None
            run_length = 0
            run_has_new = False

            for current in sorted(all_slots):
                day, slot = current

                contiguous = (
                    previous is not None
                    and previous[0] == day
                    and previous[1] + 1 == slot
                    and previous in problem.slots
                    and current in problem.slots
                    and problem.slots[previous][1]
                    == problem.slots[current][0]
                )

                if not contiguous:
                    run_length = 0
                    run_has_new = False

                run_length += 1
                run_has_new = run_has_new or current in new_slots

                if (
                    run_has_new
                    and run_length > workload.max_consecutive_slots
                ):
                    raise ConsecutiveWorkloadError(
                        f"Teacher {teacher_id} exceeds the maximum "
                        f"consecutive teaching workload on day {day}: "
                        f"{run_length} slots, allowed "
                        f"{workload.max_consecutive_slots}."
                    )

                previous = current


def validate_solution(problem: Problem, solution: Solution) -> None:
    """Check meetings, room eligibility, overlaps and external reservations."""
    courses = {c.id: c for c in problem.courses}
    rooms = {r.id: r for r in problem.rooms}

    if len(courses) != len(problem.courses) or len(rooms) != len(problem.rooms):
        raise InvalidScheduleError("Duplicate course or room identifier.")

    if not solution.scheduled_ids <= courses.keys():
        raise InvalidScheduleError("Solution contains an unknown scheduled course.")

    assigned_meetings: Counter[tuple[int, int]] = Counter()
    occupied_course_slots: set[tuple[int, int, int]] = set()
    occupied_rooms: set[tuple[int, int, int]] = set()
    occupied_groups: set[tuple[int, int, int]] = set()
    occupied_teachers: set[tuple[int, int, int]] = set()

    for assignment in solution.assignments:
        course = courses.get(assignment.course_id)
        room = rooms.get(assignment.room_id)

        if course is None or assignment.course_id not in solution.scheduled_ids:
            raise InvalidScheduleError(
                f"Course {assignment.course_id} was not selected for scheduling."
            )

        if room is None:
            raise InvalidScheduleError(f"Room {assignment.room_id} does not exist.")

        if not 1 <= assignment.meeting_index <= len(course.meetings):
            raise InvalidScheduleError(
                f"Invalid meeting index for course {course.id}."
            )

        meeting = course.meetings[assignment.meeting_index - 1]
        expected_blocks = meeting.duration_minutes // 60

        if assignment.duration_blocks != expected_blocks:
            raise InvalidScheduleError(
                f"Course {course.id}, meeting {assignment.meeting_index}: "
                "incorrect meeting duration."
            )

        meeting_key = (course.id, assignment.meeting_index)
        assigned_meetings[meeting_key] += 1

        if assigned_meetings[meeting_key] > 1:
            raise InvalidScheduleError(
                f"Course {course.id}, meeting {assignment.meeting_index} "
                "has multiple assignments."
            )

        if room.capacity < course.enrolled_students:
            raise InvalidScheduleError(f"Room capacity too small for course {course.id}.")

        if course.requires_lab and not room.is_lab:
            raise InvalidScheduleError(f"Course {course.id} requires a laboratory.")

        if course.requires_projector and not room.has_projector:
            raise InvalidScheduleError(f"Course {course.id} requires a projector.")

        if course.requires_computers and not room.has_computers:
            raise InvalidScheduleError(f"Course {course.id} requires computers.")

        for offset in range(assignment.duration_blocks):
            slot_index = assignment.slot + offset

            if (assignment.day, slot_index) not in problem.slots:
                raise InvalidScheduleError(
                    f"Meeting of course {course.id} extends beyond available slots."
                )
            
            if offset > 0:
                previous_slot = problem.slots[(assignment.day, slot_index - 1)]
                current_slot = problem.slots[(assignment.day, slot_index)]
            
                if previous_slot[1] != current_slot[0]:
                    raise InvalidScheduleError(
                        f"Meeting of course {course.id} crosses a gap in the grid."
                    )

            course_slot = (course.id, assignment.day, slot_index)
            room_slot = (room.id, assignment.day, slot_index)
            group_slot = (course.semester_id, assignment.day, slot_index)

            if course_slot in occupied_course_slots:
                raise InvalidScheduleError(
                    f"Course {course.id} has overlapping meetings."
                )

            if room_slot in occupied_rooms or room_slot in problem.busy_rooms:
                raise InvalidScheduleError(
                    f"Room {room.id} has conflicting sessions."
                )

            if group_slot in occupied_groups or group_slot in problem.busy_groups:
                raise InvalidScheduleError(
                    f"Student group {course.semester_id} has conflicting sessions."
                )

            teacher_slots = {
                (teacher.id, assignment.day, slot_index)
                for teacher in course.teachers
            }

            if teacher_slots & (occupied_teachers | problem.busy_teachers):
                raise InvalidScheduleError(
                    f"Course {course.id} has a teacher conflict."
                )

            occupied_course_slots.add(course_slot)
            occupied_rooms.add(room_slot)
            occupied_groups.add(group_slot)
            occupied_teachers.update(teacher_slots)

    for course in problem.courses:
        expected_meetings = (
            len(course.meetings)
            if course.id in solution.scheduled_ids
            else 0
        )

        actual_meetings = sum(
            assigned_meetings[(course.id, index)]
            for index in range(1, len(course.meetings) + 1)
        )

        if actual_meetings != expected_meetings:
            raise InvalidScheduleError(
                f"Course {course.id}: expected {expected_meetings} meetings, "
                f"got {actual_meetings}."
            )
    _check_teacher_workloads(problem, occupied_teachers)



def validate_manual_session(
    problem: Problem,
    course: Course,
    room: Room | None,
    weekday: int,
    start_time: time,
    end_time: time,
) -> list[str]:
    """Collect hard-constraint conflicts for a proposed draft session."""
    conflicts: list[str] = []

    # Reuse the same room eligibility checks as automatic generation.
    if room is None:
        conflicts.append("A room must be assigned to the session.")
    else:
        conflicts.extend(room_conflicts(course, room))

    # A proposed session must occupy complete, consecutive grid blocks.
    if (
        start_time.tzinfo is not None
        or end_time.tzinfo is not None
        or start_time >= end_time
        or weekday not in range(7)
    ):
        conflicts.append("The session has an invalid day or time range.")
        return conflicts

    covered = sorted(
        (day, index)
        for (day, index), (start, end) in problem.slots.items()
        if day == weekday
        and start_time < end
        and end_time > start
    )

    if (
        not covered
        or problem.slots[covered[0]][0] != start_time
        or problem.slots[covered[-1]][1] != end_time
    ):
        conflicts.append(
            "The session must fit within the configured working "
            "days, hours and slot boundaries."
        )
        return conflicts

    try:
        _check_session_fits(problem, course.id, covered)
    except InvalidScheduleError:
        conflicts.append(
            "The session crosses a break or unavailable calendar slot."
        )
        return conflicts

    covered_set = set(covered)
    teacher_ids = {teacher.id for teacher in course.teachers}

    teacher_slots = {
        (teacher_id, day, index)
        for teacher_id in teacher_ids
        for day, index in covered
    }

    # KAN-57: reuse unavailable teacher slots.
    for teacher in course.teachers:
        if any(
            (teacher.id, day, index) in problem.unavailable_teachers
            for day, index in covered
        ):
            conflicts.append(
                f"Teacher {teacher.name} is unavailable during this session."
            )

    # Reuse the occupied slots and retain the original records so the
    # conflict messages identify the actual conflicting sessions.
    room_busy = room is not None and any(
        (room.id, day, index) in problem.busy_rooms
        for day, index in covered
    )

    group_busy = any(
        (course.semester_id, day, index) in problem.busy_groups
        for day, index in covered
    )

    teacher_busy = bool(
        teacher_slots & problem.external_teaching
    )

    for existing in problem.existing_sessions:
        if existing.weekday != weekday:
            continue

        overlaps = (
            start_time < existing.end_time
            and end_time > existing.start_time
        )

        same_group = (
            course.semester_id == existing.course.semester_id
        )

        day_name = WEEKDAY_NAMES[weekday]
        description = (
            f"{existing.course.name} on {day_name} "
            f"{existing.start_time:%H:%M}-{existing.end_time:%H:%M}"
        )

        if overlaps:
            if (
                room_busy
                and room is not None
                and existing.room_id == room.id
            ):
                conflicts.append(
                    f"Room {room.code} is already used by {description}."
                )

            if teacher_busy:
                for teacher in existing.course.teachers:
                    if teacher.id in teacher_ids:
                        conflicts.append(
                            f"Teacher {teacher.name} is already teaching "
                            f"{description}."
                        )

            if group_busy and same_group:
                conflicts.append(
                    f"The student group already has {description}."
                )

        elif (
            same_group
            and room is not None
            and existing.room_id is not None
            and existing.room_id != room.id
        ):
            existing_slots = {
                (day, index)
                for (day, index), (start, end) in problem.slots.items()
                if day == weekday
                and existing.start_time < end
                and existing.end_time > start
            }

            # Reuse the KAN-53 slot-based room-transition rule.
            buffer_conflict = any(
                violates_room_transition(
                    new_index,
                    room.id,
                    old_index,
                    existing.room_id,
                    problem.buffer_slots,
                )
                for _, new_index in covered_set
                for _, old_index in existing_slots
            )

            # Also protect against legacy sessions outside the grid.
            if existing.end_time <= start_time:
                gap = (
                    start_time.hour * 3600
                    + start_time.minute * 60
                    + start_time.second
                    - existing.end_time.hour * 3600
                    - existing.end_time.minute * 60
                    - existing.end_time.second
                )
            else:
                gap = (
                    existing.start_time.hour * 3600
                    + existing.start_time.minute * 60
                    + existing.start_time.second
                    - end_time.hour * 3600
                    - end_time.minute * 60
                    - end_time.second
                )

            if buffer_conflict or gap < 15 * 60:
                conflicts.append(
                    "A minimum 15-minute room-transition buffer "
                    f"is required between this session and {description}."
                )

    # KAN-72: preserve the existing teacher workload rules.
    try:
        _check_teacher_workloads(problem, teacher_slots)
    except InvalidScheduleError as error:
        conflicts.append(str(error))

    # Keep conflict messages unique while preserving their order.
    return list(dict.fromkeys(conflicts))
