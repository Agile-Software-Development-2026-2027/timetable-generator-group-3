"use client";

import { useEffect, useState } from "react";
import { apiRequest } from "../../lib/api.js";

// KAN-66: every publication of a degree, with labels, restore to draft and compare.

const WEEKDAYS = ["Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday", "Sunday"];

export function versionName(version) {
  return version.label || `Published ${new Date(version.published_at).toLocaleString()}`;
}

export function describeSession(item) {
  const time = `${item.start_time.slice(0, 5)}–${item.end_time.slice(0, 5)}`;
  return `${WEEKDAYS[item.weekday]} ${time} · ${item.room_code || "No room"}`;
}

function ChangeList({ title, items, render, tone }) {
  return <section className={`version-changes version-changes-${tone}`} aria-label={title}>
    <h4>{title} <span>{items.length}</span></h4>
    {items.length ? <ul>{items.map(render)}</ul> : <p className="text-secondary small mb-0">None</p>}
  </section>;
}

function Comparison({ comparison, onClose }) {
  const { a, b, added, removed, moved, unchanged } = comparison;
  return <div className="version-comparison">
    <div className="version-comparison-heading">
      <p className="mb-0">From <strong>{versionName(a)}</strong> to <strong>{versionName(b)}</strong>
        <span className="text-secondary"> · {unchanged} unchanged</span></p>
      <button type="button" className="btn btn-sm btn-light" onClick={onClose}>Back to versions</button>
    </div>
    <ChangeList title="Added" tone="added" items={added} render={(item, index) => <li key={index}>
      <strong>{item.course_name}</strong> {describeSession(item)}</li>} />
    <ChangeList title="Removed" tone="removed" items={removed} render={(item, index) => <li key={index}>
      <strong>{item.course_name}</strong> {describeSession(item)}</li>} />
    <ChangeList title="Moved" tone="moved" items={moved} render={(item, index) => <li key={index}>
      <strong>{item.before.course_name}</strong> {describeSession(item.before)}
      <span aria-label="moved to"> → </span>{describeSession(item.after)}</li>} />
  </div>;
}

