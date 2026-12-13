# Timetable Generator — Backend

FastAPI + SQLAlchemy backend for the University of Calabria timetable generator.
This package delivers the relational data model and the database plumbing the
rest of the system builds on.

## Database

The database is hosted on **Supabase (PostgreSQL)** and is shared by the whole
team. The schema is owned and applied by the project maintainer directly in
Supabase. The rest of the team connects to the same database to write queries
and CRUD endpoints — there is nothing to recreate locally.

The exact shape of the schema is versioned in [`schema.sql`](schema.sql) so
everyone can see the tables, columns, and constraints when writing queries. It
is generated from the SQLAlchemy models in `app/models.py`, which remain the
source of truth.

An existing database is updated with the scripts in [`migrations/`](migrations),
one per ticket, applied in order by the maintainer. For example,
`migrations/KAN-66-timetable-versions.sql` adds the `timetable_version` table
and a starting version for degrees that were already published. The scripts
can be run more than once where noted at their top.

## Data model

The main entities and one association table (see `app/models.py`):

| Entity   | Key fields                                                                 |
|----------|----------------------------------------------------------------------------|
| Degree   | `name` (unique, non-empty)                                                 |
| Year     | `number` (unique per degree) → belongs to a Degree                         |
| Semester | `number` (unique per year) → belongs to a Year                             |
| Course   | `name`, `weekly_hours` (>0), `enrolled_students` (>0), `requires_lab`, `requires_projector`, `requires_computers` |
| Teacher  | `name`, `identifier` (unique)                                              |
| Room     | `code` (unique), `capacity` (>0), `has_projector`, `has_computers`, `is_lab` |
| AppUser  | `id` (= Supabase `auth.users.id`), `role` (`director`/`teacher`/`student`) |

Relationships / cardinalities:

- A **Degree** has many **Years**; a **Year** has many **Semesters** (typically two).
- A **Course** belongs to exactly one Degree, one Year, and one Semester.
- A **Course** can have one or more **Teachers**, and a **Teacher** can teach
  many **Courses** (many-to-many via `course_teacher`).
- **Room** is an independent resource used by the scheduling engine later.

Integrity is enforced with primary keys, foreign keys, unique constraints, and
check constraints (positive capacities/hours, non-empty names). Boolean feature
flags default to `false`.

## Requirements

- Python 3.11+
- Access to the shared Supabase database (connection string), or SQLite for a
  quick local run.

## Setup

```bash
cd backend
uv venv                      # or: python3 -m venv .venv
source .venv/bin/activate
uv pip install -e .          # or: pip install -e .
cp .env.example .env         # then set DATABASE_URL
```

`DATABASE_URL` is the only required setting and is read from the environment
(or `.env`). Nothing is hardcoded. Examples:

```bash
# Shared Supabase database (connection pooler, session mode).
# The full string — including the password — is NOT in this repo.
# Ask the project maintainer for it; it is shared privately.
DATABASE_URL=postgresql+psycopg2://postgres.<ref>:<password>@aws-0-<region>.pooler.supabase.com:5432/postgres
# SQLite (quick local run)
DATABASE_URL=sqlite:///./timetable.db
```

SSL is requested automatically for Supabase hosts, so you don't need to add
`sslmode` to the URL.

> The connection string contains the database password, so it is never
> committed. `.env` is git-ignored, and `.env.example` only shows placeholders.
> The maintainer shares the real string privately with the team.

## Running the API

```bash
uvicorn app.main:app --reload
# health check:
curl http://127.0.0.1:8000/health   # -> {"status":"ok"}
```

Degree management is available at `/degrees` (list/create), `/degrees/{id}`
(view/update), and `DELETE /degrees/{id}`. Creation accepts `name`, `years`
(1–6), and optional `semesters_per_year` (default 2). The Next.js UI is in
`../frontend`; set `NEXT_PUBLIC_API_URL` if the API is not at localhost:8000.

