"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { apiRequest } from "../../lib/api.js";
import { bannerState, bannerText, hasSubmitted } from "./availability-banner.mjs";

// KAN-73: the availability deadline and the Submit availability button.
// `dirty` blocks submitting while the grid has unsaved changes; `onChange`
// tells the page whether the window is open, so it can make the grid read-only.
export default function AvailabilityBanner({ teacherId, dirty = false, onChange, editLink = false }) {
  const [view, setView] = useState(null);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState("");

  useEffect(() => {
    let active = true;
    apiRequest(`/teachers/${teacherId}/availability/window`)
      .then((result) => { if (active) setView(result); })
      .catch(() => { if (active) setView(null); });
    return () => { active = false; };
  }, [teacherId]);

  useEffect(() => { onChange?.(view); }, [view, onChange]);

  const state = bannerState(view);
  if (!state) return null;
  const text = bannerText(view);

  async function submit() {
    setSubmitting(true);
    setError("");
    try {
      setView(await apiRequest(`/teachers/${teacherId}/availability/submit`, { method: "POST" }));
    } catch (cause) {
      setError(cause.message);
    } finally {
      setSubmitting(false);
    }
  }

  return <section className={`availability-banner availability-banner-${state}${hasSubmitted(view) ? " is-submitted" : ""}`}
    aria-label="Availability deadline">
    <div>
      <strong>{text.title}</strong>
      <p className="mb-0">{text.detail}</p>
      {dirty && state === "open" && <p className="mb-0 small">Save your changes before submitting.</p>}
      {error && <p className="mb-0 small text-danger" role="alert">{error}</p>}
    </div>
    <div className="availability-banner-actions">
      {editLink && state === "open" && <Link className="btn btn-sm btn-outline-secondary" href="/my-availability">
        Edit my availability
      </Link>}
      {state === "open" && <button type="button" className="btn btn-sm btn-campus" disabled={dirty || submitting}
        onClick={submit}>
        {submitting ? "Submitting…" : hasSubmitted(view) ? "Submit again" : "Submit availability"}
      </button>}
    </div>
  </section>;
}
