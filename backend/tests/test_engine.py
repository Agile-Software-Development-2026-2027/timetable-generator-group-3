"""KAN-15 pure Clingo hard-constraint and partial scheduling tests."""
import re
from types import SimpleNamespace

from app.engine.engine import solve
from app.engine.facts import Problem


def _one_block_sessions(facts):
    """Add the KAN-52 facts for courses written as course(C,H).

    These tests predate multi-block sessions: each course has H sessions of
    one block, and a session can start in any slot of the grid.
    """
    courses = re.findall(r"course\((\d+),(\d+)\)\.", facts)
    slots = re.findall(r"slot\((\d+),(\d+)\)\.", facts)
    extra = []
    for course_id, hours in courses:
        if f"sessions({course_id}," in facts:
            continue
        extra.append(f"sessions({course_id},{hours}). duration({course_id},1).")
        extra.extend(f"start_ok({course_id},{day},{slot})." for day, slot in slots)
    return facts + "\n" + "\n".join(extra)


def make_problem(facts, ids_hours, slots, rooms=(1,)):
    courses = []
    meeting_facts = []

    for course_id, hours in ids_hours:
        if hours == 2:
            durations = [120]
        elif hours == 3:
            durations = [180]
        elif hours == 4:
            durations = [120, 120]
        elif hours == 5:
            durations = [120, 180]
        elif hours == 6:
            durations = [180, 180]
        else:
            raise ValueError(f"Unsupported weekly hours: {hours}")

        meetings = []

        for index, duration in enumerate(durations, start=1):
            meetings.append(
                SimpleNamespace(duration_minutes=duration)
            )
            meeting_facts.append(
                f"meeting({course_id},{index},{duration // 60})."
            )

        courses.append(
            SimpleNamespace(
                id=course_id,
                semester_id=1,
                weekly_hours=hours,
                meetings=meetings,
            )
        )

    facts = facts + "\n" + "\n".join(meeting_facts)

    return Problem(
        courses=courses,
        rooms=list(rooms),
        slots={
            (day, s): (None, None)
            for day in {
                int(value)
                for value in re.findall(r"slot\((\d+),", facts)
            }
            for s in range(slots)
        },
        facts=facts,
        group_capacity={1: slots},
    )


def make_block_problem(facts, meetings, slots_per_day, rooms=(1,)):
    courses = []
    meeting_facts = []
    session_parts = {}
    course_facts = []
    slot_facts = []

    for course_id, meeting_count, duration_blocks in meetings:
        durations = [duration_blocks * 60] * meeting_count
        course_meetings = [
            SimpleNamespace(duration_minutes=duration)
            for duration in durations
        ]

        weekly_hours = meeting_count * duration_blocks

        courses.append(
            SimpleNamespace(
                id=course_id,
                semester_id=1,
                weekly_hours=weekly_hours,
                meetings=course_meetings,
            )
        )

        session_parts[course_id] = [duration_blocks] * meeting_count
        course_facts.append(f"course({course_id},{weekly_hours}).")

        for index in range(1, meeting_count + 1):
            meeting_facts.append(
                f"meeting({course_id},{index},{duration_blocks})."
            )

    for slot in range(slots_per_day):
        slot_facts.append(f"slot(0,{slot}).")

    all_facts = "\n".join(
        [facts, *course_facts, *meeting_facts, *slot_facts]
    )

    return Problem(
        courses=courses,
        rooms=list(rooms),
        slots={
            (0, slot): (None, None)
            for slot in range(slots_per_day)
        },
        facts=all_facts,
        group_capacity={1: slots_per_day},
        session_parts=session_parts,
    )
    

def test_model_schedules_exact_blocks_and_eligible_rooms():
    facts = """
    course(1,2). course(2,2).
    students(1,80). students(2,20).
    requires_projector(1). requires_lab(2).
    room(1,100). has_projector(1).
    room(2,40). is_lab(2).
    group(1,1). group(2,1).
    slot(0,0). slot(0,1). slot(0,2). slot(0,3).
    """
    result = solve(make_problem(facts, [(1,2),(2,2)], 4, rooms=(1,2)))
    assert result is not None
    assert len(result.assignments) == 2
    assert result.scheduled_ids == {1,2}
    assert {a.room_id for a in result.assignments if a.course_id == 1} == {1}
    assert {a.room_id for a in result.assignments if a.course_id == 2} == {2}
    assert len({(a.day,a.slot) for a in result.assignments}) == 2
    

