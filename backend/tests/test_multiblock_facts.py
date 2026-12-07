"""KAN-52/KAN-78: session length facts (part, fits) built from the grid."""
from datetime import time

import pytest

from app.engine.facts import start_slots


def _grid(day_slots):
    """Build {(day, index): (start, end)} with 1-hour blocks from 09:00."""
    return {
        (day, index): (time(9 + index), time(10 + index))
        for day, count in day_slots.items()
        for index in range(count)
    }


def test_start_slots_never_cross_the_end_of_the_day():
    slots = _grid({0: 3, 1: 1})

    assert start_slots(slots, 1) == [(0, 0), (0, 1), (0, 2), (1, 0)]
    assert start_slots(slots, 2) == [(0, 0), (0, 1)]
    assert start_slots(slots, 3) == [(0, 0)]
    assert start_slots(slots, 4) == []


def test_start_slots_never_cross_a_gap_in_the_grid():
    slots = _grid({0: 4})
    # Lunch break: slot 2 starts at 12:00 but slot 1 ends at 11:00.
    slots[(0, 2)] = (time(12), time(13))
    slots[(0, 3)] = (time(13), time(14))

    assert start_slots(slots, 2) == [(0, 0), (0, 2)]
