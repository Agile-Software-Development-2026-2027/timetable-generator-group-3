"use client";

import { useEffect, useId, useRef, useState } from "react";
import { Search } from "lucide-react";
import { getCourseColors } from "../calendar/sessions.mjs";
import { clashesFor, overlaps, sessionsByCourse, slotLabel } from "./course-schedule.mjs";

// The week strip covers Monday to Friday, 08:00 to 20:00.
const STRIP_DAYS = ["M", "T", "W", "T", "F"];
const STRIP_START = 8 * 60;
const STRIP_END = 20 * 60;

const minutesOf = (text) => {
  const [hours, mins] = text.split(":").map(Number);
  return hours * 60 + mins;
};

// Times and rooms, one line per weekly class, like a printed timetable.
function Slots({ sessions }) {
  if (!sessions.length) return <p className="course-row-slots course-row-unscheduled">Not scheduled yet</p>;
  return <ul className="course-row-slots" aria-label="Weekly schedule">
    {sessions.map((session) => <li key={session.id}>
      <span>{slotLabel(session)}</span>
      {session.room_code && <span className="course-row-room">{session.room_code}</span>}
    </li>)}
  </ul>;
}

// A small Monday to Friday picture of the week: the student's classes in grey, this
// elective on top in dark grey, and every hour where the two meet in bordeaux.
function WeekStrip({ sessions, mySessions }) {
  const block = (session) => {
    const start = Math.max(minutesOf(session.start_time), STRIP_START);
    const end = Math.min(minutesOf(session.end_time), STRIP_END);
    const span = STRIP_END - STRIP_START;
    return { top: `${((start - STRIP_START) / span) * 100}%`, height: `${((end - start) / span) * 100}%` };
  };
  const clashing = new Set(sessions.filter((session) => mySessions.some((mine) => overlaps(session, mine)))
    .map((session) => session.id));

  return <div className="week-strip" aria-hidden="true">
    {STRIP_DAYS.map((label, weekday) => <div key={weekday} className="week-strip-day">
      <div className="week-strip-track">
        {mySessions.filter((session) => session.weekday === weekday).map((session) => (
          <i key={`mine-${session.id}`} className="week-strip-mine" style={block(session)} />
        ))}
        {sessions.filter((session) => session.weekday === weekday).map((session) => (
          <i key={session.id} className={clashing.has(session.id) ? "week-strip-clash" : "week-strip-course"}
            style={block(session)} />
        ))}
      </div>
      <span>{label}</span>
    </div>)}
  </div>;
}

function Fit({ sessions, clashes }) {
  if (!sessions.length) return null;
  if (!clashes.length) return <p className="course-fit course-fit-ok">Fits your week</p>;
  const first = clashes[0];
  const more = clashes.length - 1;
  return <p className="course-fit course-fit-clash">
    Clashes with {first.with.course_name} on {slotLabel(first.session)}
    {more > 0 && ` and ${more} more ${more === 1 ? "time" : "times"}`}
  </p>;
}

function ClashDialog({ course, clashes, busy, onCancel, onConfirm }) {
  const titleId = useId();
  useEffect(() => {
    const close = (event) => { if (event.key === "Escape") onCancel(); };
    document.addEventListener("keydown", close);
    return () => document.removeEventListener("keydown", close);
  }, [onCancel]);

  return <div className="generation-confirm-backdrop" role="presentation"
    onMouseDown={(event) => { if (event.target === event.currentTarget) onCancel(); }}>
    <section className="generation-confirm-dialog course-clash-dialog" role="dialog" aria-modal="true"
      aria-labelledby={titleId}>
      <h2 id={titleId}>{course.name} clashes with your timetable</h2>
      <p>It meets at the same time as classes you already have</p>
      <ul className="course-clash-list">
        {clashes.map((clash, index) => <li key={index}>
          <span className="course-clash-time">{slotLabel(clash.session)}</span>
          <span>overlaps {clash.with.course_name}, {slotLabel(clash.with)}</span>
        </li>)}
      </ul>
      <p className="course-clash-note">You can still add it, but you will not be able to attend both</p>
      <div className="generation-confirm-actions">
        <button type="button" className="btn btn-light" autoFocus onClick={onCancel}>Cancel</button>
        <button type="button" className="btn btn-campus" disabled={busy} onClick={onConfirm}>Add anyway</button>
      </div>
    </section>
  </div>;
}

// The page's own shape while it loads: both lists with placeholder rows, so nothing
// jumps when the courses arrive. Electives also hold a place for the week strip.
export function CoursesSkeleton() {
  const rows = (count, elective) => Array.from({ length: count }, (_, index) => (
    <li key={index} className={`course-row${elective ? " course-row-elective" : ""}`}>
      <i className="course-row-dot courses-skeleton-dot" />
      <div className="course-row-name">
        <i className="skeleton-bar courses-skeleton-title" style={{ width: `${48 + ((index * 17) % 30)}%` }} />
        <i className="skeleton-bar courses-skeleton-line" />
      </div>
      {elective && <div className="week-strip">
        {[0, 1, 2, 3, 4].map((day) => <div key={day} className="week-strip-day">
          <div className="week-strip-track" />
        </div>)}
      </div>}
      <div className="courses-skeleton-slots">
        <i className="skeleton-bar" /><i className="skeleton-bar" />
      </div>
      <div className="course-row-action">
        {elective && <i className="skeleton-bar courses-skeleton-button" />}
      </div>
    </li>
  ));

  return <div className="my-courses courses-skeleton" role="status">
    <span className="visually-hidden">Loading your courses...</span>
    {[["Your courses", 4, false], ["Elective courses", 3, true]].map(([title, count, elective]) => (
      <section key={title} className="my-courses-section" aria-hidden="true">
        <header className="my-courses-head"><h2>{title}</h2></header>
        <ul className="course-list">{rows(count, elective)}</ul>
      </section>
    ))}
  </div>;
}

