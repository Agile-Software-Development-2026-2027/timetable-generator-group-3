"use client";

import { useEffect, useState } from "react";
import { apiRequest } from "../../lib/api.js";
import {
  formatDate, progressLabel, toInputValue, toIsoString, windowFormError, windowState,
} from "./availability-window.mjs";

const STATE_LABELS = { upcoming: "Not open yet", open: "Open", closed: "Closed" };

// KAN-73: the director opens the availability window and follows who has submitted.
export function AvailabilityPanel({ degreeId, degreeName }) {
  const [status, setStatus] = useState(null);
  const [form, setForm] = useState({ opens_at: "", closes_at: "" });
  const [error, setError] = useState("");
  const [saving, setSaving] = useState(false);
  const [revision, setRevision] = useState(0);

  useEffect(() => {
    let active = true;
    setStatus(null);
    setError("");
    if (!degreeId) return () => { active = false; };
    apiRequest(`/availability/status?degree_id=${encodeURIComponent(degreeId)}`)
      .then((result) => {
        if (!active) return;
        // Ignore anything that is not a status (e.g. an older API without KAN-73).
        if (typeof result?.total !== "number") return;
        setStatus(result);
        setForm({ opens_at: toInputValue(result.window?.opens_at), closes_at: toInputValue(result.window?.closes_at) });
      })
      .catch((cause) => { if (active) setError(`Could not load the availability status: ${cause.message}`); });
    return () => { active = false; };
  }, [degreeId, revision]);

  if (!degreeId) return null;

  async function saveWindow(event) {
    event.preventDefault();
    const formError = windowFormError(form);
    if (formError) {
      setError(formError);
      return;
    }
    setSaving(true);
    setError("");
    try {
      await apiRequest(`/availability/window?degree_id=${encodeURIComponent(degreeId)}`, {
        method: "PUT",
        body: JSON.stringify({ opens_at: toIsoString(form.opens_at), closes_at: toIsoString(form.closes_at) }),
      });
      setRevision((value) => value + 1);
    } catch (cause) {
      setError(cause.message);
    } finally {
      setSaving(false);
    }
  }

  const state = windowState(status?.window);
  const pending = status?.teachers.filter((teacher) => teacher.status === "pending") ?? [];
  const percent = status?.total ? Math.round((status.submitted / status.total) * 100) : 0;

  return <section className="card campus-card availability-window-panel mb-3" aria-labelledby="availability-window-title">
    <div className="availability-window-heading">
      <h2 id="availability-window-title" className="h5 mb-0">Teacher availability{degreeName ? ` · ${degreeName}` : ""}</h2>
      {state && <span className={`availability-window-state availability-window-${state}`}>{STATE_LABELS[state]}</span>}
    </div>

    <form className="availability-window-form" onSubmit={saveWindow} noValidate>
      <label>
        <span className="form-label">Opens</span>
        <input type="datetime-local" className="form-control form-control-sm" value={form.opens_at}
          onChange={(event) => setForm({ ...form, opens_at: event.target.value })} />
      </label>
      <label>
        <span className="form-label">Closes</span>
        <input type="datetime-local" className="form-control form-control-sm" value={form.closes_at}
          onChange={(event) => setForm({ ...form, closes_at: event.target.value })} />
      </label>
      <button className="btn btn-sm btn-outline-secondary" disabled={saving}>
        {saving ? "Saving…" : status?.window ? "Change window" : "Open window"}
      </button>
    </form>
    {status?.window && <p className="text-secondary small mb-2">
      Teachers can submit from {formatDate(status.window.opens_at)} until {formatDate(status.window.closes_at)}.
    </p>}
    {error && <p className="text-danger small mb-2" role="alert">{error}</p>}

    {status && <>
      <div className="availability-window-progress">
        <div className="progress" role="progressbar" aria-label="Teachers who submitted"
          aria-valuemin={0} aria-valuemax={status.total} aria-valuenow={status.submitted}>
          <div className="progress-bar" style={{ width: `${percent}%` }} />
        </div>
        <strong>{progressLabel(status)}</strong>
      </div>
      {!status.total && <p className="text-secondary small mb-0">No teacher is assigned to this degree's courses yet.</p>}
      {pending.length > 0 && <details className="availability-window-pending" open={pending.length <= 8}>
        <summary>{pending.length} pending</summary>
        <ul>{pending.map((teacher) => <li key={teacher.id}>{teacher.name}</li>)}</ul>
      </details>}
    </>}
  </section>;
}
