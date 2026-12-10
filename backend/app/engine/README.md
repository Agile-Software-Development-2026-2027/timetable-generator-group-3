# Timetable Engine — ASP Encoding Guide (KAN-35)

This document explains the Answer Set Programming (ASP) strategy agreed by the
team for the scheduling engine. Read it before starting KAN-15.

---

## Why ASP / Clingo

The timetable problem is a **Constraint Satisfaction Problem** (CSP): given a
set of courses, rooms and time slots, find an assignment that satisfies all
hard rules. ASP solvers like Clingo handle CSPs declaratively — you describe
*what* is forbidden, not *how* to search. This makes the constraints easy to
read, test and extend without touching the search algorithm.

---

## Key concepts

### Atoms

The building blocks of the model are **ground atoms** (facts about the world):

| Atom | Meaning |
|------|---------|
| `course("algorithms", 2)` | Course *algorithms* needs 2 weekly hours |
| `room("MT1", 110)` | Room *MT1* has capacity 110 |
| `slot("mon", 0)` | Slot 0 on Monday (09:00–10:00) |
| `assign("algorithms", "MT1", "mon", 0)` | *algorithms* is placed in MT1 at Mon 09:00 |

Facts come from the database at runtime. The solver chooses which `assign`
atoms to include in the answer set.

### Rules

```lp
% Choice rule: for each course C with H weekly hours,
% pick exactly H (room, day, slot) combinations.
{ assign(C, R, D, S) : room(R, _), slot(D, S) } = H :-
    course(C, H).
```

This is the **generator** — it tells Clingo to enumerate all possible
ways to assign a course to H slots. The constraints below prune the invalid
ones.

### Hard constraints (integrity constraints)

Constraints start with `:-` and mean *"this situation must never occur"*.

```lp
% A room cannot host two different courses at the same (day, slot).
:- assign(C1, R, D, S), assign(C2, R, D, S), C1 != C2.

% The same course cannot appear twice at the same (day, slot).
:- assign(C, R1, D, S), assign(C, R2, D, S), R1 != R2.
```

For the full engine (KAN-15 / KAN-16) add these additional constraints:

```lp
% Teacher cannot teach two courses at the same (day, slot).
:- assign(C1, _, D, S), assign(C2, _, D, S),
   teaches(T, C1), teaches(T, C2), C1 != C2.

% Student group clash: courses in the same degree/year/semester
% cannot overlap.
:- assign(C1, _, D, S), assign(C2, _, D, S), C1 != C2,
   same_group(C1, C2).

% Room capacity must cover enrolled students.
:- assign(C, R, _, _),
   course_students(C, N), room(R, Cap), Cap < N.

% Lab requirement.
:- assign(C, R, _, _), requires_lab(C), not is_lab(R).

% Projector requirement.
:- assign(C, R, _, _), requires_projector(C), not has_projector(R).

% Computer requirement (KAN-65).
:- assign(C, R, _, _), requires_computers(C), not has_computers(R).
```

### Soft constraints / optimisation (KAN-41)

Soft constraints use `#minimize` with a cost and a priority level:

```lp
% Penalise gaps within a student group's day (lower priority = nice-to-have).
gap(C1, C2, D) :-
    assign(C1, _, D, S1), assign(C2, _, D, S2),
    same_group(C1, C2), S2 > S1 + 1.
#minimize { 1, C1, C2, D : gap(C1, C2, D) }.
```

Priority levels in `model.lp` (a higher level always wins over a lower one):

| Level | Rule | Story |
|-------|------|-------|
| @4 | Maximise scheduled hours (partial mode only) | KAN-15 |
| @3 | Spread a course's sessions over different days | KAN-55 |
| @2 | Use the slots teachers marked as preferred | KAN-57 |
| @2 | Minimise idle slots between student sessions | KAN-41 |
| @2 | Honour preferred teaching part of day | KAN-72 |
| @1 | Use the smallest room that fits the group | KAN-16 |
| @1 | Avoid the first and last teaching blocks of each day | KAN-56 |
| @1 | Prefer one room per course per week | KAN-64 |

Scheduled hours stay at the top, so no preference ever makes the partial
solver drop a course. KAN-41 student gap minimisation at @2 takes
precedence over KAN-64 room consistency at @1.

KAN-64 penalises each additional distinct room used by a course during
the week. A course using N distinct rooms incurs a penalty of N-1.
Alternative rooms remain permitted whenever necessary.

The room_changes API metric counts extra rooms per course rather than
consecutive room transitions. Room fit, edge slots and room consistency
share priority @1 and may trade off against each other.

