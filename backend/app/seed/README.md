# Data Loader

Reusable seed loader for testing the Timetable Generator with multiple degree programmes.

## Datasets

JSON files in `data/` describe academic structures, courses, teachers and rooms.

| Dataset | Courses | Teachers | Rooms referenced |
|---|---:|---:|---:|
| AI & Computer Science | 14 | 17 | 19 |
| Mathematics | 19 | 6 | 3 |
| Software Engineering | 18 | 6 | 3 |
| Physics | 20 | 6 | 3 |
| Computer Engineering | 18 | 6 | 8 |
| Economics | 19 | 8 | 4 |
| Electronic Engineering | 19 | 6 | 7 |

The seven datasets contain 127 courses, 53 unique teachers and 20 unique rooms. On the default 30-minute grid, they represent 250 weekly sessions.

Rooms can be shared across degrees without duplication. Datasets reference existing rooms by code, and matching room definitions are reused.

Computer Engineering introduces `DEMO-LAB-70`, a synthetic 70-seat computer laboratory. It provides sufficient capacity for larger practical classes and is not a verified UniCal facility.

Two demonstration lecturers are shared between Mathematics and Economics.

## Usage

From `backend/`, with the virtual environment active and `DATABASE_URL` configured:

```bash
# One degree
python -m app.seed.seed_sample_data --file app/seed/data/ai_cs.json

# All degrees
python -m app.seed.seed_sample_data --all
```

## Add a degree

Create another JSON file under `app/seed/data/` using `ai_cs.json` as a template.

Include:
- All academic years and semesters.
- Courses with weekly hours and `session_duration_minutes`.
- Expected student enrollments.
- Teacher identifiers and room references.
- `requires_computers` where applicable.

Run `--file` for that dataset or `--all` for every dataset; no Python changes are needed for a new JSON dataset.

Datasets referencing existing rooms require those rooms to be loaded first. The `--all` option loads files alphabetically, starting with `ai_cs.json`.

Following KAN-78, `session_duration_minutes` specifies the maximum session duration. For example, five weekly hours with a maximum of 180 minutes produce one three-hour and one two-hour session on the default 30-minute grid. The maximum duration must be compatible with the configured grid.

A course may set `"requires_computers": true` so it is only scheduled in rooms
with `has_computers` (KAN-65). The field is optional; without it a new course
does not require computers, and an existing course keeps its value.

## Validation and safety

The loader checks dataset fields, links courses to their academic structure and teachers, reuses matching records, and rejects conflicting existing records.

Imports run in a transaction to avoid partial writes.

**Data note:** AI & CS course and lecturer information is based on UniCal material for 2026/27. Mathematics, Economics and Electronic Engineering use course information inspired by official study plans where available. Software Engineering, Physics and Computer Engineering include synthetic demonstration data. Enrollments, weekly hours, session durations, and demo teacher details are illustrative estimates, not certified university timetable data.

**Warning:** The loader writes to the database configured in `backend/.env`. Verify the connection before running against the shared database.