Room management is available at `/rooms` (list/create), `/rooms/{id}`
(view/update), and `DELETE /rooms/{id}`. A room has a `code` (unique,
case-insensitive), a `capacity` (positive whole number), and the feature flags
`has_projector`, `has_computers`, and `is_lab`. Filter the list by feature with
query parameters, e.g. `GET /rooms?is_lab=true`. Each room reports how many
`scheduled_sessions` use it; deleting a room that the saved timetable uses
returns `409` with a warning, and `DELETE /rooms/{id}?force=true` confirms it
(those sessions are kept without a room). The UI is at `/rooms` in the frontend.

Teacher management is available at `/teachers` (list/create), `/teachers/{id}`
(view/update), and `DELETE /teachers/{id}`. A teacher has a `name` and a unique
`identifier` (staff code or email, case-insensitive); a duplicate identifier
returns `409` with a clear message. Each teacher reports `course_count` and its
`courses`; send `course_ids` on create/update to set the assignments (omit it on
update to keep them). Deleting a teacher who is assigned to courses returns
`409`; `DELETE /teachers/{id}?force=true` confirms it and removes the
assignments (the courses are kept). From the course side,
`GET /courses/{id}/teachers` lists a course's teachers and
`PUT /courses/{id}/teachers` with `{"teacher_ids": [...]}` replaces them. The
UI is at `/teachers` and `/courses` in the frontend.

The recurring timetable API is available at `/timetable/sessions` (list/create),
`/timetable/sessions/{id}` (update/delete), `/courses`, and `/rooms`. Sessions
store weekday (Monday=0), start/end times, course, and optional room. Apply the
`schedule_session` table definition from `schema.sql` to Supabase before using
the calendar there. SQLite creates missing tables on startup.

`POST /timetable/generate` accepts a `degree_id` and optional `semester_id`.
Its response reports `ok`, `partial`, or `infeasible`, the number of sessions
created, and an `unscheduled` list. Each unscheduled course includes a readable
reason categorized by the blocking constraint, with database-derived details
such as the largest available lab and its capacity, teacher names and available
slots, or the semester's required hours compared with grid capacity. Generated
sessions are checked against hard constraints before they are saved. Reasons
begin with labels such as `Lab capacity`, `Teacher availability`, or `Grid
capacity`.

`GET /timetable/sessions` accepts optional filters, combined with AND:
`?degree_id=`, `?year_id=`, `?semester_id=`, `?teacher_id=`, `?room_id=`, and
`?weekday=` (0–6). Without filters it returns every session. Results are sorted
by weekday, start time, then id, and paginated with `?page=` (from 1) and
`?page_size=` (default 100, maximum 500). The body is a plain list; the
`X-Total-Count` response header gives the number of matching sessions across all
pages. Every session (also from `POST` and `PUT`) includes `course_name`,
`degree_name`, `room_code` (`null` without a room), and `teacher_names`, the
course's teachers from `course_teacher`, sorted by name.

For a director, every list only covers the degrees they manage (KAN-60). So
`?room_id=` or `?teacher_id=` on its own returns that room's or teacher's
sessions in all of those degrees: a shared room shows its real occupancy and a
teacher their whole week (KAN-81). `GET /timetable/export/csv` accepts the same
`?room_id=` and `?teacher_id=` as well as `?degree_id=` (at least one of the
three is required), `?year_id=`, `?semester_id=` and `?search=` (the calendar's
"Search classes" text: course, room or teacher name), so the file matches the
calendar. It is named after the selection, e.g. `room-mt1.csv` or
`teacher-ada-lovelace.csv`, and each row shows its own degree. Teachers keep the
degree export of the published timetable; they may export by `?teacher_id=` only
for themselves, and room exports are for directors (403 otherwise).

`GET /teachers/{id}/workload` gives a teacher's whole week across every degree,
as totals only: `weekly_minutes`, `teaching_days`, `busiest_day_minutes`,
`sessions`, and `sessions_outside_scope` (classes in degrees the director does
not manage, which their calendar does not show). The teacher view compares these
with the workload limits (KAN-72). Directors can read any teacher's workload and
teachers only their own (published timetable); students get 403.

