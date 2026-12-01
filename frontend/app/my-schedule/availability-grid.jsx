"use client";

import { Fragment, useEffect, useRef, useState } from "react";
import { apiRequest } from "../../lib/api.js";
import {
  STATES, STATE_LABELS, cellKey, cellsFromEntries, daysFromGrid, entriesFromCells, gapBefore, keysBetween,
  nextState, sameCells, setCells,
} from "./availability-grid.mjs";

const LEAVE_MESSAGE = "You have unsaved availability changes. Leave this page without saving?";

// Warn before the page is closed or left through a link while changes are unsaved.
export function useLeaveWarning(dirty) {
  useEffect(() => {
    if (!dirty) return undefined;
    const beforeUnload = (event) => { event.preventDefault(); event.returnValue = ""; };
    const linkClick = (event) => {
      const link = event.target.closest?.("a[href]");
      if (link && !window.confirm(LEAVE_MESSAGE)) {
        event.preventDefault();
        event.stopPropagation();
      }
    };
    window.addEventListener("beforeunload", beforeUnload);
    document.addEventListener("click", linkClick, true);
    return () => {
      window.removeEventListener("beforeunload", beforeUnload);
      document.removeEventListener("click", linkClick, true);
    };
  }, [dirty]);
}

// Placeholder grid while the slot configuration and the saved availability load.
function AvailabilitySkeleton() {
  return <div className="availability-skeleton" role="status">
    <span className="visually-hidden">Loading your availability…</span>
    <div className="availability-skeleton-grid" aria-hidden="true">
      <span />
      {Array.from({ length: 5 }, (_, day) => <i key={`d${day}`} className="skeleton-bar availability-skeleton-day" />)}
      {Array.from({ length: 10 }, (_, row) => <Fragment key={row}>
        <i className="skeleton-bar availability-skeleton-time" />
        {Array.from({ length: 5 }, (_, day) => <i key={day} className="skeleton-bar availability-skeleton-cell"
          style={{ animationDelay: `${((row + day) % 5) * 90}ms` }} />)}
      </Fragment>)}
    </div>
  </div>;
}

