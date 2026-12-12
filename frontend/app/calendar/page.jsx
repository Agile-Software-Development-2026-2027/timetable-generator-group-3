"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { AppNav } from "../components/app-shell.jsx";
import { useAuth } from "../components/auth-provider.jsx";
import { PublicationPanel } from "./publication-panel.jsx";
import { AvailabilityPanel } from "./availability-panel.jsx";
import { PreflightPanel } from "./preflight-panel.jsx";
import SessionDetailsDialog from "./session-details-dialog.jsx";
import SessionCard from "./session-card.jsx";
import { downloadTimetableCsv } from "./export-csv.mjs";
import { VIEW_MODES, matchingOptions, roomOccupancy, sessionInView, teacherLoad } from "./view-by.mjs";
import { RoomSummary, TeacherSummary } from "./view-summary.jsx";
import { apiRequest as request, fetchPreflightWarnings } from "../../lib/api.js";
import FullCalendar from "@fullcalendar/react";
import interactionPlugin from "@fullcalendar/react/interaction";
import dayGridPlugin from "@fullcalendar/react/daygrid";
import timeGridPlugin from "@fullcalendar/react/timegrid";
import listPlugin from "@fullcalendar/react/list";
import breezyThemePlugin from "@fullcalendar/react/themes/breezy";
import {
  DEFAULT_SLOT_CONFIG,
  saveSessionChange,
  calendarEventChanges,
  fetchAllSessions,
  getCourseColors,
  detectSessionConflicts,
  getCalendarVisibleRange,
  getCalendarWeekSettings,
  getResponsiveCalendarView,
} from "./sessions.mjs";

const GENERATION_RESULT_STORAGE_KEY = "timetable-generator:last-generation-result";
const SESSION_COLORS_STORAGE_KEY = "timetable-generator:session-colors";
const DEFAULT_SESSION_COLOR = "#f4dedc";
const DEFAULT_CALENDAR_EVENT_COLOR = "var(--fc-breezy-event)";
const DEFAULT_CALENDAR_EVENT_CONTRAST = "var(--fc-breezy-event-contrast)";
const CALENDAR_VIEW_TITLES = {
  dayGridMonth: "Monthly schedule",
  timeGridWeek: "Weekly schedule",
  timeGridDay: "Daily schedule",
  listWeek: "Weekly agenda",
};

function isStoredGenerationResult(value) {
  return value
    && ["ok", "partial", "infeasible"].includes(value.status)
    && Number.isInteger(value.sessions_created)
    && Array.isArray(value.unscheduled)
    && Number.isInteger(value.degree_id)
    && typeof value.degree_name === "string"
    && Number.isInteger(value.total_required_sessions)
    && typeof value.generated_at === "string"
    && Number.isFinite(Date.parse(value.generated_at));
}

function readableTextColor(hexColor) {
  const channels = hexColor.match(/[a-f\d]{2}/gi)?.map((channel) => Number.parseInt(channel, 16) / 255);
  if (!channels || channels.length !== 3) return "#ffffff";
  const [red, green, blue] = channels.map((channel) => (
    channel <= 0.04045 ? channel / 12.92 : ((channel + 0.055) / 1.055) ** 2.4
  ));
  return (0.2126 * red + 0.7152 * green + 0.0722 * blue) > 0.179 ? "#172a35" : "#ffffff";
}

