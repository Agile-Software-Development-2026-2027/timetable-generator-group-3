"use client";

import { useEffect, useState } from "react";
import { subscribeToRequests } from "../../lib/request-activity.js";

// Quick requests finish before the bar appears, so it never flickers.
const SHOW_AFTER_MS = 150;

export function Spinner() {
  return <span className="spinner" aria-hidden="true" />;
}

// A loading message: spinner plus text. The caller decides the role.
export function LoadingText({ children }) {
  return <span className="loading-text"><Spinner />{children}</span>;
}

// Thin bar under the top bar while any request to the backend is in flight.
export function ActivityBar() {
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    let timer = null;
    const unsubscribe = subscribeToRequests((pending) => {
      if (pending > 0 && timer === null) {
        timer = window.setTimeout(() => setBusy(true), SHOW_AFTER_MS);
      } else if (pending === 0) {
        window.clearTimeout(timer);
        timer = null;
        setBusy(false);
      }
    });
    return () => { window.clearTimeout(timer); unsubscribe(); };
  }, []);
  return <div className={`activity-bar${busy ? " is-busy" : ""}`} aria-hidden="true" data-testid="activity-bar" />;
}

// Placeholder rows for a table that is loading for the first time.
export function SkeletonRows({ columns, rows = 5, label }) {
  return Array.from({ length: rows }, (_, row) => (
    <tr className="skeleton-row" key={row} aria-hidden={row > 0 ? "true" : undefined}>
      {Array.from({ length: columns }, (_, column) => (
        <td key={column}>
          {row === 0 && column === 0 && <span className="visually-hidden" role="status">{label}</span>}
          <span className="skeleton-bar" aria-hidden="true" style={{ width: `${column === 0 ? 70 : 40 + ((row * 17 + column * 23) % 45)}%` }} />
        </td>
      ))}
    </tr>
  ));
}

// Full-page wait (e.g. while the session is checked): the university mark and a sweeping bar.
export function PageLoader({ label }) {
  return <div className="page-loader" role="status">
    <span className="page-loader-mark" aria-hidden="true">
      <img src="/unical-logo-white.svg" alt="" width={147} height={12} />
    </span>
    <span className="page-loader-track" aria-hidden="true"><span /></span>
    <span className="page-loader-label">{label}</span>
  </div>;
}

// Where each placeholder class sits: [day, first row, rows]. Fixed so the
// layout does not jump between renders.
const SKELETON_EVENTS = [[0, 1, 3], [0, 5, 2], [1, 0, 2], [1, 4, 3], [2, 2, 3],
  [3, 1, 2], [3, 5, 2], [4, 0, 3], [4, 4, 2]];
const SKELETON_DAYS = 5;
const SKELETON_ROWS = 8;

// Placeholder week while a calendar loads: day columns with shimmering classes.
export function CalendarSkeleton({ label }) {
  return <div className="calendar-skeleton" role="status">
    <span className="visually-hidden">{label}</span>
    <div className="calendar-skeleton-head" aria-hidden="true">
      <span />
      {Array.from({ length: SKELETON_DAYS }, (_, day) => <span key={day}><i className="skeleton-bar" /></span>)}
    </div>
    <div className="calendar-skeleton-body" aria-hidden="true"
      style={{ "--skeleton-rows": SKELETON_ROWS, "--skeleton-days": SKELETON_DAYS }}>
      {Array.from({ length: SKELETON_ROWS }, (_, row) => <i key={row} className="calendar-skeleton-hour"
        style={{ gridRow: row + 1 }} />)}
      {SKELETON_EVENTS.map(([day, row, rows], index) => <span key={index} className="calendar-skeleton-event"
        style={{ gridColumn: day + 2, gridRow: `${row + 1} / span ${rows}`, animationDelay: `${(index % 4) * 120}ms` }}>
        <i className="skeleton-bar" /><i className="skeleton-bar" />
      </span>)}
    </div>
  </div>;
}

// Placeholder form fields (label + input) while a form loads.
export function FieldsSkeleton({ label, fields = 3 }) {
  return <div className="fields-skeleton" role="status">
    <span className="visually-hidden">{label}</span>
    {Array.from({ length: fields }, (_, index) => <span key={index} className="fields-skeleton-field" aria-hidden="true">
      <i className="skeleton-bar fields-skeleton-label" />
      <i className="skeleton-bar fields-skeleton-input" />
    </span>)}
  </div>;
}
