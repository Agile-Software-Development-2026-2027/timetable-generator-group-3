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

export function TeacherSummary({ teacher, load, limits, limitsError }) {
  const days = (count) => `${count} ${count === 1 ? "day" : "days"}`;
  return <section className="calendar-view-summary" aria-label={`Teacher ${teacher.name}`}>
    <div className="calendar-view-summary-title">
      <h3>{teacher.name}</h3>
      <span className="calendar-view-chip">{formatHours(load.weeklyHours)} per week</span>
    </div>
    <div className="calendar-view-figures">
      <LimitFigure label="Teaching days" value={load.teachingDays} limit={limits?.max_teaching_days} unit={days} />
      <LimitFigure label="Busiest day" value={load.busiestDayHours} limit={limits?.max_hours_per_day} unit={formatHours} />
    </div>
    {limitsError
      ? <p className="calendar-view-note">Workload limits could not be loaded: {limitsError}</p>
      : limits && limits.max_teaching_days == null && limits.max_hours_per_day == null
        && <p className="calendar-view-note">No workload limits are set for this teacher.</p>}
  </section>;
}