export default function TimetablePage() {
  const auth = useAuth();
  // KAN-81: "degree" (the original view), "room" or "teacher".
  const [viewMode, setViewMode] = useState("degree");
  // Manual editing stays in the degree view only.
  const canEditSessions =
    auth.status === "signed-in" && auth.role === "director" && viewMode === "degree";

  const [savingSession, setSavingSession] = useState(false);
  const [manualEditError, setManualEditError] = useState([]);
  const manualEditPendingRef = useRef(false);
  const [degrees, setDegrees] = useState([]);
  const [selectedDegreeId, setSelectedDegreeId] = useState("");
  const [semesters, setSemesters] = useState([]);
  const [selectedSemesterId, setSelectedSemesterId] = useState("");
  const [calendarDegreeId, setCalendarDegreeId] = useState("");
  const [calendarYearId, setCalendarYearId] = useState("");
  const [calendarSemesterId, setCalendarSemesterId] = useState("");
  const [calendarSearch, setCalendarSearch] = useState("");
  const [calendarView, setCalendarView] = useState("timeGridWeek");
  const [courses, setCourses] = useState([]);
  const [calendarDegreeStructure, setCalendarDegreeStructure] = useState(null);
  const [calendarStructureError, setCalendarStructureError] = useState("");
  const [rooms, setRooms] = useState([]);
  const [sessions, setSessions] = useState([]);
  const [slotConfig, setSlotConfig] = useState(DEFAULT_SLOT_CONFIG);
  const [sessionColors, setSessionColors] = useState({});
  const [sessionColorError, setSessionColorError] = useState("");
  const [degreeError, setDegreeError] = useState("");
  const [courseError, setCourseError] = useState("");
  const [scheduleError, setScheduleError] = useState("");
  const [generationError, setGenerationError] = useState("");
  const [generationResult, setGenerationResult] = useState(null);
  const [lastGenerationResult, setLastGenerationResult] = useState(null);
  const [generationConfirmationOpen, setGenerationConfirmationOpen] = useState(false);
  const [generating, setGenerating] = useState(false);
  const [preflight, setPreflight] = useState(null);
  const [generationPreflight, setGenerationPreflight] = useState(null);
  const [preflightRevision, setPreflightRevision] = useState(0);
  const [acknowledgedPreflight, setAcknowledgedPreflight] = useState(null);
  const [publicationRevision, setPublicationRevision] = useState(0);
  const [selectedSession, setSelectedSession] = useState(null);
  const [selectedRoomId, setSelectedRoomId] = useState("");
  const [exporting, setExporting] = useState(false);
  const [exportError, setExportError] = useState("");
  const [viewRoomId, setViewRoomId] = useState("");
  const [viewTeacherId, setViewTeacherId] = useState("");
  const [viewSearch, setViewSearch] = useState("");
  const [teachers, setTeachers] = useState(null);
  const [teachersError, setTeachersError] = useState("");
  const [teacherLimits, setTeacherLimits] = useState(null);
  const [teacherWorkload, setTeacherWorkload] = useState(null);
  const calendarRef = useRef(null);
  const calendarScopeInitializedRef = useRef(false);
  const calendarDegreeStructureRef = useRef(null);
  const generateButtonRef = useRef(null);
  const sessionEventElementsRef = useRef(new Map());

  useEffect(() => {
    function syncWeeklyViewToViewport() {
      const calendar = calendarRef.current?.getApi();
      if (!calendar) return;
      const nextView = getResponsiveCalendarView(calendar.view.type, window.innerWidth < 768);
      if (nextView) calendar.changeView(nextView);
    }

    syncWeeklyViewToViewport();
    window.addEventListener("resize", syncWeeklyViewToViewport);
    return () => window.removeEventListener("resize", syncWeeklyViewToViewport);
  }, []);

  useEffect(() => {
    try {
      const saved = window.localStorage.getItem(GENERATION_RESULT_STORAGE_KEY);
      if (!saved) return;
      const result = JSON.parse(saved);
      if (!isStoredGenerationResult(result)) {
        setGenerationError("The saved generation summary is invalid and could not be restored.");
        return;
      }
      setLastGenerationResult(result);
  } catch {
      setGenerationError("The saved generation summary could not be read from this browser.");
    }
  }, []);

  useEffect(() => {
    sessionEventElementsRef.current.forEach((entry, sessionId) => {
      const color = sessionColors[sessionId];
      if (color) {
        entry.element.style.setProperty("--fc-event-color", color);
        entry.element.style.setProperty("--fc-event-contrast-color", readableTextColor(color));
      } else {
        entry.element.style.setProperty("--fc-event-color", entry.defaultColor);
        entry.element.style.setProperty("--fc-event-contrast-color", entry.defaultContrastColor);
      }
    });
  }, [sessionColors]);

  useEffect(() => {
    try {
      const saved = window.localStorage.getItem(SESSION_COLORS_STORAGE_KEY);
      if (!saved) return;
      const colors = JSON.parse(saved);
      if (!colors || typeof colors !== "object" || Array.isArray(colors)
        || Object.values(colors).some((color) => typeof color !== "string" || !/^#[\da-f]{6}$/i.test(color))) {
        throw new Error("Saved class colors are invalid.");
      }
      setSessionColors(colors);
    } catch {
      setSessionColorError("Saved class colors could not be loaded in this browser.");
    }
  }, []);

  useEffect(() => {
    let active = true;
    async function loadData() {
      const [degreeResult, courseResult, roomResult, slotConfigResult, sessionResult] = await Promise.allSettled([
        request("/degrees", { cache: "no-store" }), request("/courses"), request("/rooms"), request("/slot-config"), fetchAllSessions(request),
      ]);
      if (!active) return;
      if (degreeResult.status === "fulfilled") {
        setDegrees(degreeResult.value);
        setSelectedDegreeId((current) => degreeResult.value.some((degree) => String(degree.id) === current)
          ? current
          : degreeResult.value[0] ? String(degreeResult.value[0].id) : "");
        if (degreeResult.value.length > 0) {
          if (!calendarScopeInitializedRef.current) {
            setCalendarDegreeId(String(degreeResult.value[0].id));
            calendarScopeInitializedRef.current = true;
          } else {
            setCalendarDegreeId((current) => current && !degreeResult.value.some(
              (degree) => String(degree.id) === current
            ) ? String(degreeResult.value[0].id) : current);
          }
        }
        setDegreeError("");
      } else {
        setDegreeError(degreeResult.reason.message);
      }
      if (courseResult.status === "fulfilled") {
        setCourses(courseResult.value);
        setCourseError("");
      } else {
        setCourseError(courseResult.reason.message);
      }
      if (roomResult.status === "fulfilled") setRooms(roomResult.value);
      if (slotConfigResult.status === "fulfilled" && slotConfigResult.value && Array.isArray(slotConfigResult.value.working_days)) {
        setSlotConfig({
          working_days: [...slotConfigResult.value.working_days].sort((a, b) => a - b),
          start_time: slotConfigResult.value.start_time.includes(":") ? slotConfigResult.value.start_time : `${slotConfigResult.value.start_time}:00`,
          end_time: slotConfigResult.value.end_time.includes(":") ? slotConfigResult.value.end_time : `${slotConfigResult.value.end_time}:00`,
          block_minutes: Number(slotConfigResult.value.block_minutes),
          // KAN-81: the room occupancy leaves out the lunch break.
          break_start: slotConfigResult.value.break_start ?? null,
          break_end: slotConfigResult.value.break_end ?? null,
        });
      } else if (slotConfigResult.status === "fulfilled") {
        setSlotConfig(DEFAULT_SLOT_CONFIG);
      }
      if (sessionResult.status === "fulfilled") {
        setSessions(sessionResult.value);
        setScheduleError("");
      } else {
        setScheduleError(sessionResult.reason.message);
      }
    }
    loadData();
    const timer = window.setInterval(loadData, 30000);
    const refreshOnFocus = () => {
      if (document.visibilityState === "visible") loadData();
    };
    document.addEventListener("visibilitychange", refreshOnFocus);
    return () => {
      active = false;
      window.clearInterval(timer);
      document.removeEventListener("visibilitychange", refreshOnFocus);
    };
  }, [request]);

  useEffect(() => {
    let active = true;
    if (!calendarDegreeId || String(calendarDegreeStructureRef.current?.id) === calendarDegreeId) {
      setCalendarStructureError("");
      return () => { active = false; };
    }
    setCalendarStructureError("");

    async function loadDegreeStructure() {
      try {
        const structure = await request(`/degrees/${calendarDegreeId}`);
        if (!Array.isArray(structure?.years)
          || structure.years.some((year) => !year || !Array.isArray(year.semesters))) {
          throw new Error("The degree year and semester data is invalid.");
        }
        if (active) {
          calendarDegreeStructureRef.current = structure;
          setCalendarDegreeStructure(structure);
        }
      } catch (error) {
        if (active) {
          setCalendarStructureError(error.message);
        }
      }
    }

    loadDegreeStructure();
    return () => { active = false; };
  }, [calendarDegreeId, calendarDegreeStructureRef, request]);

    useEffect(() => {
    if (!selectedDegreeId) {
      setSemesters([]);
      setSelectedSemesterId("");
      return;
    }

    let active = true;

    async function loadSemesters() {
      try {
        const degree = await request(`/degrees/${selectedDegreeId}`);
        const availableSemesters = (degree.years || []).flatMap((year) =>
          (year.semesters || []).map((semester) => ({
            ...semester,
            year_number: year.number,
          }))
        );

        if (active) {
          setSemesters(availableSemesters);
          setSelectedSemesterId("");
        }
      } catch (error) {
        if (active) {
          setSemesters([]);
          setSelectedSemesterId("");
          setGenerationError(`Could not load semesters: ${error.message}`);
        }
      }
    }

    loadSemesters();

    return () => {
      active = false;
    };
  }, [selectedDegreeId, request]);

  useEffect(() => {
    if (!selectedDegreeId) return undefined;

    let active = true;
    let controller;

    async function loadPreflight() {
      controller?.abort();
      const requestController = new window.AbortController();
      controller = requestController;

      setPreflight((previous) => ({
        degreeId: selectedDegreeId,
        loading: true,
        warnings: previous?.degreeId === selectedDegreeId
          ? previous.warnings
          : [],
        error: "",
      }));

      try {
        const warnings = await fetchPreflightWarnings(
          selectedDegreeId,
          { signal: requestController.signal }
        );

        if (active && !requestController.signal.aborted) {
          setPreflight({
            degreeId: selectedDegreeId,
            loading: false,
            warnings,
            error: "",
          });
        }
      } catch (error) {
        if (active && !requestController.signal.aborted) {
          setPreflight({
            degreeId: selectedDegreeId,
            loading: false,
            warnings: [],
            error: error.message,
          });
        }
      }
    }

    loadPreflight();

    const timer = window.setInterval(loadPreflight, 30000);

    function refreshOnVisibility() {
      if (document.visibilityState === "visible") {
        loadPreflight();
      }
    }

    document.addEventListener(
      "visibilitychange",
      refreshOnVisibility
    );

    return () => {
      active = false;
      controller?.abort();
      window.clearInterval(timer);
      document.removeEventListener(
        "visibilitychange",
        refreshOnVisibility
      );
    };
  }, [selectedDegreeId, preflightRevision]);

  const currentPreflight = preflight?.degreeId === selectedDegreeId
    ? preflight
    : null;

  useEffect(() => {
    if (!generationConfirmationOpen || !selectedDegreeId) {
      return undefined;
    }

    let active = true;
    const controller = new window.AbortController();

    setGenerationPreflight({
      degreeId: selectedDegreeId,
      semesterId: selectedSemesterId,
      revision: preflightRevision,
      loading: true,
      warnings: [],
      error: "",
    });

    fetchPreflightWarnings(selectedDegreeId, {
      semesterId: selectedSemesterId,
      signal: controller.signal,
    }).then((warnings) => {
      if (!active || controller.signal.aborted) return;

      setGenerationPreflight({
        degreeId: selectedDegreeId,
        semesterId: selectedSemesterId,
        revision: preflightRevision,
        loading: false,
        warnings,
        error: "",
      });
    }).catch((error) => {
      if (!active || controller.signal.aborted) return;

      setGenerationPreflight({
        degreeId: selectedDegreeId,
        semesterId: selectedSemesterId,
        revision: preflightRevision,
        loading: false,
        warnings: [],
        error: error.message,
      });
    });

    return () => {
      active = false;
      controller.abort();
    };
  }, [
    generationConfirmationOpen,
    selectedDegreeId,
    selectedSemesterId,
    preflightRevision,
  ]);

  const currentGenerationPreflight =
    generationPreflight?.degreeId === selectedDegreeId
    && generationPreflight.semesterId === selectedSemesterId
    && generationPreflight.revision === preflightRevision
      ? generationPreflight
      : null;

  const preflightErrors = (currentGenerationPreflight?.warnings ?? []).filter(
    (warning) => warning.severity === "error"
  );

  const preflightWarningCount =
    (currentGenerationPreflight?.warnings.length ?? 0) - preflightErrors.length;

  const preflightErrorKey = JSON.stringify([
    selectedDegreeId,
    selectedSemesterId,
    preflightErrors,
  ]);

  const preflightReady = Boolean(
    currentGenerationPreflight
    && !currentGenerationPreflight.loading
    && !currentGenerationPreflight.error
  );

  const canConfirmGeneration = Boolean(
    selectedDegreeId
    && !generating
    && preflightReady
    && (
      preflightErrors.length === 0
      || acknowledgedPreflight === preflightErrorKey
    )
  );

  function requestGeneration(event) {
    event.preventDefault();
    setAcknowledgedPreflight(null);
    setPreflightRevision((value) => value + 1);
    setGenerationConfirmationOpen(true);
  }

  function closeGenerationConfirmation() {
    setAcknowledgedPreflight(null);
    setGenerationPreflight(null);
    setGenerationConfirmationOpen(false);
    generateButtonRef.current?.focus();
  }

  useEffect(() => {
    if (!generationConfirmationOpen && !generationResult && !selectedSession) return undefined;
    function handleKeyDown(event) {
      if (event.key === "Escape") {
        if (generationConfirmationOpen) closeGenerationConfirmation();
        else if (generationResult) setGenerationResult(null);
        else setSelectedSession(null);
      }
    }
    document.addEventListener("keydown", handleKeyDown);
    return () => document.removeEventListener("keydown", handleKeyDown);
  }, [generationConfirmationOpen, generationResult, selectedSession]);

  async function persistSessionChange(
    session,
    changes,
    revert = () => {}
  ) {
    if (
      !canEditSessions
      || generating
      || manualEditPendingRef.current
    ) {
      revert();
      return false;
    }

    manualEditPendingRef.current = true;
    setSavingSession(true);
    setManualEditError([]);

    try {
      const result = await saveSessionChange(
        request,
        session,
        changes,
        { revert }
      );

      if (!result.ok) {
        setManualEditError(result.conflicts);
        return false;
      }

      setSessions((previous) =>
        previous.map((item) =>
          item.id === result.session.id
            ? result.session
            : item
        )
      );

      setSelectedSession((previous) =>
        previous?.id === result.session.id
          ? result.session
          : previous
      );

      setPublicationRevision((value) => value + 1);
      setPreflightRevision((value) => value + 1);

      return true;
    } finally {
      manualEditPendingRef.current = false;
      setSavingSession(false);
    }
  }

  async function handleSessionTimeChange(info) {
    if (
      !canEditSessions
      || generating
      || manualEditPendingRef.current
    ) {
      info.revert();
      return;
    }

    const session = info.event.extendedProps.session;

    if (!session) {
      info.revert();
      return;
    }

    let changes;

    try {
      changes = calendarEventChanges(info.event);
    } catch (error) {
      info.revert();
      setManualEditError([error.message]);
      return;
    }

    await persistSessionChange(
      session,
      changes,
      info.revert
    );
  }

  async function handleRoomChange(event) {
    event.preventDefault();

    if (
      !canEditSessions
      || !selectedSession
      || generating
      || manualEditPendingRef.current
    ) {
      return;
    }

    const roomId = Number(selectedRoomId);

    if (
      !Number.isSafeInteger(roomId)
      || roomId <= 0
      || !rooms.some((room) => room.id === roomId)
    ) {
      setManualEditError(["Please select a valid room."]);
      return;
    }

    if (roomId === selectedSession.room_id) return;

    const originalRoomId = selectedSession.room_id;

    const saved = await persistSessionChange(
      selectedSession,
      { room_id: roomId }
    );

    if (!saved) {
      setSelectedRoomId(
        originalRoomId == null ? "" : String(originalRoomId)
      );
    }
  }

  function showSessionDetails(eventInfo) {
    if (manualEditPendingRef.current) return;

    const sessionId = String(eventInfo.event.id);
    if (!sessionEventElementsRef.current.has(sessionId)) {
      sessionEventElementsRef.current.set(sessionId, {
        element: eventInfo.el,
        defaultColor: DEFAULT_CALENDAR_EVENT_COLOR,
        defaultContrastColor: DEFAULT_CALENDAR_EVENT_CONTRAST,
      });
    }
    const session = eventInfo.event.extendedProps.session;

    setSelectedSession(session);
    setSelectedRoomId(
      session?.room_id == null ? "" : String(session.room_id)
    );
    setManualEditError([]);
  }

  function mountCalendarEvent(eventInfo) {
    const sessionId = String(eventInfo.event.id);
    eventInfo.el.title = eventInfo.event.title;
    const entry = {
      element: eventInfo.el,
      defaultColor: DEFAULT_CALENDAR_EVENT_COLOR,
      defaultContrastColor: DEFAULT_CALENDAR_EVENT_CONTRAST,
    };
    sessionEventElementsRef.current.set(sessionId, entry);
    const color = sessionColors[sessionId];
    if (color) {
      eventInfo.el.style.setProperty("--fc-event-color", color);
      eventInfo.el.style.setProperty("--fc-event-contrast-color", readableTextColor(color));
    }
  }

  function unmountCalendarEvent(eventInfo) {
    const sessionId = String(eventInfo.event.id);
    const entry = sessionEventElementsRef.current.get(sessionId);
    if (entry?.element === eventInfo.el) {
      sessionEventElementsRef.current.delete(sessionId);
    }
  }

  function saveSessionColors(colors) {
    try {
      window.localStorage.setItem(SESSION_COLORS_STORAGE_KEY, JSON.stringify(colors));
      setSessionColors(colors);
      setSessionColorError("");
    } catch {
      setSessionColorError("The class color could not be saved in this browser.");
    }
  }

  function changeSessionColor(sessionId, color) {
    saveSessionColors({ ...sessionColors, [sessionId]: color });
    const entry = sessionEventElementsRef.current.get(String(sessionId));
    if (entry) {
      entry.element.style.setProperty("--fc-event-color", color);
      entry.element.style.setProperty("--fc-event-contrast-color", readableTextColor(color));
    }
  }

  function resetSessionColor(sessionId) {
    const colors = { ...sessionColors };
    delete colors[sessionId];
    saveSessionColors(colors);
    const entry = sessionEventElementsRef.current.get(String(sessionId));
    if (entry) {
      entry.element.style.setProperty("--fc-event-color", entry.defaultColor);
      entry.element.style.setProperty("--fc-event-contrast-color", entry.defaultContrastColor);
    }
  }

  // KAN-81: the teacher list is only needed once someone opens the teacher view.
  useEffect(() => {
    if (viewMode !== "teacher" || teachers) return undefined;
    let active = true;
    request("/teachers")
      .then((list) => { if (active) { setTeachers(list); setTeachersError(""); } })
      .catch((error) => { if (active) setTeachersError(error.message); });
    return () => { active = false; };
  }, [viewMode, teachers]);

  // KAN-72: the selected teacher's workload limits, shown next to their load.
  useEffect(() => {
    if (viewMode !== "teacher" || !viewTeacherId) return undefined;
    let active = true;
    setTeacherLimits(null);
    request(`/teachers/${encodeURIComponent(viewTeacherId)}/preferences`)
      .then((limits) => { if (active) setTeacherLimits({ teacherId: viewTeacherId, limits, error: "" }); })
      .catch((error) => { if (active) setTeacherLimits({ teacherId: viewTeacherId, limits: null, error: error.message }); });
    return () => { active = false; };
  }, [viewMode, viewTeacherId]);

  // The calendar only shows the director's degrees (KAN-60); the limits apply to
  // the teacher's whole week, so the totals come from the full workload. It is
  // fetched again whenever the sessions on screen are refreshed.
  useEffect(() => {
    if (viewMode !== "teacher" || !viewTeacherId) return undefined;
    let active = true;
    request(`/teachers/${encodeURIComponent(viewTeacherId)}/workload`)
      .then((workload) => { if (active) setTeacherWorkload({ teacherId: viewTeacherId, workload, error: "" }); })
      .catch((error) => { if (active) setTeacherWorkload({ teacherId: viewTeacherId, workload: null, error: error.message }); });
    return () => { active = false; };
  }, [viewMode, viewTeacherId, sessions]);

  function changeViewMode(mode) {
    setViewMode(mode);
    setViewSearch("");
    setSelectedSession(null);
  }

  // KAN-63: download the degree (and semester) selected in the calendar filters.
  // KAN-81: in the room or teacher view, that room's or teacher's week.
  async function exportCsv() {
    setExporting(true);
    setExportError("");
    try {
      const search = calendarSearch;
      if (viewMode === "room") await downloadTimetableCsv(null, null, { roomId: viewRoomId, search });
      else if (viewMode === "teacher") await downloadTimetableCsv(null, null, { teacherId: viewTeacherId, search });
      else await downloadTimetableCsv(calendarDegreeId, calendarSemesterId, { yearId: calendarYearId, search });
    } catch (error) {
      setExportError(error.message);
    } finally {
      setExporting(false);
    }
  }

  async function generateTimetable(degreeId) {
    setGenerationError("");
    setGenerationResult(null);
    setGenerating(true);
    try {
      const result = await request("/timetable/generate", {
        method: "POST",
        body: JSON.stringify({
        degree_id: Number(degreeId),
        semester_id: selectedSemesterId ? Number(selectedSemesterId) : null,
        }),
      });
      if (!["ok", "partial", "infeasible"].includes(result?.status)
        || !Number.isInteger(result.sessions_created)
        || !Array.isArray(result.unscheduled)) {
        throw new Error("The server returned an invalid timetable generation result.");
      }
      const selectedDegreeName = degrees.find((item) => String(item.id) === String(degreeId))?.name
        || "the selected degree programme";
      const completedResult = {
        ...result,
        degree_id: Number(degreeId),
        degree_name: selectedDegreeName,
        // KAN-77: the backend counts the sessions of the generated scope only.
        total_required_sessions: Number.isInteger(result.total_sessions) ? result.total_sessions : 0,
        generated_at: new Date().toISOString(),
      };
     setGenerationResult(completedResult);
    setGenerationConfirmationOpen(false);
      setLastGenerationResult(completedResult);
      try {
        window.localStorage.setItem(
          GENERATION_RESULT_STORAGE_KEY,
          JSON.stringify(completedResult)
        );
      } catch {
        setGenerationError("Generation completed, but its summary could not be saved in this browser.");
      }
      setSessions(await fetchAllSessions(request));
      setPublicationRevision((value) => value + 1);
      setScheduleError("");
    } catch (error) {
      setGenerationResult(null);
      setLastGenerationResult(null);
      try {
  window.localStorage.removeItem(GENERATION_RESULT_STORAGE_KEY);
} catch {
  // Ignore local storage errors.
}
      setGenerationConfirmationOpen(true);
      setGenerationError(`Timetable generation failed: ${error.message}`);
    } finally {
      setGenerating(false);
    }
  }
  // KAN-66: a version restored into the draft replaces the sessions on screen.
  async function reloadAfterRestore() {
    setSessions(await fetchAllSessions(request));
    setPublicationRevision((value) => value + 1);
  }

    async function clearTimetable() {
    if (!selectedDegreeId) {
      setScheduleError("Please select a degree programme first.");
      return;
    }

    setScheduleError("");

    try {
      await request(
        `/timetable/sessions?degree_id=${encodeURIComponent(Number(selectedDegreeId))}`,
        { method: "DELETE" }
      );

      setSessions(await fetchAllSessions(request));
      setPublicationRevision((value) => value + 1);
      setGenerationResult(null);
      setLastGenerationResult(null);

      try {
        window.localStorage.removeItem(GENERATION_RESULT_STORAGE_KEY);
      } catch {
        // Ignore local storage errors.
      }
    } catch (error) {
      setScheduleError(`Could not clear the timetable: ${error.message}`);
    }
  }
  async function confirmGeneration() {
    if (!canConfirmGeneration) return;

    setAcknowledgedPreflight(null);
    await generateTimetable(selectedDegreeId);
    setPreflightRevision((value) => value + 1);
  }

  const degreeName = degrees.find((item) => String(item.id) === selectedDegreeId)?.name
    || "the selected degree programme";
  const selectedDegreeCourses = courses.filter(
    (course) => String(course.degree_id) === selectedDegreeId
  );
  const selectedDegreeCourseIds = new Set(selectedDegreeCourses.map((course) => course.id));
  const selectedDegreeSessionCount = sessions.filter(
    (item) => selectedDegreeCourseIds.has(item.course_id)
  ).length;
  const calendarDegreeCourses = courses.filter(
    (course) => !calendarDegreeId || String(course.degree_id) === calendarDegreeId
  );
  const selectedDegreeStructure = String(calendarDegreeStructure?.id) === calendarDegreeId
    ? calendarDegreeStructure
    : null;
  const calendarYears = (selectedDegreeStructure
    ? selectedDegreeStructure.years.map((year) => ({ id: year.id, number: year.number }))
    : [...new Map(
      calendarDegreeCourses
        .filter((course) => course.year_id != null && Number.isFinite(course.year))
        .map((course) => [course.year_id, { id: course.year_id, number: course.year }])
    ).values()]
  ).sort((first, second) => first.number - second.number);
  const calendarSemesterCourses = calendarDegreeCourses.filter(
    (course) => !calendarYearId || String(course.year_id) === calendarYearId
  );
  const calendarSemesters = (selectedDegreeStructure
    ? selectedDegreeStructure.years
      .filter((year) => !calendarYearId || String(year.id) === calendarYearId)
      .flatMap((year) => year.semesters.map((semester) => ({
        id: semester.id, number: semester.number, year: year.number, yearId: year.id,
      })))
    : [...new Map(
      calendarSemesterCourses
        .filter((course) => course.semester_id != null && Number.isFinite(course.semester)
          && Number.isFinite(course.year))
        .map((course) => [
          course.semester_id,
          { id: course.semester_id, number: course.semester, year: course.year, yearId: course.year_id },
        ])
    ).values()]
  ).sort((first, second) => first.year - second.year || first.number - second.number);
  const calendarCourseIds = new Set(
    calendarSemesterCourses
      .filter((course) => !calendarSemesterId || String(course.semester_id) === calendarSemesterId)
      .map((course) => course.id)
  );
  const hasCalendarFilter = Boolean(calendarDegreeId || calendarYearId || calendarSemesterId);
  const normalizedCalendarSearch = calendarSearch.trim().toLowerCase();
  const sessionConflicts = useMemo(
    () => detectSessionConflicts(sessions, courses),
    [sessions, courses]
  );

  const selectedSessionConflicts = selectedSession
    ? sessionConflicts.get(selectedSession.id) ?? []
    : [];

  const viewSelectionId = viewMode === "room" ? viewRoomId : viewTeacherId;
  const visibleSessions = sessions.filter((item) => {
    if (viewMode === "degree" && hasCalendarFilter && !calendarCourseIds.has(item.course_id)) return false;
    if (!sessionInView(item, viewMode, viewSelectionId)) return false;
    if (!normalizedCalendarSearch) return true;
    const course = courses.find((entry) => entry.id === item.course_id);
    const room = rooms.find((entry) => entry.id === item.room_id);
    const searchableValues = [
      item.course_name,
      course?.name,
      course?.code,
      item.room_code,
      room?.code,
      ...(Array.isArray(item.teacher_names) ? item.teacher_names : []),
    ];
    return searchableValues.some((value) => (
      typeof value === "string" && value.toLowerCase().includes(normalizedCalendarSearch)
    ));
  });
  // KAN-81: the room or teacher picked in the "View by" selector.
  const viewRoom = viewMode === "room" ? rooms.find((room) => String(room.id) === viewRoomId) : null;
  const viewTeacher = viewMode === "teacher"
    ? (teachers ?? []).find((teacher) => String(teacher.id) === viewTeacherId)
    : null;
  const viewSessions = sessions.filter((item) => sessionInView(item, viewMode, viewSelectionId));
  const viewOptions = viewMode === "room"
    ? matchingOptions(rooms, viewSearch, (room) => room.code)
    : matchingOptions(teachers ?? [], viewSearch, (teacher) => teacher.name);
  const viewLimits = teacherLimits?.teacherId === viewTeacherId ? teacherLimits : null;
  const viewWorkload = teacherWorkload?.teacherId === viewTeacherId ? teacherWorkload : null;
  const viewTarget = viewMode === "room"
    ? viewRoom && `room ${viewRoom.code}`
    : viewTeacher?.name;
  const canExport = viewMode === "degree" ? Boolean(calendarDegreeId) : Boolean(viewTarget);
  const selectedCalendarDegree = degrees.find((degree) => String(degree.id) === calendarDegreeId);
  const selectedCalendarYear = calendarYears.find((year) => String(year.id) === calendarYearId);
  const selectedCalendarSemester = calendarSemesters.find(
    (semester) => String(semester.id) === calendarSemesterId
  );
  const calendarScope = [
    selectedCalendarDegree?.name,
    selectedCalendarYear && `Year ${selectedCalendarYear.number}`,
    selectedCalendarSemester && `Semester ${selectedCalendarSemester.number}`,
  ].filter(Boolean).join(", ") || "the selected scope";
  const placedSessionCount = generationResult
    ? Math.min(generationResult.sessions_created, generationResult.total_required_sessions)
    : 0;
  const generationProgress = generationResult?.total_required_sessions > 0
    ? Math.round((placedSessionCount / generationResult.total_required_sessions) * 100)
    : 0;
  const { firstDay, hiddenDays } = getCalendarWeekSettings(slotConfig.working_days);
  const visibleRange = getCalendarVisibleRange(slotConfig);
  const events = visibleSessions.map((item) => {
    const course = courses.find((entry) => entry.id === item.course_id);
    const room = rooms.find((entry) => entry.id === item.room_id);
    const courseName = item.course_name || course?.name || "Course";
    const assignedRoomCode = item.room_code || room?.code;
    const roomCode = assignedRoomCode || "Room not assigned";
    const hasTeachers = Array.isArray(item.teacher_names) && item.teacher_names.length > 0;
    const teacherNames = hasTeachers
      ? item.teacher_names.join(", ")
      : "Teacher not assigned";
    const startTime = item.start_time.slice(0, 5);
    const endTime = item.end_time.slice(0, 5);
    const timeRange = `${startTime}–${endTime}`;
    // Each course has its own colour; a colour picked for one session wins.
    const [courseBackground, courseColor] = getCourseColors(item.course_id);
    const customColor = sessionColors[String(item.id)];
    return {
      id: String(item.id),
      title: `${courseName} Â· ${roomCode} Â· ${timeRange} Â· ${teacherNames}`,
      daysOfWeek: [(item.weekday + 1) % 7], startTime: item.start_time, endTime: item.end_time,
      extendedProps: {
        course_id: item.course_id,
        room_id: item.room_id,
        session: item,
        conflicts: sessionConflicts.get(item.id) ?? [],
        courseName,
        roomCode,
        hasRoom: Boolean(assignedRoomCode),
        hasTeachers,
        timeRange,
        teacherNames,
        background: customColor || courseBackground,
        color: customColor ? readableTextColor(customColor) : courseColor,
      },
    };
  });

  return <div className="campus-app calendar-page">
    <AppNav current="/calendar" />
    <main className="container timetable-main">
      {manualEditError.length > 0 && (
        <div
          className="toast-container position-fixed bottom-0 end-0 p-3"
          style={{
            zIndex: 2000,
            maxWidth: "100vw",
          }}
        >
          <div
            className="toast show border-danger shadow"
            data-testid="session-conflict-toast"
            style={{
              maxWidth: "100%",
              maxHeight: "70vh",
              overflowY: "auto",
            }}
          >
            <div className="toast-header">
              <strong className="me-auto text-danger">
                Session update rejected
              </strong>

              <button
                type="button"
                className="btn-close"
                aria-label="Dismiss scheduling conflict"
                onClick={() => setManualEditError([])}
              />
            </div>

            <div
              className="toast-body"
              role="alert"
              aria-atomic="true"
            >
              <ul className="mb-2 ps-3">
                {manualEditError.map((message, index) => (
                  <li key={index}>{message}</li>
                ))}
              </ul>

              <p className="small text-secondary mb-0">
                The proposed change could not be saved.
              </p>
            </div>
          </div>
        </div>
      )}
      {savingSession && (
        <p role="status" className="text-secondary small">
          Saving session changes...
        </p>
      )}
      {courseError && <div className="alert alert-warning timetable-alert" role="status">Could not load courses: {courseError}</div>}
      {exportError && <div className="alert alert-warning timetable-alert" role="status">Could not export the timetable: {exportError}</div>}
      {scheduleError && <div className="alert alert-warning timetable-alert" role="status">
        Could not load timetable data: {scheduleError}
      </div>}
      {degreeError && <div className="alert alert-warning timetable-alert" role="status">
        Could not load degree programmes: {degreeError}
      </div>}
      {calendarStructureError && <div className="alert alert-warning timetable-alert" role="status">
        Could not load years and semesters: {calendarStructureError}
      </div>}
      {sessionColorError && !selectedSession
        && <div className="alert alert-warning timetable-alert" role="status">{sessionColorError}</div>}
      {generationError && <div className="alert alert-danger" role="alert">{generationError}</div>}
      {/* KAN-73: collect every teacher's constraints before generating. */}
      <AvailabilityPanel degreeId={selectedDegreeId} degreeName={degreeName} />
      <form className="card campus-card timetable-generation mb-3" onSubmit={requestGeneration}>
        <div className="timetable-generation-intro">
          <span className="timetable-generation-mark" aria-hidden="true">
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8"
              strokeLinecap="round" strokeLinejoin="round">
              <rect x="3.5" y="5" width="17" height="16" rx="2.5" />
              <path d="M7.5 3v4M16.5 3v4M3.5 10h17M8 14h3m-3 3h7" />
            </svg>
          </span>
          <div>
            <h2>Create a timetable</h2>
            <p>Choose a degree programme and we'll find suitable times and rooms for its courses.</p>
          </div>
        </div>
        <div className="timetable-controls d-flex flex-row flex-wrap align-items-end gap-3">
          <div className="timetable-degree-field">
            <label className="form-label" htmlFor="generation-degree">Degree programme</label>
            <select id="generation-degree" className="form-select" value={selectedDegreeId}
              disabled={generating}
              onChange={(event) => {
                setSelectedDegreeId(event.target.value);
                setGenerationResult(null);
                setGenerationError("");
              }} required>
              <option key="select-degree" value="" disabled>Select a degree programme</option>
              {degrees.map((degree) => <option key={degree.id} value={degree.id}>{degree.name}</option>)}
            </select>
          </div>
          <div className="timetable-controls-footer w-auto flex-grow-1">
            {selectedDegreeId && (!currentPreflight || currentPreflight.loading) && (
              <small className="text-muted" role="status">
                Checking timetable data...
              </small>
            )}
            {currentPreflight?.error && (
              <div className="alert alert-warning" role="alert">
                Could not check timetable data: {currentPreflight.error}
                <button
                  type="button"
                  className="btn btn-sm btn-outline-secondary ms-2"
                  onClick={() => setPreflightRevision((value) => value + 1)}
                >
                  Retry
                </button>
              </div>
            )}
            {currentPreflight && !currentPreflight.loading
              && !currentPreflight.error
              && currentPreflight.warnings.length === 0 && (
                <small className="visually-hidden" role="status">
                  No pre-generation warnings.
                </small>
              )}
            <div className="timetable-actions d-flex flex-row flex-wrap align-items-center gap-2">
              <div className="btn-group" role="group" aria-label="Timetable generation">
                <button ref={generateButtonRef} type="submit" className="btn btn-campus"
                  disabled={generating}>
                  {generating ? "Generating..." : "Generate timetable"}
                </button>

                <PreflightPanel
                  key={selectedDegreeId}
                  warnings={!currentPreflight?.error
                    ? currentPreflight?.warnings ?? []
                    : []}
                />
              </div>
              <button
              type="button"
              className="btn btn-outline-danger"
              onClick={clearTimetable}
              disabled={!selectedDegreeId || generating}
            >
              Clear timetable
            </button>
              {lastGenerationResult && !generationResult && <button type="button"
                className="btn btn-outline-secondary" onClick={() => setGenerationResult(lastGenerationResult)}>
                View last result
              </button>}
              <PublicationPanel
                degreeId={selectedDegreeId}
                degreeName={degreeName}
                revision={publicationRevision}
                onRestored={reloadAfterRestore}
              />

            </div>
          </div>
        </div>
      </form>

      {!scheduleError && !sessions.length && <div className="empty-calendar mb-3">
        <span className="empty-calendar-icon" aria-hidden="true">▦</span>
        <span><strong>No timetable has been generated for {calendarScope}</strong>
          <small>There are no scheduled classes yet.</small></span>
      </div>}
      <section className="card campus-card timetable-card"
        aria-label={`${CALENDAR_VIEW_TITLES[calendarView] || "Timetable"} view`}>
        <div className="timetable-calendar-heading">
          <div>
            <h2>{CALENDAR_VIEW_TITLES[calendarView] || "Timetable"}</h2>
            <p>Select any class to see its room and teacher details.</p>
          </div>
          <div className="timetable-calendar-tools">
            <div className="schedule-count" aria-live="polite" aria-label={`${visibleSessions.length} scheduled classes`}>
              <strong>{visibleSessions.length}</strong>
              <span>{visibleSessions.length === 1 ? "scheduled class" : "scheduled classes"}</span>
            </div>
            <button type="button" className="btn btn-sm btn-outline-secondary"
              disabled={!canExport || exporting} onClick={exportCsv}
              title={canExport
                ? `Download the timetable of ${viewMode === "degree" ? "the selected degree" : viewTarget}`
                : `Select a ${viewMode} to export`}>
              {exporting ? "Exporting…" : "Export CSV"}
            </button>
            {calendarView !== "listWeek" && <div className="calendar-legend" aria-label="Calendar key">
              <span><i className="calendar-legend-swatch calendar-legend-empty" aria-hidden="true" />Empty slot</span>
              <span><i className="calendar-legend-swatch calendar-legend-occupied" aria-hidden="true" />Scheduled class</span>
              <span><i className="calendar-legend-swatch calendar-legend-conflict" aria-hidden="true" />Scheduling conflict</span>
            </div>}
          </div>
        </div>
        <div className="calendar-view-by" role="group" aria-label="View by">
          <span className="form-label mb-0">View by</span>
          <div className="btn-group btn-group-sm">
            {VIEW_MODES.map(([mode, label]) => <button key={mode} type="button"
              className={`btn ${viewMode === mode ? "btn-campus" : "btn-outline-secondary"}`}
              aria-pressed={viewMode === mode} onClick={() => changeViewMode(mode)}>{label}</button>)}
          </div>
        </div>
        <div className="timetable-filters">
          {viewMode !== "degree" && <>
            <div className="timetable-search-field">
              <label className="form-label" htmlFor="calendar-view-search">Find a {viewMode}</label>
              <input id="calendar-view-search" className="form-control" type="search" autoComplete="off"
                value={viewSearch} onChange={(event) => setViewSearch(event.target.value)}
                placeholder={viewMode === "room" ? "Room code" : "Teacher name"} />
            </div>
            <div>
              <label className="form-label" htmlFor="calendar-view-select">{viewMode === "room" ? "Room" : "Teacher"}</label>
              <select id="calendar-view-select" className="form-select" value={viewSelectionId}
                onChange={(event) => (viewMode === "room" ? setViewRoomId : setViewTeacherId)(event.target.value)}>
                <option value="">{viewMode === "teacher" && !teachers && !teachersError
                  ? "Loading teachers…" : `Select a ${viewMode}`}</option>
                {viewOptions.map((item) => <option key={item.id} value={item.id}>
                  {viewMode === "room" ? `${item.code} (${item.capacity} seats)` : item.name}
                </option>)}
              </select>
            </div>
          </>}
          {viewMode === "degree" && <>
          <div>
            <label className="form-label" htmlFor="calendar-degree-filter">Filter by degree</label>
            <select id="calendar-degree-filter" className="form-select" value={calendarDegreeId}
              onChange={(event) => {
                setCalendarDegreeId(event.target.value);
                setCalendarYearId("");
                setCalendarSemesterId("");
              }}>
              <option key="all-degrees" value="">All degree programmes</option>
              {degrees.map((degree) => <option key={degree.id} value={degree.id}>{degree.name}</option>)}
            </select>
          </div>
          <div>
            <label className="form-label" htmlFor="calendar-year-filter">Filter by year</label>
            <select id="calendar-year-filter" className="form-select" value={calendarYearId}
              disabled={!calendarDegreeId}
              onChange={(event) => {
                setCalendarYearId(event.target.value);
                setCalendarSemesterId("");
              }}>
              <option key="all-years" value="">All years</option>
              {calendarYears.map((year) => <option key={year.id} value={year.id}>Year {year.number}</option>)}
            </select>
          </div>
          <div>
            <label className="form-label" htmlFor="calendar-semester-filter">Filter by semester</label>
            <select id="calendar-semester-filter" className="form-select" value={calendarSemesterId}
              disabled={!calendarDegreeId}
              onChange={(event) => {
                const semesterId = event.target.value;
                setCalendarSemesterId(semesterId);
                const selectedSemester = calendarSemesters.find(
                  (semester) => String(semester.id) === semesterId
                );
                if (selectedSemester) setCalendarYearId(String(selectedSemester.yearId));
              }}>
              <option key="all-semesters" value="">All semesters</option>
              {calendarSemesters.map((semester) => (
                <option key={semester.id} value={semester.id}>
                  Year {semester.year}, Semester {semester.number}
                </option>
              ))}
            </select>
          </div>
          </>}
          <div className="timetable-search-field">
            <label className="form-label" htmlFor="calendar-search">Search classes</label>
            <input id="calendar-search" className="form-control" type="search"
              value={calendarSearch} onChange={(event) => setCalendarSearch(event.target.value)}
              placeholder="Course, teacher, or room" autoComplete="off" />
          </div>
        </div>
        {teachersError && viewMode === "teacher" && <div className="alert alert-warning timetable-alert" role="status">
          Could not load teachers: {teachersError}
        </div>}
        {viewRoom && <RoomSummary room={viewRoom} occupancy={roomOccupancy(viewSessions, slotConfig)} />}
        {viewTeacher && <TeacherSummary teacher={viewTeacher} load={teacherLoad(viewSessions)}
          workload={viewWorkload?.workload} workloadError={viewWorkload?.error}
          limits={viewLimits?.limits} limitsError={viewLimits?.error} />}
        {viewMode !== "degree" && !scheduleError && visibleSessions.length === 0 && <div className="empty-calendar mb-3">
          <span className="empty-calendar-icon" aria-hidden="true">▦</span>
          <span>{viewTarget
            ? <><strong>{normalizedCalendarSearch ? "No classes match your search" : `No classes for ${viewTarget}`}</strong>
              <small>{normalizedCalendarSearch ? "Try a different course, teacher, or room."
                : viewMode === "room" ? "This room is free all week." : "This teacher has no classes this week."}</small></>
            : <><strong>Choose a {viewMode}</strong>
              <small>Select a {viewMode} above to see its week.</small></>}</span>
        </div>}
        {viewMode === "degree" && !scheduleError && sessions.length > 0 && visibleSessions.length === 0 && <div className="empty-calendar mb-3">
          <span className="empty-calendar-icon" aria-hidden="true">▦</span>
          <span><strong>{normalizedCalendarSearch ? "No classes match your search" : "No timetable for this selection"}</strong>
            <small>{normalizedCalendarSearch
              ? "Try a different course, teacher, or room."
              : "There are no scheduled classes for the selected degree, year, or semester."}</small></span>
        </div>}
        <FullCalendar ref={calendarRef} plugins={[
            dayGridPlugin,
            timeGridPlugin,
            listPlugin,
            breezyThemePlugin,
            interactionPlugin,
          ]}
          firstDay={firstDay} initialView="timeGridWeek"
          hiddenDays={hiddenDays}
          headerToolbar={{ left: "prev,next today", center: "title", right: "dayGridMonth,timeGridWeek,timeGridDay,listWeek" }}
          events={events} allDaySlot={false} slotMinTime={visibleRange.min}
          slotMaxTime={visibleRange.max} slotDuration={{
            minutes: slotConfig.block_minutes,
          }} slotHeaderInterval="01:00:00"
          // About one pixel per minute, as on the student and teacher calendars.
          slotMinHeight={Math.max(30, slotConfig.block_minutes || 0)} slotEventOverlap={false}
          slotHeaderFormat={{ hour: "2-digit", minute: "2-digit", hour12: false }}
          eventClass="timetable-session-event" slotLaneClass="calendar-empty-slot"
          height="auto" nowIndicator
          eventContent={(info) => {
            const { courseName, roomCode, hasRoom, timeRange, teacherNames, hasTeachers, background, color } =
              info.event.extendedProps;
            const conflicts = info.event.extendedProps.conflicts ?? [];
            const hasConflicts = conflicts.length > 0;
            const conflictMessage = conflicts
              .map((conflict) => conflict.message)
              .join("\n");

            return <SessionCard
              className={hasConflicts ? "calendar-event-conflict" : ""}
              title={hasConflicts ? conflictMessage : undefined}
              courseName={courseName} timeRange={timeRange}
              roomCode={hasRoom ? roomCode : null} teacherNames={hasTeachers ? teacherNames : null}
              background={background} color={color}
              fullDetails={!["timeGridWeek", "timeGridDay"].includes(info.view?.type)}
              before={hasConflicts && (
                <span
                  className="calendar-conflict-warning calendar-event-title"
                  title={conflictMessage}
                  aria-label={conflictMessage}
                >
                  <span aria-hidden="true">!</span>
                  {" Scheduling conflict"}
                </span>
              )}
            />;
          }}
          editable={
            canEditSessions
            && !savingSession
            && !generating
            && ["timeGridWeek", "timeGridDay"].includes(calendarView)
          }
          eventStartEditable={
            canEditSessions
            && !savingSession
            && !generating
            && ["timeGridWeek", "timeGridDay"].includes(calendarView)
          }
          eventDurationEditable={
            canEditSessions
            && !savingSession
            && !generating
            && Number.isInteger(slotConfig.block_minutes)
            && slotConfig.block_minutes > 0
            && ["timeGridWeek", "timeGridDay"].includes(calendarView)
          }
          snapDuration={{
            minutes: slotConfig.block_minutes,
          }}
          eventDrop={handleSessionTimeChange}
          eventResize={handleSessionTimeChange}
          eventClick={showSessionDetails}
          eventDidMount={mountCalendarEvent}
          eventWillUnmount={unmountCalendarEvent}
          datesSet={(info) => setCalendarView(info.view.type)} />
      </section>
      {generationResult && ( <div className="generation-result-backdrop" role="presentation"
        onMouseDown={(event) => {
          if (event.target === event.currentTarget) setGenerationResult(null);
        }}>
        <section className="generation-result-dialog" role="dialog" aria-modal="true" aria-live="polite"
          aria-labelledby="generation-results-heading">
          <button type="button" className="session-details-close generation-result-close"
            aria-label="Close generation summary" onClick={() => setGenerationResult(null)}>×</button>
          <div className={`generation-results-summary generation-summary-${generationResult.status}`}>
            <span className="generation-summary-icon" aria-hidden="true">
              {generationResult.status === "ok" ? "✓" : generationResult.status === "partial" ? "!" : "×"}
            </span>
            <div className="generation-summary-copy">
              <h2 id="generation-results-heading">
                {generationResult.status === "ok" ? "Timetable generated"
                  : generationResult.status === "partial" ? "Timetable partially generated"
                    : "Timetable could not be generated"}
              </h2>
              <p>
                {generationResult.total_required_sessions > 0
                  ? `${generationResult.sessions_created} of ${generationResult.total_required_sessions} required sessions placed`
                  : `${generationResult.sessions_created} ${generationResult.sessions_created === 1 ? "session was" : "sessions were"} placed successfully.`}
              </p>
            </div>
            {generationResult.unscheduled.length > 0 && <span className="generation-unscheduled-count">
              {generationResult.unscheduled.length} {generationResult.unscheduled.length === 1 ? "course" : "courses"} need attention
            </span>}
          </div>
          {generationResult.total_required_sessions > 0 && <div className="generation-progress">
            <div className="generation-progress-label">
              <span>Generation progress</span>
              <strong>{generationProgress}%</strong>
            </div>
            <div className="generation-progress-track" role="progressbar"
              aria-label="Timetable generation progress"
              aria-valuemin="0" aria-valuemax={generationResult.total_required_sessions}
              aria-valuenow={placedSessionCount}
              aria-valuetext={`${generationResult.sessions_created} of ${generationResult.total_required_sessions} sessions placed`}>
              <span className={`generation-progress-fill generation-progress-${generationResult.status}`}
                style={{ width: `${generationProgress}%` }} />
            </div>
          </div>}
          {generationResult.optimisation && generationResult.status !== "infeasible" && (
            <section className="border rounded-3 p-3 my-3" aria-labelledby="generation-quality-heading">
              <h3 id="generation-quality-heading" className="h6 mb-1">Quality</h3>
              <p className="small text-muted mb-3">
                Optimisation metrics for the generated sessions.
              </p>
              <div className="small mb-3" role="status">
                {generationResult.optimisation.optimality === "optimal" ? (
                  <>
                    <strong className="text-success">
                      Proven optimal solution
                    </strong>
                    <div className="text-muted">
                      Clingo completed the optimisation search for this model.
                    </div>
                  </>
                ) : generationResult.optimisation.optimality === "best_found" ? (
                  <>
                    <strong className="text-warning-emphasis">
                      Best-found solution
                    </strong>
                    <div className="text-muted">
                      A feasible solution was found, but optimality was not proven.
                    </div>
                  </>
                ) : (
                  <span className="text-muted">
                    Optimality not recorded.
                  </span>
                )}
              </div>
              <dl className="row g-2 mb-3">
                {[
                  ["Student gap slots", generationResult.optimisation.gaps],
                  ["Edge slots", generationResult.optimisation.edge_slots],
                  ["Same-day sessions", generationResult.optimisation.same_day_sessions],
                  ["Extra rooms per course", generationResult.optimisation.room_changes],
                ].map(([label, value]) => (
                  <div key={label} className="col-6">
                    <div className="border rounded-3 p-2 h-100">
                      <dt className="small text-muted fw-normal">{label}</dt>
                      <dd className="fs-4 fw-semibold mb-0">{value}</dd>
                    </div>
                  </div>
                ))}
              </dl>
              <div className="small">
                <strong>Clingo optimisation score</strong>
                <div>
                  <code>{JSON.stringify(generationResult.optimisation.score)}</code>
                </div>
                <p className="text-muted mb-0">
                  Lower lexicographic cost is better for comparable models.
                </p>
              </div>
            </section>
          )}
          {generationResult.unscheduled.length > 0
            ? <div className="generation-unscheduled">
              <div className="generation-unscheduled-heading">
                <div>
                  <h3>Unscheduled courses</h3>
                  <p>These courses could not be placed in the timetable.</p>
                </div>
              </div>
              <ul className="generation-unscheduled-list">
                {generationResult.unscheduled.map((item, index) => {
                  const categoryEnd = item.reason.indexOf(": ");
                  const category = categoryEnd >= 0 ? item.reason.slice(0, categoryEnd) : "Reason";
                  const details = categoryEnd >= 0 ? item.reason.slice(categoryEnd + 2) : item.reason;
                  return <li className="generation-unscheduled-item" key={item.course_id}>
                    <span className="generation-course-index" aria-hidden="true">{String(index + 1).padStart(2, "0")}</span>
                    <div className="generation-course-details">
                      <h4>{item.name}</h4>
                      <p className="generation-course-reason"><span>{category}:</span> {details}</p>
                    </div>
                  </li>;
                })}
              </ul>
            </div>
            : <p className="generation-no-unscheduled mb-0">{generationResult.status === "ok"
              ? "All required courses were scheduled."
              : "No unscheduled course details were provided."}</p>}
          <div className="generation-result-actions">
            <button type="button" className="btn btn-campus"
              onClick={() => setGenerationResult(null)}>View timetable</button>
          </div>
        </section>
      </div>)}
      {selectedSession && (
        <SessionDetailsDialog
          session={selectedSession}
          courseSessions={sessions}
          onClose={() => setSelectedSession(null)}
        >
          {selectedSessionConflicts.length > 0 && (
            <section
              className="calendar-conflict-details generation-confirm-warning"
              aria-label="Scheduling conflicts"
            >
              <h3 className="small fw-semibold mb-2">
                <span aria-hidden="true">!</span>
                {" Scheduling conflicts "}
                ({selectedSessionConflicts.length})
              </h3>
              <ul className="small mb-0 ps-3">
                {selectedSessionConflicts.map((conflict) => (
                  <li
                    key={`${conflict.type}-${conflict.relatedSessionId}`}
                  >
                    {conflict.message}
                  </li>
                ))}
              </ul>
            </section>
          )}
          {canEditSessions && (
            <form
              className="session-color-setting"
              onSubmit={handleRoomChange}
              aria-label="Change session room"
            >
              <label
                htmlFor="session-room-selector"
                className="form-label"
              >
                Change assigned room
              </label>

              <select
                id="session-room-selector"
                className="form-select"
                value={selectedRoomId}
                onChange={(event) =>
                  setSelectedRoomId(event.target.value)
                }
                disabled={savingSession || generating}
                aria-describedby="session-room-help"
                required
              >
                <option value="" disabled>
                  Select a room
                </option>

                {rooms.map((room) => (
                  <option
                    key={room.id}
                    value={String(room.id)}
                  >
                    {room.code} - Capacity: {room.capacity}
                    {room.is_lab ? " - Laboratory" : ""}
                    {room.has_projector ? " - Projector" : ""}
                  </option>
                ))}
              </select>

              <p
                id="session-room-help"
                className="small text-secondary mt-2"
              >
                Room capacity, equipment and timetable conflicts
                are checked before saving.
              </p>

              <button
                type="submit"
                className="btn btn-campus btn-sm"
                disabled={
                  savingSession
                  || generating
                  || !selectedRoomId
                  || Number(selectedRoomId) === selectedSession.room_id
                }
              >
                {savingSession
                  ? "Saving room..."
                  : "Save room change"}
              </button>


            </form>
          )}

          <div className="session-color-setting">
            <label htmlFor="session-color">Color for this class</label>
            <div className="session-color-controls">
              <input id="session-color" type="color"
                aria-label={`Color for ${selectedSession.course_name}`}
                value={sessionColors[selectedSession.id] || DEFAULT_SESSION_COLOR}
                onChange={(event) => changeSessionColor(selectedSession.id, event.target.value)} />
              {sessionColors[selectedSession.id] && <button type="button" className="btn btn-sm btn-outline-secondary"
                onClick={() => resetSessionColor(selectedSession.id)}>Use default color</button>}
            </div>
            <p>Changes only this scheduled class and are saved in this browser.</p>
            {sessionColorError && <p className="session-color-error" role="alert">{sessionColorError}</p>}
          </div>
        </SessionDetailsDialog>
      )}
      {generationConfirmationOpen && <div className="generation-confirm-backdrop" role="presentation"
        onMouseDown={(event) => {
          if (event.target === event.currentTarget) closeGenerationConfirmation();
        }}>
        <section className="generation-confirm-dialog position-relative" role="dialog" aria-modal="true"
          aria-labelledby="generation-confirmation-title">
          <div className="generation-confirm-topline" />
          <button type="button"
            className="session-details-close position-absolute top-0 end-0 mt-3 me-3"
            aria-label="Close generation confirmation"
            onClick={closeGenerationConfirmation}>
            ×
          </button>
          <div className="generation-confirm-heading">
            <span className="generation-confirm-icon" aria-hidden="true">
              <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8"
                strokeLinecap="round" strokeLinejoin="round">
                <path d="M4 5.5A2.5 2.5 0 0 1 6.5 3h11A2.5 2.5 0 0 1 20 5.5v13a2.5 2.5 0 0 1-2.5 2.5h-11A2.5 2.5 0 0 1 4 18.5z" />
                <path d="M8 2v4m8-4v4M4 9h16M8 13h3m-3 4h6" />
              </svg>
            </span>
            <div className="generation-confirm-heading-copy">
              <p className="eyebrow mb-1">Final review</p>
              <h2 id="generation-confirmation-title" className="h5 mb-0">Generate a new timetable?</h2>
              <p className="generation-confirm-intro">Take a moment to review what will change.</p>
            </div>
          </div>
          <div className="row g-2 mb-3">
            <div className="col-12 col-sm-7">
              <label className="form-label" htmlFor="modal-degree">
    Degree programme *
  </label>
  <select
    id="modal-degree"
    className="form-select form-select-sm"
    value={selectedDegreeId}
    onChange={(event) => {
      setSelectedDegreeId(event.target.value);
      setSelectedSemesterId("");
      setAcknowledgedPreflight(null);
      setGenerationError("");
    }}
    required
  >
    <option value="">Select a degree programme</option>
    {degrees.map((degree) => (
      <option key={degree.id} value={degree.id}>
        {degree.name}
      </option>
    ))}
  </select>
            </div>
            <div className="col-12 col-sm-5">
              <label className="form-label" htmlFor="modal-semester">
    Semester (optional)
  </label>
  <select
    id="modal-semester"
    className="form-select form-select-sm"
    value={selectedSemesterId}
    onChange={(event) => {
      setSelectedSemesterId(event.target.value);
      setAcknowledgedPreflight(null);
    }}
    disabled={!semesters.length}
  >
    <option value="">All semesters</option>
    {semesters.map((semester) => (
      <option key={semester.id} value={semester.id}>
        Year {semester.year_number} – Semester {semester.number}
      </option>
    ))}
  </select>
            </div>
          </div>
          <div className="generation-confirm-summary">
            <div className="generation-confirm-degree">
              <span className="generation-confirm-summary-label">Selected programme</span>
              <strong>{degreeName}</strong>
            </div>
            <div className="generation-confirm-stats" aria-label="Schedule impact">
              <div>
                <strong>{selectedDegreeCourses.length}</strong>
                <span>{selectedDegreeCourses.length === 1 ? "course" : "courses"} included</span>
              </div>
              <div>
                <strong>{selectedDegreeSessionCount}</strong>
                <span>{selectedDegreeSessionCount === 1 ? "session" : "sessions"} to replace</span>
              </div>
            </div>
          </div>
          {generationResult && ["partial", "infeasible"].includes(generationResult.status) && (
  <div className="alert alert-warning" role="alert">
    <h3>
      {generationResult.status === "partial"
        ? "Timetable partially generated"
        : "Timetable could not be generated"}
    </h3>
    <p>Unscheduled courses:</p>
    {generationResult.unscheduled.length > 0 ? (
      <ul>
        {generationResult.unscheduled.map((course) => (
          <li key={course.course_id}>
            <strong>{course.name}</strong>: {course.reason}
          </li>
        ))}
      </ul>
    ) : (
      <p>No unscheduled course details were provided.</p>
    )}
  </div>
)}
          {selectedDegreeId && (!currentGenerationPreflight || currentGenerationPreflight.loading) && (
            <p className="small text-muted" role="status">
              Checking timetable data...
            </p>
          )}

          {currentGenerationPreflight?.error && (
            <div className="alert alert-warning" role="alert">
              <p className="mb-2">
                Could not check timetable data: {currentGenerationPreflight.error}
              </p>
              <button
                type="button"
                className="btn btn-sm btn-outline-secondary"
                onClick={() => setPreflightRevision((value) => value + 1)}
              >
                Retry preflight
              </button>
            </div>
          )}

          {preflightReady && preflightWarningCount > 0 && (
            <div className="alert alert-warning" role="note">
              <strong>
                {preflightWarningCount} pre-generation {preflightWarningCount === 1 ? "warning" : "warnings"}
              </strong>
              <p className="small mb-0">
                You can continue generation or review these issues first.
              </p>
            </div>
          )}

          {preflightReady && preflightErrors.length > 0 && (
            <div className="alert alert-danger">
              <strong>
                {preflightErrors.length} pre-generation {preflightErrors.length === 1 ? "error" : "errors"} detected
              </strong>

              <p className="small mt-2 mb-2">
                Some courses may remain unscheduled.
                {selectedSemesterId
                  ? "These checks cover the selected semester."
                  : "These checks cover the entire selected degree."}
              </p>

              <ul
                className="small mb-3"
                style={{ maxHeight: "140px", overflowY: "auto" }}
              >
                {preflightErrors.map((warning, index) => (
                  <li key={`${warning.type}-${index}`}>
                    {warning.message}
                  </li>
                ))}
              </ul>

              <label className="form-check">
                <input
                  className="form-check-input"
                  type="checkbox"
                  checked={acknowledgedPreflight === preflightErrorKey}
                  onChange={(event) => setAcknowledgedPreflight(
                    event.target.checked ? preflightErrorKey : null
                  )}
                />
                <span className="form-check-label small">
                  I understand that generation may produce an incomplete timetable.
                </span>
              </label>
            </div>
          )}

          <div className="generation-confirm-warning" role="note">
            <span className="generation-confirm-warning-icon" aria-hidden="true">!</span>
            <div>
              <strong>Your current schedule will be replaced</strong>
              <span>Existing sessions for this degree will be replaced with the newly generated schedule.</span>
            </div>
          </div>
          <p className="generation-confirm-assurance">
            The new timetable will be checked against room, teacher, and student-group constraints before it is saved.
          </p>
          <div className="generation-confirm-actions d-flex flex-row flex-wrap justify-content-end align-items-center gap-2">
            <button type="button" className="btn btn-light btn-sm w-auto" autoFocus
              onClick={closeGenerationConfirmation}>Keep current timetable</button>
            <button type="button" className="btn btn-campus btn-sm w-auto generation-confirm-submit"
              disabled={!canConfirmGeneration}
              onClick={confirmGeneration}>Generate timetable</button>
          </div>
        </section>
      </div>}
      {generating && <div className="generation-loading-backdrop" role="presentation">
        <section className="generation-loading-dialog" role="dialog" aria-modal="true"
          aria-labelledby="generation-loading-title" aria-describedby="generation-loading-description">
          <div className="generation-loading-animation" aria-hidden="true">
            <span className="generation-loading-orbit generation-loading-orbit-one" />
            <span className="generation-loading-orbit generation-loading-orbit-two" />
            <span className="generation-loading-orbit generation-loading-orbit-three" />
            <span className="generation-loading-core">T</span>
          </div>
          <p className="eyebrow mb-2">Timetable generation</p>
          <h2 id="generation-loading-title">Building your timetable</h2>
          <p id="generation-loading-description">
            Finding suitable times and rooms for <strong>{degreeName}</strong>.
          </p>
          <div className="generation-loading-progress" role="progressbar"
            aria-label="Timetable generation in progress" aria-valuetext="Generation in progress">
            <span />
          </div>
          <p className="generation-loading-note">Checking course, room, and teacher constraints…</p>
        </section>
      </div>}
    </main>
  </div>;
}
