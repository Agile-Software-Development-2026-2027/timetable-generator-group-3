"use client";

import { useState } from "react";

import { AppNav } from "../components/app-shell.jsx";
import { useAuth } from "../components/auth-provider.jsx";
import WorkloadPreferencesForm from "../components/workload-preferences-form.jsx";
import AvailabilityGrid, { useLeaveWarning } from "./availability-grid.jsx";
import TeacherSchedule from "./teacher-schedule.jsx";

export default function MySchedulePage() {
  const auth = useAuth();
  const teacherId = auth.me?.teacher_id;
  const [availabilityDirty, setAvailabilityDirty] = useState(false);
  const [preferencesRevision, setPreferencesRevision] = useState(0);
  const linkedTeacher = Number.isSafeInteger(teacherId) && teacherId > 0;
  useLeaveWarning(availabilityDirty);

  return (
    <div className="campus-app calendar-page">
      <AppNav current="/my-schedule" />

      <main className="container degrees-main py-4">
        <header className="degrees-heading mb-3">
          <p className="eyebrow mb-2">
            UNIVERSITY OF CALABRIA / TIMETABLE
          </p>
          <h1 className="display-5 fw-semibold mb-1">
            My schedule
          </h1>
          <p className="text-secondary mb-0">
            Your weekly teaching schedule and workload preferences.
          </p>
        </header>

        {/* KAN-58: the published week, the availability grid, then the KAN-72 workload editor.
            The teacher comes from GET /auth/me (KAN-69), never from the URL. */}
        {auth.status === "signed-in" && auth.role === "teacher" && (
          linkedTeacher
            ? <>
                <TeacherSchedule teacherId={teacherId} preferencesRevision={preferencesRevision} />
                <AvailabilityGrid teacherId={teacherId} onDirtyChange={setAvailabilityDirty}
                  onSaved={() => setPreferencesRevision((revision) => revision + 1)} />
                <WorkloadPreferencesForm teacherId={teacherId} />
              </>
            : <p className="text-danger small" role="alert">
                Your account is not linked to a teacher record.
              </p>
        )}
      </main>
    </div>
  );
}
