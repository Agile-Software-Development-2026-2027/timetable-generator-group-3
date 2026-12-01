"use client";

import { useAuth } from "../components/auth-provider.jsx";

// The signed-in teacher comes from GET /auth/me (KAN-69), never from the URL.
export function useLinkedTeacherId() {
  const auth = useAuth();
  const teacherId = auth.me?.teacher_id;
  const signedInTeacher = auth.status === "signed-in" && auth.role === "teacher";
  const linked = Number.isSafeInteger(teacherId) && teacherId > 0;
  return { signedInTeacher, teacherId: linked ? teacherId : null };
}

export function NotLinkedMessage() {
  return <p className="text-danger small" role="alert">
    Your account is not linked to a teacher record.
  </p>;
}