KAN-56 penalises each occupied first or last teaching block of a day
at priority @1. Daily minimum and maximum slot indices identify the
actual day boundaries without treating lunch breaks as additional edges.
The constraint uses `occupies/4`, so every block of a multi-block session
is considered. Edge slots remain available when needed.

For the KAN-41 `edge_slots` quality metric, count distinct occupied
(course, day, slot) tuples at the first or last slot of each day.
A single-slot day counts only once per course.

KAN-55 counts every extra session of a course on the same day, so a day with
k sessions costs k-1:

```lp
starts(C,D,S) :- assign(C,_,D,S).
same_day(C,D,S2) :- starts(C,D,S1), starts(C,D,S2), S1 < S2.
#minimize { 1@3,C,D,S : same_day(C,D,S) }.
```

`starts/3` drops the room before pairing the sessions. Pairing `assign/4`
directly grounds every room and slot combination and made the solver noticeably
slower on the real data.

---

## How to run the spike

```bash
cd backend
python -m app.engine.spike
```

Expected output:

```
SATISFIABLE — found a valid assignment:

  Course         Room   Day    Slot
  ------------------------------------------
  algorithms     MT2    mon    11:00-12:00
  algorithms     MT2    tue    11:00-12:00
  databases      MT1    mon    09:00-10:00
  databases      MT1    mon    11:00-12:00
  databases      MT2    mon    10:00-11:00

Total assignments: 5
Expected assignments: 5  ✓
```

---

## How the full engine will work (KAN-15)

```
Database → Python → ASP facts string → Clingo.solve() → parse atoms → save schedule_session rows
```

1. **Python reads** courses, rooms, teachers, `slot_config` from the DB.
2. **Python builds** a string of ASP facts (same pattern as `spike.py::build_facts()`).
3. **Python loads** `app/engine/model.lp` (the rules and constraints).
4. **Clingo solves**: finds the first answer set satisfying all hard constraints.
5. **Python parses** the `assign/4` atoms from the answer set.
6. **Python writes** one `schedule_session` row per atom.
7. **Python returns** `{status, sessions_created, unscheduled}` to the FastAPI endpoint.

The `.lp` file contains only rules and constraints (no facts) — facts are
injected at runtime from the database so the model never needs to change when
the data changes.

---

## Files

| File | Purpose |
|------|---------|
| `spike.py` | Working minimal example (KAN-35, this story) |
| `model.lp` | Full ASP model (KAN-15, Sprint 2) — rules + hard constraints |
| `engine.py` | Python wrapper: reads DB, calls Clingo, writes sessions (KAN-15) |
| `README.md` | This file |

---

## Agreed encoding decisions

- Facts use **quoted string identifiers** (`"algorithms"`, `"MT1"`) to avoid
  Clingo atom-name restrictions with spaces or special characters.
- Slots are identified by **(day_string, slot_index)** pairs — the index maps
  directly to `SlotConfig.grid[day][index]`.
- The model targets **one answer set** (`--models=1`). Finding the optimal
  solution (soft constraints) uses `--models=0` with `#minimize`.
- Teacher–session linking is implicit: the `teaches(Teacher, Course)` fact is
  derived from `course_teacher` rows. There is no `teacher_id` on
  `schedule_session` — the teacher is inferred via the course.

---

## Multi-block sessions (KAN-52)

A session can last several consecutive grid blocks (for example a 2-hour
lesson on a 30-minute grid covers 4 blocks). `facts.py` emits, per course:

| Fact | Meaning |
|------|---------|
| `duration(C, B)` | One session of C lasts B consecutive blocks (`session_duration_minutes / block_minutes`, 60 minutes until KAN-51 adds the column) |
| `sessions(C, N)` | C has N sessions per week (`weekly_hours * 60 / session_duration_minutes`) |
| `start_ok(C, D, S)` | A session of C may start at slot S of day D: blocks S..S+B-1 exist on D with no gap between them |

In `model.lp`, `assign(C, R, D, S)` is the **start slot** of a session and
each course gets exactly N of them. The derived atom

```prolog
occupies(C, R, D, S..S+B-1) :- assign(C, R, D, S), duration(C, B).
```

covers every block of a session. All hard constraints (room, group and
teacher clashes, `busy_*` reservations, the KAN-53 travel buffer) are written
on `occupies/4`, so new constraints (availability, workload, soft
preferences) should use `occupies/4` too, not `assign/4`.

`validation.py` and `reasons.py` expand each assignment into its blocks with
`Problem.covered_slots()`, and generation saves one `schedule_session` row per
session with its real start and end time (e.g. 09:00–11:00).

## Performance benchmarking (KAN-80)

The benchmark measures the production ASP engine on the JSON seed datasets
using an isolated, in-memory SQLite database. It does not write to the
configured application database or require changes to the database schema.