def test_insufficient_group_slots_produces_complete_course_partial():
    facts = """
    course(1,2). course(2,2).
    students(1,20). students(2,20).
    room(1,100). group(1,1). group(2,1).
    slot(0,0). slot(0,1). slot(0,2).
    """
    result = solve(make_problem(facts, [(1,2),(2,2)], 3))
    assert result is not None
    assert len(result.scheduled_ids) == 1
    assert len(result.assignments) == 1


def test_fixed_room_reservation_is_respected():
    facts = """
    course(1,2). students(1,20). group(1,1).
    room(1,40).
    slot(0,0). slot(0,1). slot(0,2).
    busy_room(1,0,0).
    """
    result = solve(make_problem(facts, [(1,2)], 3))
    assert result is not None
    assert len(result.assignments) == 1
    assert result.assignments[0].slot == 1
    

# KAN-53: Separate rooms require a free travel slot for the same student group.
def test_room_transition_blocks_back_to_back_different_rooms():
    facts = """
    course(1,2). course(2,2).
    students(1,20). students(2,20).
    group(1,1). group(2,1).
    room(1,40). is_lab(1).
    room(2,40). has_projector(2).
    requires_lab(1). requires_projector(2).
    slot(0,0). slot(0,1). slot(0,2). slot(0,3).
    buffer_slots(1).
    """
    result = solve(make_problem(facts, [(1,2), (2,2)], 4, rooms=(1,2)))

    assert result is not None
    assert len(result.scheduled_ids) == 1


# KAN-53: Consecutive classes in the same room require no travel buffer.
def test_room_transition_allows_back_to_back_same_room():
    facts = """
    course(1,2). course(2,2).
    students(1,20). students(2,20).
    group(1,1). group(2,1).
    room(1,40).
    slot(0,0). slot(0,1). slot(0,2). slot(0,3).
    buffer_slots(1).
    """
    result = solve(make_problem(facts, [(1,2), (2,2)], 4))

    assert result is not None
    assert result.scheduled_ids == {1,2}
    assert len(result.assignments) == 2
    assert {a.slot for a in result.assignments} == {0,2}
    assert {a.room_id for a in result.assignments} == {1}
    

# KAN-53: One complete free slot permits a change between different rooms.
def test_room_transition_allows_gap_between_different_rooms():
    facts = """
    course(1,2). course(2,2).
    students(1,20). students(2,20).
    group(1,1). group(2,1).
    room(1,40). is_lab(1).
    room(2,40). has_projector(2).
    requires_lab(1). requires_projector(2).
    slot(0,0). slot(0,1). slot(0,2). slot(0,3). slot(0,4).
    buffer_slots(1).
    """
    result = solve(make_problem(facts, [(1,2), (2,2)], 5, rooms=(1,2)))

    assert result is not None
    assert result.scheduled_ids == {1,2}
    assert len(result.assignments) == 2
    assert {a.room_id for a in result.assignments} == {1,2}

    slots = sorted(a.slot for a in result.assignments)
    assert slots == [0,3]
    

# KAN-53: Travel buffers apply only to the same student group.
def test_room_transition_allows_different_groups():
    facts = """
    course(1,2). course(2,2).
    students(1,20). students(2,20).
    group(1,1). group(2,2).
    room(1,40). is_lab(1).
    room(2,40). has_projector(2).
    requires_lab(1). requires_projector(2).
    slot(0,0). slot(0,1).
    buffer_slots(1).
    """
    result = solve(make_problem(facts, [(1,2), (2,2)], 2, rooms=(1,2)))

    assert result is not None
    assert result.scheduled_ids == {1, 2}
    assert len(result.assignments) == 2

