import { it, expect, vi } from "vitest";
import Page from "@/app/student/courses/[id]/scores/page";
const auth = vi.hoisted(() => ({
  session: vi.fn(),
  member: vi.fn(),
  history: vi.fn(),
}));
vi.mock("@/lib/auth/guards", () => ({
  getValidSession: auth.session,
  assert: { isActiveCourseMember: auth.member },
}));
vi.mock("@/lib/db/client", () => ({
  db: { enrollment: { findFirst: auth.history } },
}));
vi.mock("next/navigation", () => ({
  redirect: (url: string) => {
    throw Error(url);
  },
}));
vi.mock("@/components/course/course-shell", () => ({}));
const open = () => Page({ params: Promise.resolve({ id: "closed" }) });
it("routes old score links only to the signed-in student's archive", async () => {
  vi.stubEnv("GRADE_PUBLICATION_ENABLED", "true");
  try {
    auth.member.mockRejectedValue(Error("forbidden"));
    auth.session.mockResolvedValue({ user: { role: "STUDENT", id: "self" } });
    auth.history.mockResolvedValueOnce({ id: "mine" });
    await expect(open()).rejects.toThrow("/student/terms?view=archive");
    expect(auth.history).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({
          studentId: "self", // dependency-gate-allow(student-id-symbol-review): Enrollment FK to internal User.id for grade access and delivery
          courseOfferingId: "closed",
        }),
      })
    );
    auth.history.mockResolvedValueOnce(null);
    await expect(open()).rejects.toThrow("/dashboard");
    auth.session.mockResolvedValue(null);
    await expect(open()).rejects.toThrow("/dashboard");
    expect(auth.history).toHaveBeenCalledTimes(2);
  } finally {
    vi.unstubAllEnvs();
  }
});