## Authentication

Users log in with Supabase Auth (email + password) in the frontend, which then
sends the access token to the API as `Authorization: Bearer <JWT>`. Each user's
role (`director`, `teacher` or `student`) is stored in the `app_user` table,
whose `id` is the user's `auth.users.id`.

`GET /auth/me` returns `{"id": "<uuid>", "role": "director"}` for the caller,
plus `teacher_id` for a teacher and `student_id` for a student (KAN-69).
It answers `401` when the token is missing, expired or invalid, and `403` when
the user has no `app_user` row yet.

Each teacher account is linked to its `teacher` row and each student account to
its `student` row (`app_user.teacher_id` / `app_user.student_id`, each unique);
a director has neither. Endpoints for the signed-in teacher or student use the
`get_current_teacher` / `get_current_student` dependencies from `app/auth.py`,
which return that `Teacher` / `Student` (403 for other roles). Deleting a teacher
or student also removes the linked account's role.

Protected endpoints add the `get_current_user` dependency from `app/auth.py`,
which verifies the token's signature, expiry and audience (`authenticated`)
and, when `SUPABASE_URL` is set, that the token was issued by that project.
Configure it with `SUPABASE_JWT_SECRET` (legacy HS256 secret) or
`SUPABASE_JWKS_URL` (asymmetric signing keys); see `.env.example`. The values
are shared privately by the project maintainer.

### User management (directors)

Directors manage accounts at `/users` (the Users page in the frontend):

- `GET /users` — every account with its `email`, `role`, linked record
  (`teacher_id` / `student_id` and `linked_name`) and `status` (`invited` until
  the person sets a password, then `active`).
- `POST /users` — `{"email", "role", "teacher_id" | "student_id"}`: sends a
  Supabase invite email and creates the `app_user` row.
- `PATCH /users/{id}` — `{"role", "teacher_id" | "student_id"}`: change the role
  or the linked record. Directors cannot change their own role.
- `DELETE /users/{id}` — bans the account in Supabase and deletes its
  `app_user` row (the teacher or student record is kept). Directors cannot
  deactivate themselves.

Linking a record that another account already uses returns `409`, an unknown
teacher or student `404`, a link that does not fit the role `422`, an email that
already has an account `409`, and a non-director `403`.

The Supabase Admin API calls live in `app/supabase_admin.py`. They need
`SUPABASE_URL` and `SUPABASE_SERVICE_ROLE_KEY`; without them `/users` answers
`503`. The service role key can create and ban any account: keep it in
`backend/.env` only, never in the frontend. The invite email sends people to
`INVITE_REDIRECT_URL` (default `http://localhost:3000/set-password`), where they
choose their password; that URL must be listed under Authentication -> URL
Configuration -> Redirect URLs in Supabase.

The first director has no one to invite them: create the user in the Supabase
dashboard (Authentication -> Users) and add their row:

```sql
INSERT INTO app_user (id, role)
SELECT id, 'director' FROM auth.users WHERE email = 'someone@example.com';
```

In tests, the `make_token` fixture signs tokens with a local test secret and
`auth_client("teacher")` returns a client logged in as a new user with that
role, linked to a new teacher (or student) record. Pass your own record with
`auth_client("student", student=my_student)`. Tests replace the Supabase Admin
API by overriding `get_supabase_admin` (see `tests/test_users.py`), so no test
calls Supabase.

## Manual Data Loader

A reusable JSON-based seed loader provides sample datasets for AI & Computer
Science, Mathematics, and Software Engineering. It validates input and reuses
existing records to avoid duplicates.

When a director imports a dataset through the Data Loader page, that degree is
assigned to the importing director. It then appears in the shared degree
catalogue and timetable generator.

Run from `backend/` with the virtual environment activated and database configured:

```bash
# Load all available datasets
python -m app.seed.seed_sample_data --all

# Load one degree program
python -m app.seed.seed_sample_data --file app/seed/data/ai_cs.json
```

For dataset details and instructions for adding another degree, see the
[Data Loader README](app/seed/README.md).
