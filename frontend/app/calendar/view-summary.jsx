"use client";

import { formatHours } from "./view-by.mjs";

// KAN-81: the header above the calendar in the room and teacher views.

export function RoomSummary({ room, occupancy }) {
  const percent = occupancy.total > 0 ? Math.round((occupancy.used / occupancy.total) * 100) : 0;
  return <section className="calendar-view-summary" aria-label={`Room ${room.code}`}>
    <div className="calendar-view-summary-title">
      <h3>{room.code}</h3>
      <span className="calendar-view-chip">{room.capacity} seats</span>
      <span className="calendar-view-chip">{room.has_computers ? "Computers" : "No computers"}</span>
    </div>
    <div className="calendar-view-figure">
      <strong>{occupancy.used} of {occupancy.total} slots used</strong>
      <div className="calendar-view-meter" role="meter" aria-label="Room occupancy"
        aria-valuemin={0} aria-valuemax={occupancy.total} aria-valuenow={occupancy.used}>
        <span style={{ width: `${percent}%` }} />
      </div>
    </div>
  </section>;
}

function LimitFigure({ label, value, limit, unit }) {
  const over = limit != null && value > limit;
  return <div className={`calendar-view-figure${over ? " is-over" : ""}`}>
    <span>{label}</span>
    <strong>{unit(value)}{limit != null && <small> / max {unit(limit)}</small>}</strong>
    {over && <em>Over the limit</em>}
  </div>;
}

// The limits (KAN-72) apply to the teacher's whole week, so the figures use the
// full workload from GET /teachers/{id}/workload. Until it arrives, or if it
// fails, they use the classes on the calendar and say they are partial.
function scopeNote(workload, workloadError) {
  if (workload) {
    const outside = workload.sessions_outside_scope;
    return outside > 0
      ? `Includes ${outside} ${outside === 1 ? "class" : "classes"} in degrees you don't manage, not shown on the calendar.`
      : "";
  }
  return workloadError
    ? `Only classes in your degrees are counted: the full workload could not be loaded (${workloadError}).`
    : "Counting the teacher's classes in every degree…";
}

export function TeacherSummary({ teacher, load, workload, workloadError, limits, limitsError }) {
  const days = (count) => `${count} ${count === 1 ? "day" : "days"}`;
  const figures = workload
    ? {
      weeklyHours: workload.weekly_minutes / 60,
      teachingDays: workload.teaching_days,
      busiestDayHours: workload.busiest_day_minutes / 60,
    }
    : load;
  const note = scopeNote(workload, workloadError);
  return <section className="calendar-view-summary" aria-label={`Teacher ${teacher.name}`}>
    <div className="calendar-view-summary-title">
      <h3>{teacher.name}</h3>
      <span className="calendar-view-chip">{formatHours(figures.weeklyHours)} per week</span>
    </div>
    <div className="calendar-view-figures">
      <LimitFigure label="Teaching days" value={figures.teachingDays} limit={limits?.max_teaching_days} unit={days} />
      <LimitFigure label="Busiest day" value={figures.busiestDayHours} limit={limits?.max_hours_per_day} unit={formatHours} />
    </div>
    {note && <p className="calendar-view-note" role="note">{note}</p>}
    {limitsError
      ? <p className="calendar-view-note">Workload limits could not be loaded: {limitsError}</p>
      : limits && limits.max_teaching_days == null && limits.max_hours_per_day == null
        && <p className="calendar-view-note">No workload limits are set for this teacher.</p>}
  </section>;
}
