"use client";

import MyCoursesPanel from "../my-timetable/my-courses-panel.jsx";
import { StudentPage } from "../my-timetable/student-timetable-content.jsx";
import {
  fetchStudentCourses,
  fetchAvailableCourses,
  fetchAvailableCourseSessions,
  fetchStudentSessions,
  addExtraCourse,
  removeExtraCourse,
} from "../../lib/student-api.js";

async function loadCourses() {
  // The schedules only add detail (when a course meets, which electives clash):
  // the page still works if they cannot be loaded.
  const optional = (load) => Promise.resolve().then(load).catch(() => []);
  const [courses, availableCourses, mySessions, publishedSessions] = await Promise.all([
    fetchStudentCourses(),
    fetchAvailableCourses(),
    optional(fetchStudentSessions),
    optional(fetchAvailableCourseSessions),
  ]);

  return { courses, availableCourses, mySessions, publishedSessions };
}

export default function MyCoursesPage() {
  return (
    <StudentPage
      current="/my-courses"
      title="My courses"
      description="Your courses this year and the electives you can add"
      view="courses"
      CoursesPanel={MyCoursesPanel}
      loadData={loadCourses}
      addCourse={addExtraCourse}
      removeCourse={removeExtraCourse}
    />
  );
}
