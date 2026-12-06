import { accessToken, API_URL } from "../../lib/api.js";

// KAN-63: GET /timetable/export/csv for one degree, optionally one semester.
// KAN-81: or for the room or teacher shown in the calendar, with the calendar's
// year filter and "Search classes" text, so the file matches the screen.
export function timetableCsvPath(degreeId, semesterId, { roomId, teacherId, yearId, search } = {}) {
  const params = new window.URLSearchParams();
  if (degreeId) params.set("degree_id", String(degreeId));
  if (semesterId) params.set("semester_id", String(semesterId));
  else if (yearId) params.set("year_id", String(yearId));
  if (roomId) params.set("room_id", String(roomId));
  if (teacherId) params.set("teacher_id", String(teacherId));
  if (search && search.trim()) params.set("search", search.trim());
  return `/timetable/export/csv?${params}`;
}

// The backend names the file after the degree and semester (Content-Disposition).
export function filenameFrom(contentDisposition) {
  return /filename="([^"]+)"/.exec(contentDisposition ?? "")?.[1] ?? "timetable.csv";
}

// The endpoint needs the access token, so a plain link cannot download it:
// fetch the file, then save it through a temporary object URL.
export async function downloadTimetableCsv(degreeId, semesterId, { token, ...filters } = {}) {
  const bearer = token === undefined ? await accessToken() : token;
  const response = await fetch(`${API_URL}${timetableCsvPath(degreeId, semesterId, filters)}`, {
    headers: bearer ? { Authorization: `Bearer ${bearer}` } : {},
  });
  if (!response.ok) {
    const body = await response.json().catch(() => null);
    throw new Error(typeof body?.detail === "string" ? body.detail : `Export failed (${response.status}).`);
  }
  const url = window.URL.createObjectURL(await response.blob());
  const link = document.createElement("a");
  link.href = url;
  link.download = filenameFrom(response.headers?.get?.("Content-Disposition"));
  document.body.appendChild(link);
  link.click();
  link.remove();
  window.URL.revokeObjectURL(url);
}
