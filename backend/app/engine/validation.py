"""Independent validation of an ASP solution before replacing database rows."""
from __future__ import annotations

from collections import Counter

from app.engine.engine import Solution
from app.engine.facts import Problem


class InvalidScheduleError(ValueError):
    """Clingo returned an assignment that violates scheduling rules."""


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
