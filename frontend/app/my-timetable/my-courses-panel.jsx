"use client";

import { useEffect, useId, useRef, useState } from "react";
import { AlertTriangle, CalendarClock, CheckCircle2, Plus, Search, Trash2 } from "lucide-react";
import { LoadingText } from "../components/loading.jsx";
import { getCourseColors } from "../calendar/sessions.mjs";
import { clashesFor, sessionsByCourse, slotLabel } from "./course-schedule.mjs";

function initialsOf(name) {
  return name.trim().split(/\s+/).slice(0, 2).map((word) => word[0]).join("").toUpperCase();
}

// When the course meets, as small chips; or a note when it is not scheduled yet.
function ScheduleChips({ sessions }) {
  if (!sessions.length) return <p className="course-card-unscheduled">Not scheduled yet</p>;
  return <ul className="course-card-slots" aria-label="Weekly schedule">
    {sessions.map((session) => <li key={session.id}>
      <CalendarClock size={12} aria-hidden="true" />{slotLabel(session)}
      {session.room_code && <span className="course-card-room">{session.room_code}</span>}
    </li>)}
  </ul>;
}

function CourseCard({ course, tag, sessions, children, footer, tone }) {
  const [background, color] = getCourseColors(course.id);
  return <li className={`course-card${tone ? ` course-card-${tone}` : ""}`}
    style={{ "--course-background": background, "--course-color": color }}>
    <div className="course-card-head">
      <span className="course-card-icon" aria-hidden="true">{initialsOf(course.name)}</span>
      <div className="course-card-title">
        <h3>{course.name}</h3>
        <span className="course-card-tag">{tag}</span>
      </div>
      {children}
    </div>
    <ScheduleChips sessions={sessions} />
    {footer}
  </li>;
}

// Whether an elective fits the student's week: fits, or clashes (with which classes).
function FitStatus({ sessions, clashes }) {
  if (!sessions.length) return null;
  if (!clashes.length) {
    return <p className="course-fit course-fit-ok"><CheckCircle2 size={14} aria-hidden="true" />
      Fits your timetable</p>;
  }
  const courses = [...new Set(clashes.map((clash) => clash.with.course_name))];
  return <div className="course-fit course-fit-clash">
    <p><AlertTriangle size={14} aria-hidden="true" />
      Clashes with {courses.join(", ")}</p>
    <ul>{clashes.map((clash, index) => <li key={index}>
      {slotLabel(clash.session)} overlaps {clash.with.course_name} ({slotLabel(clash.with)})
    </li>)}</ul>
  </div>;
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
      <span className="course-clash-icon" aria-hidden="true"><AlertTriangle size={20} /></span>
      <h2 id={titleId}>{course.name} clashes with your timetable</h2>
      <p>These classes are at the same time as classes you already have:</p>
      <ul className="course-clash-list">
        {clashes.map((clash, index) => <li key={index}>
          <strong>{slotLabel(clash.session)}</strong> overlaps <strong>{clash.with.course_name}</strong>
          {" "}({slotLabel(clash.with)})
        </li>)}
      </ul>
      <p className="text-secondary small">You can still add it, but you will not be able to attend both.</p>
      <div className="generation-confirm-actions">
        <button type="button" className="btn btn-light" autoFocus onClick={onCancel}>Cancel</button>
        <button type="button" className="btn btn-campus" disabled={busy} onClick={onConfirm}>Add anyway</button>
      </div>
    </section>
  </div>;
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
  const electives = courses.filter((course) => course.is_extra).length;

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
    return (
      <p className="slot-card py-3" role="status">
        <LoadingText>Loading your courses...</LoadingText>
      </p>
    );
  }

  return (
    <div className="my-courses">
      {error && <div className="slot-card mb-3 text-danger py-2" role="alert">{error}</div>}

      <section className="my-courses-section" aria-labelledby={headingId}>
        <div className="my-courses-section-head">
          <div>
            <h2 id={headingId}>Your courses</h2>
            <p>Assigned by your degree programme and year, plus the electives you added.</p>
          </div>
          <div className="my-courses-stats" aria-live="polite">
            <span><strong>{courses.length}</strong> {courses.length === 1 ? "course" : "courses"}</span>
            <span><strong>{electives}</strong> {electives === 1 ? "elective" : "electives"}</span>
            <span><strong>{mySessions.length}</strong> {mySessions.length === 1 ? "class" : "classes"} a week</span>
          </div>
        </div>

        {courses.length ? (
          <ul className="course-grid">
            {courses.map((course) => (
              <CourseCard key={course.id} course={course} sessions={sessionsOf(course)}
                tag={course.is_extra ? "Elective" : "Assigned"}>
                {course.is_extra && (
                  <button type="button" className="course-card-remove" aria-label={`Remove ${course.name}`}
                    title="Remove from my timetable"
                    disabled={busy || typeof onRemove !== "function"} onClick={() => removeCourse(course)}>
                    <Trash2 size={15} aria-hidden="true" />
                  </button>
                )}
              </CourseCard>
            ))}
          </ul>
        ) : (
          <p className="my-courses-empty">No assigned or extra courses.</p>
        )}
      </section>

      <section className="my-courses-section" aria-labelledby={electiveHeadingId}>
        <div className="my-courses-section-head">
          <div>
            <h2 id={electiveHeadingId}>Elective courses</h2>
            <p>See when each elective meets and whether it fits your week before adding it.</p>
          </div>
          {choices.length > 0 && <label className="my-courses-search">
            <Search size={14} aria-hidden="true" />
            <span className="visually-hidden">Search electives</span>
            <input type="search" value={search} placeholder="Search electives"
              onChange={(event) => setSearch(event.target.value)} />
          </label>}
        </div>

        {!choices.length ? (
          <p className="my-courses-empty">No additional courses available.</p>
        ) : !shownChoices.length ? (
          <p className="my-courses-empty">No electives match “{search.trim()}”.</p>
        ) : (
          <ul className="course-grid">
            {shownChoices.map((course) => {
              const sessions = published.get(course.id) ?? [];
              const clashes = clashesFor(sessions, mySessions);
              return <CourseCard key={course.id} course={course} sessions={sessions} tag="Elective"
                tone={clashes.length ? "clash" : undefined}
                footer={<div className="course-card-footer">
                  <FitStatus sessions={sessions} clashes={clashes} />
                  <button type="button" className="btn btn-sm course-card-add" aria-label={`Add ${course.name}`}
                    disabled={busy || typeof onAdd !== "function"} onClick={() => requestAdd(course)}>
                    <Plus size={14} aria-hidden="true" />
                    Add to my timetable
                  </button>
                </div>} />;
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
