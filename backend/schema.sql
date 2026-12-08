-- Timetable Generator — database schema (PostgreSQL / Supabase)
--
-- This is the versioned reference of the schema that lives in Supabase.
-- The schema is owned and applied by the project maintainer directly in
-- Supabase; this file documents its exact shape so the whole team can write
-- queries and CRUD against it. It is generated from the SQLAlchemy models in
-- app/models.py (the single source of truth).
--
-- To apply it to a fresh database you can run this file with psql, or paste it
-- into the Supabase SQL editor.

CREATE TABLE degree (
	id SERIAL NOT NULL, 
	name VARCHAR(255) NOT NULL, 
	PRIMARY KEY (id), 
	CONSTRAINT ck_degree_name_not_empty CHECK (length(trim(name)) > 0), 
	UNIQUE (name)
);

CREATE TABLE room (
	id SERIAL NOT NULL, 
	code VARCHAR(255) NOT NULL, 
	capacity INTEGER NOT NULL, 
	has_projector BOOLEAN DEFAULT '0' NOT NULL, 
	has_computers BOOLEAN DEFAULT '0' NOT NULL, 
	is_lab BOOLEAN DEFAULT '0' NOT NULL, 
	PRIMARY KEY (id), 
	CONSTRAINT ck_room_capacity_positive CHECK (capacity > 0), 
	CONSTRAINT ck_room_code_not_empty CHECK (length(trim(code)) > 0), 
	UNIQUE (code)
);

CREATE TABLE slot_config (
	id INTEGER NOT NULL, 
	working_days VARCHAR(32) NOT NULL, 
	start_time TIME WITHOUT TIME ZONE NOT NULL, 
	end_time TIME WITHOUT TIME ZONE NOT NULL, 
	block_minutes INTEGER NOT NULL, 
	break_start TIME WITHOUT TIME ZONE, 
	break_end TIME WITHOUT TIME ZONE, 
	PRIMARY KEY (id), 
	CONSTRAINT ck_slot_block_minutes_positive CHECK (block_minutes > 0), 
	CONSTRAINT ck_slot_config_singleton CHECK (id = 1), 
	CONSTRAINT ck_slot_config_break CHECK ((break_start IS NULL AND break_end IS NULL) OR break_start < break_end)
);

CREATE TABLE teacher (
	id SERIAL NOT NULL, 
	name VARCHAR(255) NOT NULL, 
	identifier VARCHAR(255) NOT NULL, 
	PRIMARY KEY (id), 
	CONSTRAINT ck_teacher_name_not_empty CHECK (length(trim(name)) > 0), 
	CONSTRAINT ck_teacher_identifier_not_empty CHECK (length(trim(identifier)) > 0), 
	UNIQUE (identifier)
);

CREATE TABLE year (
	id SERIAL NOT NULL, 
	degree_id INTEGER NOT NULL, 
	number INTEGER NOT NULL, 
	PRIMARY KEY (id), 
	CONSTRAINT uq_year_degree_number UNIQUE (degree_id, number), 
	CONSTRAINT ck_year_number_positive CHECK (number > 0), 
	FOREIGN KEY(degree_id) REFERENCES degree (id) ON DELETE CASCADE
);

CREATE TABLE semester (
	id SERIAL NOT NULL, 
	year_id INTEGER NOT NULL, 
	number INTEGER NOT NULL, 
	PRIMARY KEY (id), 
	CONSTRAINT uq_semester_year_number UNIQUE (year_id, number), 
	CONSTRAINT ck_semester_number_positive CHECK (number > 0), 
	FOREIGN KEY(year_id) REFERENCES year (id) ON DELETE CASCADE
);