export function VersionsPanel({ degreeId, degreeName, onRestored }) {
  const [open, setOpen] = useState(false);
  const [versions, setVersions] = useState(null);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [busy, setBusy] = useState(false);
  const [editing, setEditing] = useState(null);
  const [labelDraft, setLabelDraft] = useState("");
  const [restoring, setRestoring] = useState(null);
  const [selected, setSelected] = useState([]);
  const [comparison, setComparison] = useState(null);
  // Restored classes that break a rule as things are now (room taken, teacher unavailable…).
  const [restoreConflicts, setRestoreConflicts] = useState([]);

  // Load the list each time the dialog opens, so a publication made meanwhile shows up.
  useEffect(() => {
    if (!open || !degreeId) return undefined;
    let active = true;
    setVersions(null);
    setError("");
    apiRequest(`/timetable/versions?degree_id=${encodeURIComponent(degreeId)}`)
      .then((rows) => { if (active) setVersions(rows); })
      .catch((cause) => { if (active) setError(`Could not load the versions: ${cause.message}`); });
    return () => { active = false; };
  }, [open, degreeId]);

  useEffect(() => {
    if (!open) return undefined;
    function closeOnEscape(event) {
      if (event.key === "Escape") close();
    }
    window.addEventListener("keydown", closeOnEscape);
    return () => window.removeEventListener("keydown", closeOnEscape);
  }, [open]);

  function close() {
    setOpen(false);
    setEditing(null);
    setRestoring(null);
    setSelected([]);
    setComparison(null);
    setNotice("");
    setRestoreConflicts([]);
  }

  async function saveLabel(version) {
    setBusy(true);
    setError("");
    try {
      const saved = await apiRequest(`/timetable/versions/${version.id}`, {
        method: "PATCH", body: JSON.stringify({ label: labelDraft }),
      });
      setVersions((rows) => rows.map((row) => (row.id === saved.id ? saved : row)));
      setEditing(null);
    } catch (cause) {
      setError(`Could not save the label: ${cause.message}`);
    } finally {
      setBusy(false);
    }
  }

  async function restore(version) {
    setBusy(true);
    setError("");
    try {
      const result = await apiRequest(`/timetable/versions/${version.id}/restore`, { method: "POST" });
      setRestoring(null);
      setNotice(`${versionName(version)} is now the draft: ${result.restored} classes restored`
        + (result.skipped ? `, ${result.skipped} skipped because their course no longer exists.` : ".")
        + " Review it and publish when ready.");
      setRestoreConflicts(result.conflicts ?? []);
      await onRestored?.();
    } catch (cause) {
      setError(`Could not restore the version: ${cause.message}`);
    } finally {
      setBusy(false);
    }
  }

  async function compare() {
    // Oldest first, so the comparison reads "from the older to the newer".
    const [older, newer] = [...selected].sort((x, y) => x - y);
    setBusy(true);
    setError("");
    try {
      setComparison(await apiRequest(`/timetable/versions/compare?a=${older}&b=${newer}`));
    } catch (cause) {
      setError(`Could not compare the versions: ${cause.message}`);
    } finally {
      setBusy(false);
    }
  }

  function toggleSelected(id) {
    setSelected((ids) => (ids.includes(id) ? ids.filter((value) => value !== id)
      : [...ids, id].slice(-2)));
  }

  return <>
    <button type="button" className="btn timetable-publication-toggle" aria-haspopup="dialog"
      disabled={!degreeId} onClick={() => setOpen(true)}>
      Versions
    </button>
    {open && <div className="generation-confirm-backdrop" role="presentation"
      onMouseDown={(event) => { if (event.target === event.currentTarget) close(); }}>
      <section className="generation-confirm-dialog publication-info-dialog versions-dialog" role="dialog"
        aria-modal="true" aria-labelledby="versions-title">
        <button type="button" className="session-details-close publication-info-close"
          aria-label="Close versions" onClick={close}>×</button>
        <p className="eyebrow">{degreeName}</p>
        <h2 id="versions-title">Published versions</h2>

        {error && <p role="alert" className="text-danger small">{error}</p>}
        {notice && <p role="status" className="version-notice">{notice}</p>}
        {restoreConflicts.length > 0 && <section className="version-restore-conflicts" role="alert"
          aria-label="Conflicts in the restored draft">
          <p className="mb-1"><strong>{restoreConflicts.length} restored {restoreConflicts.length === 1
            ? "class conflicts" : "classes conflict"} with the timetable as it is now.</strong> Fix them
            in the calendar before publishing.</p>
          <ul>{restoreConflicts.map((conflict, index) => <li key={index}>
            {conflict.course_name}, {describeSession(conflict)}: {conflict.messages.join(" ")}
          </li>)}</ul>
        </section>}

        {comparison ? <Comparison comparison={comparison} onClose={() => setComparison(null)} />
          : versions === null ? !error && <p className="text-secondary small" role="status">Loading versions…</p>
            : !versions.length ? <p className="text-secondary">Nothing has been published for this degree yet.
              Each publication is kept here.</p>
              : <>
                <p className="text-secondary small">Tick two versions to compare them.</p>
                <ul className="version-list">
                  {versions.map((version) => <li key={version.id} className="version-item">
                    <input type="checkbox" className="form-check-input" checked={selected.includes(version.id)}
                      aria-label={`Compare ${versionName(version)}`} onChange={() => toggleSelected(version.id)} />
                    <div className="version-item-body">
                      {editing === version.id
                        ? <form className="version-label-form" onSubmit={(event) => {
                          event.preventDefault();
                          saveLabel(version);
                        }}>
                          <input className="form-control form-control-sm" value={labelDraft} maxLength={255}
                            aria-label="Version label" placeholder="e.g. Before exams" autoFocus
                            onChange={(event) => setLabelDraft(event.target.value)} />
                          <button type="submit" className="btn btn-sm btn-campus" disabled={busy}>Save</button>
                          <button type="button" className="btn btn-sm btn-light" onClick={() => setEditing(null)}>Cancel</button>
                        </form>
                        : <strong>{versionName(version)}</strong>}
                      <small className="text-secondary">
                        {version.label && `${new Date(version.published_at).toLocaleString()} · `}
                        {version.session_count} {version.session_count === 1 ? "class" : "classes"}
                      </small>
                      {restoring === version.id && <div className="version-restore-confirm" role="group"
                        aria-label="Confirm restore">
                        <p className="mb-2">Replace the current draft with this version? The published
                          timetable stays as it is until you publish again.</p>
                        <button type="button" className="btn btn-sm btn-campus" disabled={busy}
                          onClick={() => restore(version)}>{busy ? "Restoring…" : "Restore to draft"}</button>
                        <button type="button" className="btn btn-sm btn-light" disabled={busy}
                          onClick={() => setRestoring(null)}>Cancel</button>
                      </div>}
                    </div>
                    {editing !== version.id && restoring !== version.id && <div className="version-item-actions">
                      <button type="button" className="btn btn-sm btn-light"
                        aria-label={`Rename ${versionName(version)}`}
                        onClick={() => { setEditing(version.id); setLabelDraft(version.label ?? ""); }}>
                        Rename
                      </button>
                      <button type="button" className="btn btn-sm btn-outline-secondary"
                        aria-label={`Restore ${versionName(version)} to draft`}
                        onClick={() => { setRestoring(version.id); setNotice(""); setRestoreConflicts([]); }}>
                        Restore
                      </button>
                    </div>}
                  </li>)}
                </ul>
                <div className="generation-confirm-actions">
                  <button type="button" className="btn btn-light" onClick={close}>Close</button>
                  <button type="button" className="btn btn-campus" disabled={selected.length !== 2 || busy}
                    onClick={compare}>Compare selected</button>
                </div>
              </>}
      </section>
    </div>}
  </>;
}
