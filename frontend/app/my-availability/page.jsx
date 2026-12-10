"use client";

import { useCallback, useState } from "react";

import { AppNav } from "../components/app-shell.jsx";
import WorkloadPreferencesForm from "../components/workload-preferences-form.jsx";
import AvailabilityGrid, { useLeaveWarning } from "../my-schedule/availability-grid.jsx";
import { NotLinkedMessage, useLinkedTeacherId } from "../my-schedule/linked-teacher.jsx";
import AvailabilityBanner from "../my-schedule/availability-banner.jsx";
import { isReadOnly } from "../my-schedule/availability-banner.mjs";

export default function MyAvailabilityPage() {
  const { signedInTeacher, teacherId } = useLinkedTeacherId();
  const [availabilityDirty, setAvailabilityDirty] = useState(false);
  const [readOnly, setReadOnly] = useState(false);
  useLeaveWarning(availabilityDirty);
  const onWindowChange = useCallback((view) => setReadOnly(isReadOnly(view)), []);

  return (
    <div className="campus-app calendar-page">
      <AppNav current="/my-availability" />

      <main className="container degrees-main py-4">
        <header className="degrees-heading mb-3">
          <h1 className="display-5 fw-medium mb-1">
            My availability
          </h1>
          <p className="text-secondary mb-0">
            When you can teach, and your workload preferences.
          </p>
        </header>

        {/* KAN-73 deadline banner, KAN-58 availability grid, then the KAN-72 workload editor.
            Both are read-only while the availability window is closed. */}
        {signedInTeacher && (teacherId
          ? <>
            <AvailabilityBanner teacherId={teacherId} dirty={availabilityDirty} onChange={onWindowChange} />
            <div className="availability-layout">
              <AvailabilityGrid teacherId={teacherId} onDirtyChange={setAvailabilityDirty} readOnly={readOnly} />
              <aside className="availability-aside" aria-label="Workload preferences">
                <fieldset className="availability-readonly-fieldset" disabled={readOnly}>
                  <WorkloadPreferencesForm teacherId={teacherId} />
                </fieldset>
              </aside>
            </div>
          </>
          : <NotLinkedMessage />)}
      </main>
    </div>
  );
}
