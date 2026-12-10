// KAN-73: what the teacher's availability banner says, from
// GET /teachers/{id}/availability/window.

// null (no window: nothing to show), "upcoming", "open" or "closed".
// The API computes the state with the server's clock; the browser's clock is only a fallback.
export function bannerState(view, now = new Date()) {
  if (view?.state) return view.state === "none" ? null : view.state;
  if (!view?.opens_at) return null;
  if (view.is_open) return "open";
  return now < new Date(view.opens_at) ? "upcoming" : "closed";
}

// Editing is only blocked once a window exists and is not open (same rule as the API).
export function isReadOnly(view) {
  return Boolean(view?.opens_at) && !view.is_open;
}

// A submission counts for the current window only.
export function hasSubmitted(view) {
  return Boolean(view?.submitted_at && view.opens_at && new Date(view.submitted_at) >= new Date(view.opens_at));
}

export function formatWhen(iso) {
  return new Date(iso).toLocaleString("en-GB", {
    weekday: "short", day: "numeric", month: "short", hour: "2-digit", minute: "2-digit",
  });
}

export function bannerText(view, now = new Date()) {
  const state = bannerState(view, now);
  const submitted = hasSubmitted(view);
  if (state === "open") {
    return submitted
      ? { title: `Availability submitted on ${formatWhen(view.submitted_at)}.`,
        detail: `You can still change it and submit again until ${formatWhen(view.closes_at)}.` }
      : { title: `Submit your availability by ${formatWhen(view.closes_at)}.`,
        detail: "Your director needs everyone's availability before generating the timetable." };
  }
  if (state === "upcoming") {
    return { title: `Availability opens on ${formatWhen(view.opens_at)}.`,
      detail: "Until then, your availability is read-only." };
  }
  if (state === "closed") {
    return { title: `The availability window closed on ${formatWhen(view.closes_at)}.`,
      detail: submitted ? "Your availability was submitted. It is now read-only."
        : "Your availability was not submitted. It is now read-only: contact your director." };
  }
  return null;
}