// KAN-58: working days × slot-config blocks; each block is available, unavailable or preferred.
export default function AvailabilityGrid({ teacherId, onDirtyChange, onSaved }) {
  const [days, setDays] = useState([]);
  const [saved, setSaved] = useState({});
  const [cells, setCellState] = useState({});
  const [status, setStatus] = useState("loading");
  const [message, setMessage] = useState(null);
  const [saving, setSaving] = useState(false);
  const drag = useRef(null);
  const endpoint = `/teachers/${teacherId}/availability`;

  useEffect(() => {
    let active = true;
    setStatus("loading");
    Promise.all([apiRequest("/slot-config/grid"), apiRequest(endpoint)])
      .then(([grid, entries]) => {
        if (!active) return;
        const gridDays = daysFromGrid(grid);
        const current = cellsFromEntries(entries, gridDays);
        setDays(gridDays);
        setSaved(current);
        setCellState(current);
        setStatus("ready");
      })
      .catch((error) => {
        if (!active) return;
        setMessage({ type: "error", text: error.message });
        setStatus("error");
      });
    return () => { active = false; };
  }, [endpoint]);

  const dirty = !sameCells(cells, saved);
  useEffect(() => { onDirtyChange?.(dirty); }, [dirty, onDirtyChange]);

  useEffect(() => {
    const stop = () => { drag.current = null; };
    window.addEventListener("pointerup", stop);
    return () => window.removeEventListener("pointerup", stop);
  }, []);

  function update(next) {
    setMessage(null);
    setCellState(next);
  }

  function startDrag(event, dayIndex, slotIndex) {
    if (event.button > 0) return; // only the main button (or touch) starts a selection
    const key = cellKey(days[dayIndex].weekday, days[dayIndex].slots[slotIndex].index);
    const state = nextState(cells[key] ?? "available");
    drag.current = { from: { dayIndex, slotIndex }, state, base: cells };
    update(setCells(cells, [key], state));
  }

  function extendDrag(dayIndex, slotIndex) {
    if (!drag.current) return;
    const { from, state, base } = drag.current;
    update(setCells(base, keysBetween(days, from, { dayIndex, slotIndex }), state));
  }

  // Keyboard: Enter or Space cycles the block (a click with detail 0), arrows move between blocks.
  function keyboardClick(event, key) {
    if (event.detail === 0) update(setCells(cells, [key], nextState(cells[key] ?? "available")));
  }

  function moveFocus(event, dayIndex, slotIndex) {
    const moves = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] };
    const move = moves[event.key];
    if (!move) return;
    event.preventDefault();
    const target = event.currentTarget.closest("table")
      ?.querySelector(`[data-cell="${dayIndex + move[0]}-${slotIndex + move[1]}"]`);
    target?.focus();
  }

  async function save() {
    setSaving(true);
    setMessage(null);
    try {
      const entries = await apiRequest(endpoint, {
        method: "PUT", body: JSON.stringify(entriesFromCells(cells, days)),
      });
      const current = cellsFromEntries(entries, days);
      setSaved(current);
      setCellState(current);
      setMessage({ type: "success", text: "Availability saved." });
      onSaved?.(entries);
    } catch (error) {
      setMessage({ type: "error", text: error.message });
    } finally {
      setSaving(false);
    }
  }

  const rows = days[0]?.slots ?? [];
  const counts = Object.values(cells).reduce((total, state) => ({ ...total, [state]: (total[state] ?? 0) + 1 }), {});

  return <section className="card campus-card availability-panel" aria-labelledby="availability-title">
    <div className="availability-heading">
      <div>
        <h2 id="availability-title" className="availability-title">Weekly availability</h2>
        <p className="availability-help">
          Click a block to switch between Available, Unavailable and Preferred. Drag to change several blocks.
          With the keyboard, use the arrow keys and Enter.
        </p>
      </div>
      <ul className="availability-legend" aria-label="Availability key">
        {STATES.map((state) => <li key={state}>
          <i className={`availability-swatch availability-${state}`} aria-hidden="true" />{STATE_LABELS[state]}
          {status === "ready" && state !== "available" && <span className="availability-count">{counts[state] ?? 0}</span>}
        </li>)}
      </ul>
    </div>

    {status === "loading" && <AvailabilitySkeleton />}
    {status === "ready" && !rows.length && <p className="text-secondary">No working days are configured yet.</p>}
    {status === "ready" && rows.length > 0 && <div className="table-responsive">
      <table className="availability-grid" aria-label="Weekly availability">
        <thead>
          <tr><th scope="col"><span className="visually-hidden">Time</span></th>
            {days.map((day) => <th scope="col" key={day.weekday}>{day.name}</th>)}</tr>
        </thead>
        <tbody>
          {rows.map((row, slotIndex) => {
            // A pause in the configured grid: shown, but not clickable and never saved.
            const gap = gapBefore(rows, slotIndex);
            return <Fragment key={row.index}>
          {gap && <tr className="availability-gap">
            <th scope="rowgroup" colSpan={days.length + 1}>Lunch break <span>{gap.start}–{gap.end}</span></th>
          </tr>}
          <tr>
            <th scope="row">{row.start}</th>
            {days.map((day, dayIndex) => {
              const slot = day.slots[slotIndex];
              if (!slot) return <td key={day.weekday} />;
              const key = cellKey(day.weekday, slot.index);
              const state = cells[key] ?? "available";
              return <td key={day.weekday}>
                <button type="button" data-cell={`${dayIndex}-${slotIndex}`}
                  className={`availability-cell availability-${state}`}
                  aria-label={`${day.name} ${slot.start}–${slot.end}: ${STATE_LABELS[state]}`}
                  onPointerDown={(event) => startDrag(event, dayIndex, slotIndex)}
                  onPointerEnter={() => extendDrag(dayIndex, slotIndex)}
                  onClick={(event) => keyboardClick(event, key)}
                  onKeyDown={(event) => moveFocus(event, dayIndex, slotIndex)} />
              </td>;
            })}
          </tr>
          </Fragment>;
          })}
        </tbody>
      </table>
    </div>}

    {message && <p className={`availability-message availability-message-${message.type}`}
      role={message.type === "error" ? "alert" : "status"}>{message.text}</p>}
    {status === "ready" && <div className="availability-actions">
      {dirty && <span className="availability-dirty" role="status">Unsaved changes</span>}
      <button type="button" className="btn btn-outline-secondary btn-sm" disabled={!dirty || saving}
        onClick={() => update(saved)}>Discard changes</button>
      <button type="button" className="btn btn-campus btn-sm" disabled={!dirty || saving} onClick={save}>
        {saving ? "Saving…" : "Save availability"}
      </button>
    </div>}
  </section>;
}
