"use client";

import { useState } from "react";

import { AppNav } from "../components/app-shell.jsx";
import WorkloadPreferencesForm from "../components/workload-preferences-form.jsx";
import AvailabilityGrid, { useLeaveWarning } from "../my-schedule/availability-grid.jsx";
import { NotLinkedMessage, useLinkedTeacherId } from "../my-schedule/linked-teacher.jsx";

export default function MyAvailabilityPage() {
  const { signedInTeacher, teacherId } = useLinkedTeacherId();
  const [availabilityDirty, setAvailabilityDirty] = useState(false);
  useLeaveWarning(availabilityDirty);

  return (
    <div className="campus-app calendar-page">
      <AppNav current="/my-availability" />

      <main className="container degrees-main py-4">
        <header className="degrees-heading mb-3">
          <p className="eyebrow mb-2">
            UNIVERSITY OF CALABRIA / TIMETABLE
          </p>
          <h1 className="display-5 fw-semibold mb-1">
            My availability
          </h1>
          <p className="text-secondary mb-0">
            When you can teach, and your workload preferences.
          </p>
        </header>

        {/* KAN-58 availability grid, then the KAN-72 workload editor. */}
        {signedInTeacher && (teacherId
          ? <div className="availability-layout">
              <AvailabilityGrid teacherId={teacherId} onDirtyChange={setAvailabilityDirty} />
              <aside className="availability-aside" aria-label="Workload preferences">
                <WorkloadPreferencesForm teacherId={teacherId} />
              </aside>
            </div>
          : <NotLinkedMessage />)}
      </main>
    </div>
  );
}
