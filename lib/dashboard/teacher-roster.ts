import "server-only";
import { requireRole } from "@/lib/auth/guards";
import { courseLearnerGroup } from "@/lib/course/display";
import { db } from "@/lib/db/client";

const thai = new Intl.Collator("th", { numeric: true });
type Named = { id: string; name: string };
const byName = (a: Named, b: Named) =>
  thai.compare(a.name, b.name) || a.id.localeCompare(b.id, "en");

/** One row per student. Scope both the roster and its nested courses to the
 * same active memberships counted in teacherOverview. */
export async function getTeacherRoster() {
  const { user } = await requireRole(["TEACHER"]);
  const active = {
    removedAt: null,
    course: { teacherId: user.id, archivedAt: null },
  };
  const students = await db.student.findMany({
    where: { enrollments: { some: active } },
    select: {
      userId: true,
      firstName: true,
      lastName: true,
      enrollments: {
        where: active,
        select: {
          course: { select: { id: true, name: true, learnerGroupLabel: true } },
        },
      },
    },
  });
  return students
    .map((student) => ({
      id: student.userId,
      name: [student.firstName, student.lastName].join(" ").trim(),
      courses: student.enrollments
        .map(({ course }) => ({
          id: course.id,
          name: course.name,
          group: courseLearnerGroup(course),
        }))
        .sort(byName),
    }))
    .sort(byName);
}
