-- KAN-66: keep every published timetable as a version.
-- Brian applies this migration to Supabase. Safe to run more than once.
--
-- After it, every POST /timetable/publish stores a version. Degrees that were
-- already published before this migration get one starting version, copied
-- from their current published timetable, so there is something to compare
-- and restore from straight away.

BEGIN;

CREATE TABLE IF NOT EXISTS timetable_version (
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

CREATE INDEX IF NOT EXISTS ix_timetable_version_degree_id
    ON timetable_version(degree_id);

-- Only the backend reads and writes versions; keep them out of the public API.
ALTER TABLE timetable_version ENABLE ROW LEVEL SECURITY;

-- Starting version for degrees published before KAN-66 that have none yet.
INSERT INTO timetable_version (degree_id, label, published_at, published_by, sessions)
SELECT
    publication.degree_id,
    'Published before version history',
    publication.published_at,
    publication.published_by,
    COALESCE((
        SELECT json_agg(json_build_object(
            'course_id', published.course_id,
            'course_name', course.name,
            'room_id', published.room_id,
            'room_code', room.code,
            'weekday', published.weekday,
            'start_time', to_char(published.start_time, 'HH24:MI:SS'),
            'end_time', to_char(published.end_time, 'HH24:MI:SS')
        ) ORDER BY published.weekday, published.start_time, published.id)
        FROM published_session AS published
        JOIN course ON course.id = published.course_id
        LEFT JOIN room ON room.id = published.room_id
        WHERE published.degree_id = publication.degree_id
    ), '[]'::json)
FROM timetable_publication AS publication
WHERE NOT EXISTS (
    SELECT 1 FROM timetable_version AS version
    WHERE version.degree_id = publication.degree_id
);

COMMIT;