CREATE TABLE course (
    id SERIAL NOT NULL,
    name VARCHAR(255) NOT NULL,
    degree_id INTEGER NOT NULL,
    year_id INTEGER NOT NULL,
    semester_id INTEGER NOT NULL,
    weekly_hours INTEGER NOT NULL,
    enrolled_students INTEGER NOT NULL,
    requires_computers BOOLEAN DEFAULT '0' NOT NULL,
    requires_lab BOOLEAN DEFAULT '0' NOT NULL,
    requires_projector BOOLEAN DEFAULT '0' NOT NULL,
    PRIMARY KEY (id),
    CONSTRAINT uq_course_semester_name UNIQUE (semester_id, name),
    CONSTRAINT ck_course_weekly_hours_positive CHECK (weekly_hours > 0),
    CONSTRAINT ck_course_enrolled_students_positive CHECK (enrolled_students > 0),
    CONSTRAINT ck_course_name_not_empty CHECK (length(trim(name)) > 0),
    FOREIGN KEY(degree_id) REFERENCES degree (id) ON DELETE RESTRICT,
    FOREIGN KEY(year_id) REFERENCES year (id) ON DELETE RESTRICT,
    FOREIGN KEY(semester_id) REFERENCES semester (id) ON DELETE CASCADE
);

CREATE TABLE course_meeting (
    id SERIAL NOT NULL,
    course_id INTEGER NOT NULL,
    duration_minutes INTEGER NOT NULL,
    PRIMARY KEY (id),
    CONSTRAINT ck_course_meeting_duration
        CHECK (duration_minutes IN (120, 180)),
    FOREIGN KEY(course_id) REFERENCES course (id) ON DELETE CASCADE
);

CREATE TABLE course_teacher (
	course_id INTEGER NOT NULL, 
	teacher_id INTEGER NOT NULL, 
	PRIMARY KEY (course_id, teacher_id), 
	FOREIGN KEY(course_id) REFERENCES course (id) ON DELETE CASCADE, 
	FOREIGN KEY(teacher_id) REFERENCES teacher (id) ON DELETE CASCADE
);

CREATE TABLE schedule_session (
	id SERIAL NOT NULL, 
	course_id INTEGER NOT NULL, 
	room_id INTEGER, 
	weekday INTEGER NOT NULL, 
	start_time TIME WITHOUT TIME ZONE NOT NULL, 
	end_time TIME WITHOUT TIME ZONE NOT NULL, 
	PRIMARY KEY (id), 
	CONSTRAINT ck_schedule_weekday CHECK (weekday BETWEEN 0 AND 6), 
	CONSTRAINT ck_schedule_time_order CHECK (start_time < end_time), 
	FOREIGN KEY(course_id) REFERENCES course (id) ON DELETE CASCADE, 
	FOREIGN KEY(room_id) REFERENCES room (id) ON DELETE SET NULL
);

-- KAN-57: time ranges a teacher marks as unavailable or preferred.
CREATE TABLE teacher_availability (
	id SERIAL NOT NULL, 
	teacher_id INTEGER NOT NULL, 
	weekday INTEGER NOT NULL, 
	start_time TIME WITHOUT TIME ZONE NOT NULL, 
	end_time TIME WITHOUT TIME ZONE NOT NULL, 
	availability_type VARCHAR(16) NOT NULL, 
	PRIMARY KEY (id), 
	CONSTRAINT ck_availability_weekday CHECK (weekday BETWEEN 0 AND 6), 
	CONSTRAINT ck_availability_time_order CHECK (start_time < end_time), 
	CONSTRAINT ck_availability_type CHECK (availability_type IN ('unavailable', 'preferred')), 
	FOREIGN KEY(teacher_id) REFERENCES teacher (id) ON DELETE CASCADE
);

CREATE INDEX ix_teacher_availability_teacher_id ON teacher_availability (teacher_id);

-- Availability is read and written through the authorized backend only.
-- No public or authenticated Data API policies are granted.
ALTER TABLE teacher_availability ENABLE ROW LEVEL SECURITY;