# KAN-53: Room transitions on separate days require no buffer.
def test_room_transition_allows_different_days():
    facts = """
    course(1,2). course(2,2).
    students(1,20). students(2,20).
    group(1,1). group(2,1).
    room(1,40). is_lab(1).
    room(2,40). has_projector(2).
    requires_lab(1). requires_projector(2).
    slot(0,0). slot(0,1).
    slot(1,0). slot(1,1).
    buffer_slots(1).
    """
    result = solve(make_problem(facts, [(1,2), (2,2)], 2, rooms=(1,2)))

    assert result is not None
    assert result.scheduled_ids == {1, 2}
    assert len(result.assignments) == 2
    assert {a.day for a in result.assignments} == {0, 1}


# KAN-52: a 2-block course gets one session spanning two consecutive slots.
def test_two_block_course_gets_one_session_over_consecutive_slots():
    facts = "students(1,20). group(1,1). room(1,40)."
    result = solve(make_block_problem(facts, [(1, 1, 2)], slots_per_day=4))

    assert result is not None
    assert result.scheduled_ids == {1}
    assert len(result.assignments) == 1  # one session, not two 1-block entries
    assert result.assignments[0].slot <= 2  # slots S and S+1 both exist


# KAN-52: a 2-block course never starts in the last slot of the day.
def test_two_block_course_never_starts_in_last_slot():
    # Slots 0 and 1 are taken in the only room, so slot 2 (the last one)
    # would be the only free start: the course cannot be scheduled.
    facts = """
    students(1,20). group(1,1). room(1,40).
    busy_room(1,0,0). busy_room(1,0,1).
    """
    result = solve(make_block_problem(facts, [(1, 1, 2)], slots_per_day=3))

    assert result is not None
    assert result.scheduled_ids == set()
    assert result.assignments == []


# KAN-52: two sessions of the same course on the same day never overlap.
def test_sessions_of_same_course_do_not_overlap():
    facts = "students(1,20). group(1,1). room(1,40). room(2,40)."
    result = solve(make_block_problem(
        facts, [(1, 2, 2)], slots_per_day=4, rooms=(1, 2),
    ))

    assert result is not None
    assert result.scheduled_ids == {1}
    covered = [(a.day, a.slot + offset) for a in result.assignments for offset in (0, 1)]
    assert len(covered) == len(set(covered)) == 4


# KAN-52: a fixed reservation on the second block of a session also blocks it.
def test_busy_slot_blocks_every_block_of_a_session():
    facts = """
    students(1,20). group(1,1). room(1,40).
    busy_room(1,0,1).
    """
    result = solve(make_block_problem(facts, [(1, 1, 2)], slots_per_day=4))

    assert result is not None
    assert result.scheduled_ids == {1}
    assert result.assignments[0].slot == 2  # starting at 0 would cover slot 1


# KAN-52: group clashes are checked on every block, not only on start slots.
def test_group_clash_is_checked_on_every_block():
    facts = """
    students(1,20). students(2,20).
    group(1,1). group(2,1).
    room(1,40). room(2,40).
    """
    result = solve(make_block_problem(
        facts, [(1, 1, 2), (2, 1, 2)], slots_per_day=4, rooms=(1, 2),
    ))

    assert result is not None
    assert result.scheduled_ids == {1, 2}
    blocks = [(a.day, a.slot + offset) for a in result.assignments for offset in (0, 1)]
    assert len(set(blocks)) == 4


# KAN-52 + KAN-53: the travel buffer counts from the END of a multi-block session.
def test_room_transition_buffer_counts_from_end_of_session():
    facts = """
    students(1,20). students(2,20).
    group(1,1). group(2,1).
    room(1,40). is_lab(1). requires_lab(1).
    room(2,40). has_projector(2). requires_projector(2).
    buffer_slots(1).
    """
    # 2 + 1 (buffer) + 2 = 5 slots are needed; 4 are not enough.
    too_short = solve(make_block_problem(
        facts, [(1, 1, 2), (2, 1, 2)], slots_per_day=4, rooms=(1, 2),
    ))
    assert too_short is not None
    assert len(too_short.scheduled_ids) == 1

    enough = solve(make_block_problem(
        facts, [(1, 1, 2), (2, 1, 2)], slots_per_day=5, rooms=(1, 2),
    ))
    assert enough is not None
    assert enough.scheduled_ids == {1, 2}
    assert sorted(a.slot for a in enough.assignments) == [0, 3]
