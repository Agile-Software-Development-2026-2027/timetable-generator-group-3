// KAN-73: helpers for the director's Availability panel.

const pad = (value) => String(value).padStart(2, "0");

// ISO date from the API → value of an <input type="datetime-local">, in local time.
export function toInputValue(iso) {
  if (!iso) return "";
  const date = new Date(iso);
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`
    + `T${pad(date.getHours())}:${pad(date.getMinutes())}`;
}

// <input type="datetime-local"> value (local time) → ISO date for the API.
export function toIsoString(inputValue) {
  return inputValue ? new Date(inputValue).toISOString() : "";
}

export function windowFormError(form) {
  if (!form.opens_at || !form.closes_at) return "Choose when the window opens and closes.";
  if (new Date(form.closes_at) <= new Date(form.opens_at)) return "The window must close after it opens.";
  return "";
}

// "upcoming", "open" or "closed"; null when no window was set. The API computes
// the state with the server's clock; the browser's clock is only a fallback.
export function windowState(availabilityWindow, now = new Date()) {
  if (!availabilityWindow) return null;
  if (availabilityWindow.state) return availabilityWindow.state;
  if (now < new Date(availabilityWindow.opens_at)) return "upcoming";
  return availabilityWindow.is_open ? "open" : "closed";
}

export function progressLabel(status) {
  return `${status.submitted} / ${status.total} ${status.total === 1 ? "teacher" : "teachers"} submitted`;
}

export function formatDate(iso) {
  return new Date(iso).toLocaleString("en-GB", {
    weekday: "short", day: "numeric", month: "short", hour: "2-digit", minute: "2-digit",
  });
}