function CourseDot({ course }) {
  const [, color] = getCourseColors(course.id);
  return <i className="course-row-dot" style={{ background: color }} aria-hidden="true" />;
}

export default function MyCoursesPanel({
  courses = [],
  availableCourses = [],
  mySessions = [],
  publishedSessions = [],
  loading = false,
  onAdd,
  onRemove,
}) {
  const headingId = useId();
  const electiveHeadingId = useId();
  const pending = useRef(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [search, setSearch] = useState("");
  const [confirming, setConfirming] = useState(null);

  const enrolledIds = new Set(courses.map((course) => String(course.id)));
  const choices = availableCourses.filter((course) => !enrolledIds.has(String(course.id)));
  const term = search.trim().toLowerCase();
  const shownChoices = term ? choices.filter((course) => course.name.toLowerCase().includes(term)) : choices;

  const mine = sessionsByCourse(mySessions);
  const published = sessionsByCourse(publishedSessions);
  const sessionsOf = (course) => mine.get(course.id) ?? published.get(course.id) ?? [];

  async function runOperation(operation) {
    if (pending.current || loading) return;

    pending.current = true;
    setBusy(true);
    setError("");

    try {
      await operation();
    } catch (failure) {
      setError(failure.message || "Could not update your courses.");
    } finally {
      pending.current = false;
      setBusy(false);
    }
  }

  async function addCourse(course) {
    if (typeof onAdd !== "function" || enrolledIds.has(String(course.id))) return;
    await runOperation(() => onAdd(course.id));
  }

  // An elective that clashes asks first; one that fits is added straight away.
  function requestAdd(course) {
    const clashes = clashesFor(published.get(course.id) ?? [], mySessions);
    if (clashes.length) setConfirming({ course, clashes });
    else addCourse(course);
  }

  async function removeCourse(course) {
    if (!course.is_extra || typeof onRemove !== "function") return;
    await runOperation(() => onRemove(course.id));
  }

  if (loading) {
    return <CoursesSkeleton />;
  }

  return (
    <div className="my-courses">
      {error && <div className="slot-card mb-3 text-danger py-2" role="alert">{error}</div>}

      <section className="my-courses-section" aria-labelledby={headingId}>
        <header className="my-courses-head">
          <h2 id={headingId}>Your courses</h2>
          <p className="my-courses-meta" aria-live="polite">
            {courses.length} {courses.length === 1 ? "course" : "courses"},{" "}
            {mySessions.length} {mySessions.length === 1 ? "class" : "classes"} a week
          </p>
        </header>

        {courses.length ? (
          <ul className="course-list">
            {courses.map((course) => (
              <li key={course.id} className="course-row">
                <CourseDot course={course} />
                <div className="course-row-name">
                  <h3>{course.name}</h3>
                  <p>{course.is_extra ? "Elective you added" : "Assigned by your degree"}</p>
                </div>
                <Slots sessions={sessionsOf(course)} />
                <div className="course-row-action">
                  {course.is_extra && (
                    <button type="button" className="course-row-remove" aria-label={`Remove ${course.name}`}
                      disabled={busy || typeof onRemove !== "function"} onClick={() => removeCourse(course)}>
                      Remove
                    </button>
                  )}
                </div>
              </li>
            ))}
          </ul>
        ) : (
          <p className="my-courses-empty">No assigned or extra courses.</p>
        )}
      </section>

      <section className="my-courses-section" aria-labelledby={electiveHeadingId}>
        <header className="my-courses-head">
          <h2 id={electiveHeadingId}>Elective courses</h2>
          {choices.length > 0 && <label className="my-courses-search">
            <Search size={16} strokeWidth={1.5} aria-hidden="true" />
            <span className="visually-hidden">Search electives</span>
            <input type="search" value={search} placeholder="Search"
              onChange={(event) => setSearch(event.target.value)} />
          </label>}
        </header>
        {choices.length > 0 && <p className="my-courses-key" aria-hidden="true">
          <span><i className="week-strip-mine" />Your classes</span>
          <span><i className="week-strip-course" />Elective</span>
          <span><i className="week-strip-clash" />Clash</span>
        </p>}

        {!choices.length ? (
          <p className="my-courses-empty">No additional courses available.</p>
        ) : !shownChoices.length ? (
          <p className="my-courses-empty">No electives match “{search.trim()}”</p>
        ) : (
          <ul className="course-list">
            {shownChoices.map((course) => {
              const sessions = published.get(course.id) ?? [];
              const clashes = clashesFor(sessions, mySessions);
              return <li key={course.id} className="course-row course-row-elective">
                <CourseDot course={course} />
                <div className="course-row-name">
                  <h3>{course.name}</h3>
                  <Fit sessions={sessions} clashes={clashes} />
                </div>
                <WeekStrip sessions={sessions} mySessions={mySessions} />
                <Slots sessions={sessions} />
                <div className="course-row-action">
                  <button type="button" className="btn course-row-add" aria-label={`Add ${course.name}`}
                    disabled={busy || typeof onAdd !== "function"} onClick={() => requestAdd(course)}>
                    Add
                  </button>
                </div>
              </li>;
            })}
          </ul>
        )}
      </section>

      {confirming && <ClashDialog course={confirming.course} clashes={confirming.clashes} busy={busy}
        onCancel={() => setConfirming(null)}
        onConfirm={async () => {
          const { course } = confirming;
          setConfirming(null);
          await addCourse(course);
        }} />}
    </div>
  );
}