-- KAN-72: optional teacher workload preferences.
CREATE TABLE teacher_preferences (
    teacher_id INTEGER PRIMARY KEY
        REFERENCES teacher(id) ON DELETE CASCADE,
    max_hours_per_day INTEGER,
    max_teaching_days INTEGER,
    max_consecutive_hours INTEGER,
    preferred_part_of_day VARCHAR(16),

    CONSTRAINT ck_teacher_preferences_daily_hours
        CHECK (max_hours_per_day > 0),
    CONSTRAINT ck_teacher_preferences_teaching_days
        CHECK (max_teaching_days BETWEEN 1 AND 6),
    CONSTRAINT ck_teacher_preferences_consecutive_hours
        CHECK (max_consecutive_hours > 0),
    CONSTRAINT ck_teacher_preferences_part_of_day
        CHECK (preferred_part_of_day IN ('morning', 'afternoon', 'none'))
);

-- Preferences are accessed through the authorized backend only.
ALTER TABLE teacher_preferences ENABLE ROW LEVEL SECURITY;

-- Platform role of each Supabase Auth user (KAN-44). `id` is auth.users.id.
-- The FK to auth.users and the RLS policy exist only here: the `auth` schema
-- is not available in the SQLite test database used by the backend tests.
CREATE TABLE app_user (
	id UUID NOT NULL, 
	role VARCHAR(16) NOT NULL, 
	created_at TIMESTAMP WITH TIME ZONE DEFAULT now() NOT NULL, 
	PRIMARY KEY (id), 
	CONSTRAINT ck_app_user_role CHECK (role IN ('director', 'teacher', 'student')), 
	FOREIGN KEY(id) REFERENCES auth.users (id) ON DELETE CASCADE
);

CREATE TABLE director_degree (
    user_id UUID NOT NULL,
    degree_id INTEGER NOT NULL,
    PRIMARY KEY (user_id, degree_id),
    FOREIGN KEY(user_id) REFERENCES app_user (id) ON DELETE CASCADE,
    FOREIGN KEY(degree_id) REFERENCES degree (id) ON DELETE CASCADE
);

-- Through the Supabase Data API a logged-in user can only read their own row.
-- No insert/update/delete policies: roles are assigned by the backend, which
-- connects as the table owner and is therefore not limited by these policies.
ALTER TABLE app_user ENABLE ROW LEVEL SECURITY;

CREATE POLICY app_user_select_own ON app_user
	FOR SELECT TO authenticated
	USING ((SELECT auth.uid()) = id);
-- KAN-71: Draft and published timetable separation
-- Brian applies this migration to Supabase.
-- Do not copy draft sessions automatically.


CREATE TABLE published_session (
    id SERIAL PRIMARY KEY,
    degree_id INTEGER NOT NULL
        REFERENCES degree(id) ON DELETE CASCADE,
    course_id INTEGER NOT NULL
        REFERENCES course(id) ON DELETE CASCADE,
    room_id INTEGER
        REFERENCES room(id) ON DELETE SET NULL,
    weekday INTEGER NOT NULL,
    start_time TIME WITHOUT TIME ZONE NOT NULL,
    end_time TIME WITHOUT TIME ZONE NOT NULL,

    CONSTRAINT ck_published_weekday
        CHECK (weekday BETWEEN 0 AND 6),
    CONSTRAINT ck_published_time_order
        CHECK (start_time < end_time)
);

CREATE INDEX ix_published_session_degree
    ON published_session(degree_id);

CREATE TABLE timetable_publication (
    degree_id INTEGER PRIMARY KEY
        REFERENCES degree(id) ON DELETE CASCADE,
    published_at TIMESTAMP WITH TIME ZONE
        NOT NULL DEFAULT now(),
    published_by UUID NOT NULL
        REFERENCES app_user(id) ON DELETE RESTRICT
);