### Running the benchmark

From the `backend/` directory, with the virtual environment activated:

```bash
# Benchmark every available seed dataset independently.
python -m app.engine.benchmark

# Generate degrees sequentially, preserving earlier schedules.
python -m app.engine.benchmark --scenario sequential

# Benchmark one selected dataset.
python -m app.engine.benchmark --file app/seed/data/mathematics.json

# Export machine-readable results.
python -m app.engine.benchmark --json-output benchmark-baseline.json

# Run the automated benchmark tests.
python -m pytest tests/test_benchmark.py -q
```

The `--file` argument can be repeated to select multiple datasets.
By default, all JSON files in the seed data directory are loaded.

### Benchmark scenarios

- **Independent:** Each degree is generated without existing timetable
  reservations, using the room pool loaded from all selected datasets.
- **Sequential:** Degrees are generated in alphabetical order. Previously
  generated sessions are preserved so that subsequent degrees respect
  existing room and teacher reservations.

Both scenarios use the production fact builder, solver and independent
schedule validator. A returned invalid schedule causes the benchmark to fail.

Sequential results are order-dependent and do not represent simultaneous
global optimization across all degrees.

### Reported measurements

For each degree, the benchmark reports:

- Number of courses, rooms and available timetable slots.
- Expected and generated sessions.
- Scheduled and unscheduled courses.
- Fact-building and total generation time.
- Ground atoms and rules for each strict or partial solver attempt.
- Grounding and solving duration.
- Time to the first model and the best model found.
- Number of models found and timeout status.
- Optimization cost and whether optimality was proven.
- Student gaps, same-day sessions, edge slots and extra rooms.

Model arrival times are measured from the beginning of each solver attempt,
including grounding. Generation time includes fact building and solving,
but excludes schedule validation and persistence.

A timeout without a model is reported separately from an infeasible result.
A complete timetable can still have a timeout if the solver finds a valid
solution but does not finish optimization within its allocated time.

The JSON report includes Python and Clingo versions, platform information,
CPU information, the solver budget and SHA-256 hashes of the selected
datasets to support reproducible comparisons.

### Preliminary baseline (before optimization)

Measured on Windows with Python 3.12.3 and Clingo 5.8.3, using the
existing 7-second solver budget and the four seed datasets available
at base commit `271d617`.

All selected datasets were loaded into an isolated SQLite database,
providing a shared pool of 22 rooms and 90 weekly timetable slots.

Independent generation:

| Degree | Courses | Ground atoms | Ground rules | Grounding (s) | Solving (s) | First model (s) | Best model (s) | Generation (s) | Scheduled |
|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|
| AI and Computer Science | 14 | 64,578 | 2,889,241 | 7.047 | 8.640 | N/A | N/A | 15.750 | 0/14 |
| Mathematics | 3 | 10,787 | 193,223 | 0.344 | 7.109 | 0.438 | 7.422 | 7.469 | 3/3 |
| Physics | 6 | 21,311 | 392,840 | 0.703 | 7.172 | 1.469 | 7.484 | 7.906 | 6/6 |
| Software Engineering | 3 | 13,457 | 320,903 | 0.844 | 7.172 | 1.172 | 6.610 | 8.016 | 3/3 |

Summary:

| Metric | Independent | Sequential |
|---|---:|---:|
| Complete degrees | 3/4 | 3/4 |
| Scheduled courses | 12/26 | 12/26 |
| Generated sessions | 59/130 | 59/130 |
| Unscheduled courses | 14 | 14 |
| Degrees reaching solver timeout | 4 | 4 |
| Degrees with proven optimality | 0 | 0 |
| Total generation time (s) | 39.141 | 38.453 |

### Preliminary findings

- AI and Computer Science produces approximately 2.89 million ground
  rules, indicating substantial grounding complexity.
- Grounding is a significant bottleneck for the largest degree.
- The remaining degrees find complete timetables but spend most of their
  generation time searching for better solutions.
- The current solver wait budget does not deduct grounding time.
  Grounding and cancellation overhead can therefore cause total
  generation time to exceed the configured budget.
- AI and Computer Science times out before finding a model. This does
  not establish that the dataset is infeasible.
- All returned timetables passed independent schedule validation.

These measurements are preliminary single-run observations. Runtime and
best-found optimization costs can vary between runs.

The existing `SOLVER_BUDGET_SECONDS = 7.0` and ASP encoding are deliberately
preserved in the benchmark implementation. Performance optimization and
budget selection will be addressed separately.

The final before-and-after comparison must be repeated on the expanded
KAN-79 dataset using identical datasets, benchmark scenarios, hardware
and software versions. Multiple runs should be used to assess timing
variability.
