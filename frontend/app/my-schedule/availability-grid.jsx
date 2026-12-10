"use client";

import { Fragment, useEffect, useRef, useState } from "react";
import { apiRequest } from "../../lib/api.js";
import {
  STATES, STATE_LABELS, cellKey, cellsFromEntries, daysFromGrid, entriesFromCells, gapBefore, keysBetween,
  sameCells, setCells,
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

// Where the menu opens: just below the last picked block, kept inside the panel.
function menuPlacement(cell, container) {
  const box = cell.getBoundingClientRect();
  const frame = container.getBoundingClientRect();
  const width = 210;
  const left = Math.min(Math.max(box.left - frame.left, 12), Math.max(frame.width - width - 12, 12));
  return { top: `${box.bottom - frame.top + 6}px`, left: `${left}px` };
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
// KAN-73: `readOnly` while the availability window is closed (the API refuses changes).
export default function AvailabilityGrid({ teacherId, onDirtyChange, onSaved, readOnly = false }) {
  const [days, setDays] = useState([]);
  const [saved, setSaved] = useState({});
  const [cells, setCellState] = useState({});
  const [status, setStatus] = useState("loading");
  const [message, setMessage] = useState(null);
  const [saving, setSaving] = useState(false);
  // The blocks picked by a click or a drag; the menu opens once the pick is finished.
  const [selection, setSelection] = useState(null);
  const drag = useRef(null);
  const panel = useRef(null);
  const menu = useRef(null);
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

  // Releasing the pointer ends the drag and opens the menu for the picked blocks.
  useEffect(() => {
    const stop = () => {
      if (!drag.current) return;
      drag.current = null;
      setSelection((current) => (current ? { ...current, open: true } : current));
    };
    window.addEventListener("pointerup", stop);
    return () => window.removeEventListener("pointerup", stop);
  }, []);

  // Focus the first option when the menu opens; Escape or a click outside closes it.
  useEffect(() => {
    if (!selection?.open) return undefined;
    menu.current?.querySelector("button")?.focus();
    const closeOnEscape = (event) => { if (event.key === "Escape") closeMenu(); };
    const closeOnOutside = (event) => {
      if (!menu.current?.contains(event.target) && !event.target.closest?.(".availability-cell")) closeMenu();
    };
    document.addEventListener("keydown", closeOnEscape);
    document.addEventListener("pointerdown", closeOnOutside);
    return () => {
      document.removeEventListener("keydown", closeOnEscape);
      document.removeEventListener("pointerdown", closeOnOutside);
    };
  }, [selection?.open]);

  function update(next) {
    setMessage(null);
    setCellState(next);
  }

  function select(from, to, open) {
    setSelection({ from, to, keys: keysBetween(days, from, to), open });
  }

  function startDrag(event, dayIndex, slotIndex) {
    if (readOnly) return;
    if (event.button > 0) return; // only the main button (or touch) starts a selection
    const from = { dayIndex, slotIndex };
    drag.current = from;
    select(from, from, false);
  }

  function extendDrag(dayIndex, slotIndex) {
    if (readOnly) return;
    if (!drag.current) return;
    select(drag.current, { dayIndex, slotIndex }, false);
  }

  // Keyboard: Enter or Space on a block (a click with detail 0) opens the menu for that block.
  function keyboardClick(event, dayIndex, slotIndex) {
    if (readOnly) return;
    if (event.detail === 0) select({ dayIndex, slotIndex }, { dayIndex, slotIndex }, true);
  }

  function closeMenu() {
    const corner = selection?.to;
    setSelection(null);
    if (corner) panel.current?.querySelector(`[data-cell="${corner.dayIndex}-${corner.slotIndex}"]`)?.focus();
  }

  function apply(state) {
    update(setCells(cells, selection.keys, state));
    closeMenu();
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

  const selected = new Set(selection?.keys ?? []);
  const corner = selection?.to;
  const anchor = selection?.open && corner
    ? panel.current?.querySelector(`[data-cell="${corner.dayIndex}-${corner.slotIndex}"]`) : null;
  const menuPosition = anchor && panel.current ? menuPlacement(anchor, panel.current) : null;

  return <section ref={panel} className="card campus-card availability-panel" aria-labelledby="availability-title">
    <div className="availability-heading">
      <div>
        <h2 id="availability-title" className="availability-title">Weekly availability</h2>
        <p className="availability-help">
          Click a block, or drag across several, then choose how to mark them.
          With the keyboard, move with the arrow keys and press Enter.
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
                <button type="button" data-cell={`${dayIndex}-${slotIndex}`} disabled={readOnly}
                  className={`availability-cell availability-${state}${selected.has(key) ? " is-selected" : ""}`}
                  aria-label={`${day.name} ${slot.start}–${slot.end}: ${STATE_LABELS[state]}`}
                  onPointerDown={(event) => startDrag(event, dayIndex, slotIndex)}
                  onPointerEnter={() => extendDrag(dayIndex, slotIndex)}
                  onClick={(event) => keyboardClick(event, dayIndex, slotIndex)}
                  onKeyDown={(event) => moveFocus(event, dayIndex, slotIndex)} />
              </td>;
            })}
          </tr>
          </Fragment>;
          })}
        </tbody>
      </table>
    </div>}

    {selection?.open && !readOnly && <div ref={menu} className="availability-menu" role="dialog"
      aria-label={`Mark ${selection.keys.length} ${selection.keys.length === 1 ? "block" : "blocks"}`}
      style={menuPosition ?? undefined}>
      <p className="availability-menu-title">
        Mark {selection.keys.length} {selection.keys.length === 1 ? "block" : "blocks"} as
      </p>
      {STATES.map((state) => <button key={state} type="button" className="availability-menu-option"
        onClick={() => apply(state)}>
        <i className={`availability-swatch availability-${state}`} aria-hidden="true" />{STATE_LABELS[state]}
      </button>)}
      <button type="button" className="availability-menu-cancel" onClick={closeMenu}>Cancel</button>
    </div>}

    {message && <p className={`availability-message availability-message-${message.type}`}
      role={message.type === "error" ? "alert" : "status"}>{message.text}</p>}
    {status === "ready" && readOnly && <p className="availability-message" role="status">
      The availability window is closed: your availability is read-only.
    </p>}
    {status === "ready" && !readOnly && <div className="availability-actions">
      {dirty && <span className="availability-dirty" role="status">Unsaved changes</span>}
      <button type="button" className="btn btn-outline-secondary btn-sm" disabled={!dirty || saving}
        onClick={() => update(saved)}>Discard changes</button>
      <button type="button" className="btn btn-campus btn-sm" disabled={!dirty || saving} onClick={save}>
        {saving ? "Saving…" : "Save availability"}
      </button>
    </div>}
  </section>;
}
