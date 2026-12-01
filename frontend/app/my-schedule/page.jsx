"use client";

import { AppNav } from "../components/app-shell.jsx";
import { NotLinkedMessage, useLinkedTeacherId } from "./linked-teacher.jsx";
import TeacherSchedule from "./teacher-schedule.jsx";

export default function MySchedulePage() {
  const { signedInTeacher, teacherId } = useLinkedTeacherId();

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
            Your weekly teaching schedule.
          </p>
        </header>

        {/* KAN-58: the published week. The teacher comes from GET /auth/me (KAN-69),
            never from the URL. */}
        {signedInTeacher && (teacherId
          ? <TeacherSchedule teacherId={teacherId} />
          : <NotLinkedMessage />)}
      </main>
    </div>
  );
}
