/** Scope a dashboard query to the signed-in account's current enrollments. */
export function studentMembership(studentUserId: string) {
  return {
    studentId: studentUserId, // dependency-gate-allow(student-id-symbol-review): Enrollment FK references Student.userId, not a school-issued number
    removedAt: null,
  };
}