-- KAN-66: every publication keeps a snapshot, so a director can compare
-- versions and restore an older one into the draft.
CREATE TABLE timetable_version (
    id SERIAL PRIMARY KEY,
    degree_id INTEGER NOT NULL
        REFERENCES degree(id) ON DELETE CASCADE,
    label VARCHAR(255),
    published_at TIMESTAMP WITH TIME ZONE
        NOT NULL DEFAULT now(),
    published_by UUID NOT NULL
        REFERENCES app_user(id) ON DELETE RESTRICT,
    sessions JSON NOT NULL
);

CREATE INDEX ix_timetable_version_degree_id
    ON timetable_version(degree_id);

-- Only the backend reads and writes versions; keep them out of the public API.
ALTER TABLE timetable_version ENABLE ROW LEVEL SECURITY;


-- KAN-59: Student profiles and extra course enrollments.
-- Account linking is handled separately by KAN-69.

CREATE TABLE student (
    id SERIAL PRIMARY KEY,
    name VARCHAR(255) NOT NULL,
    student_number VARCHAR(32) NOT NULL UNIQUE,
    degree_id INTEGER NOT NULL
        REFERENCES degree(id) ON DELETE RESTRICT,
    year_id INTEGER NOT NULL
        REFERENCES year(id) ON DELETE RESTRICT,

    CONSTRAINT ck_student_name_not_empty
        CHECK (length(trim(name)) > 0),
    CONSTRAINT ck_student_number_not_empty
        CHECK (length(trim(student_number)) > 0)
);

CREATE UNIQUE INDEX uq_student_number_ci
    ON student (lower(student_number));

CREATE TABLE enrollment (
    student_id INTEGER NOT NULL
        REFERENCES student(id) ON DELETE CASCADE,
    course_id INTEGER NOT NULL
        REFERENCES course(id) ON DELETE CASCADE,
    enrolled_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    PRIMARY KEY (student_id, course_id)
);

-- Student data is accessed through the authorized backend only.
-- No public or authenticated Data API policies are granted.
ALTER TABLE student ENABLE ROW LEVEL SECURITY;
ALTER TABLE enrollment ENABLE ROW LEVEL SECURITY;

-- KAN-69: Link each account to its teacher or student record.
-- A teacher account points to a teacher, a student account to a student, and a
-- director to neither. Deleting the teacher or student also deletes the
-- app_user row, so that login loses its role (the Supabase user is kept).
-- Before applying: every existing 'teacher' or 'student' row in app_user must be
-- linked or removed, otherwise the CHECK fails. To find them:
--   SELECT id, role FROM app_user WHERE role <> 'director';
ALTER TABLE app_user
    ADD COLUMN teacher_id INTEGER UNIQUE REFERENCES teacher (id) ON DELETE CASCADE,
    ADD COLUMN student_id INTEGER UNIQUE REFERENCES student (id) ON DELETE CASCADE,
    ADD CONSTRAINT ck_app_user_linked_record CHECK (
        (role = 'director' AND teacher_id IS NULL AND student_id IS NULL)
        OR (role = 'teacher' AND teacher_id IS NOT NULL AND student_id IS NULL)
        OR (role = 'student' AND student_id IS NOT NULL AND teacher_id IS NULL)
    );

-- KAN-73: availability submission window per degree, and when each teacher
-- last submitted their availability. Brian applies this to Supabase.
ALTER TABLE teacher ADD COLUMN availability_submitted_at TIMESTAMP WITH TIME ZONE;

CREATE TABLE availability_window (
	degree_id INTEGER NOT NULL, 
	opens_at TIMESTAMP WITH TIME ZONE NOT NULL, 
	closes_at TIMESTAMP WITH TIME ZONE NOT NULL, 
	PRIMARY KEY (degree_id), 
	CONSTRAINT ck_availability_window_order CHECK (opens_at < closes_at), 
	FOREIGN KEY(degree_id) REFERENCES degree (id) ON DELETE CASCADE
);

-- Windows are read and written through the authorized backend only.
ALTER TABLE availability_window ENABLE ROW LEVEL SECURITY;
