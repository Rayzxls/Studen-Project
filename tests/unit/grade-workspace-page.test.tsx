import { beforeEach, expect, it, vi } from "vitest";
import { render, screen, fireEvent, cleanup } from "@testing-library/react";
import Page from "@/app/teacher/courses/[id]/scores/page";
const m = vi.hoisted(() => ({
  role: vi.fn(),
  course: vi.fn(),
  items: vi.fn(),
  students: vi.fn(),
}));
vi.mock("@/lib/auth/guards", () => ({ requireRole: m.role }));
vi.mock("@/lib/course/queries", () => ({
  getCourseOfferingForTeacher: m.course,
}));
vi.mock("@/lib/db/client", () => ({
  db: {
    scoreItem: { findMany: m.items },
    gradeRevision: { findMany: async () => [] },
    gradeLegacyImport: { findUnique: async () => null },
    enrollment: { findMany: m.students, count: async () => 1 },
  },
}));
vi.mock("next/navigation", () => ({
  redirect: () => {
    throw Error("redirect");
  },
  notFound: () => {
    throw Error("missing");
  },
}));
vi.mock("@/components/course/course-shell", () => ({
  CourseShell: ({ children }: { children: React.ReactNode }) => children,
}));
vi.mock("@/components/scoring/create-score-item-form", () => ({}));
vi.mock("@/components/scoring/edit-score-item-dialog", () => ({}));
vi.mock("@/components/scoring/publish-score-item-dialog", () => ({}));
vi.mock("@/components/scoring/delete-score-item-dialog", () => ({}));
const open = () =>
  Page({
    params: Promise.resolve({ id: "course" }),
    searchParams: Promise.resolve({ view: "grades" }),
  });
beforeEach(() => {
  vi.clearAllMocks();
  m.role.mockResolvedValue({ user: { id: "teacher" } });
  m.course.mockResolvedValue({ id: "course" });
});
it("rejects a non-teacher before reading the course", async () => {
  m.role.mockRejectedValueOnce(Error("denied"));
  await expect(open()).rejects.toThrow("redirect");
  expect(m.role).toHaveBeenCalledWith(["TEACHER"]);
  expect(m.course).not.toHaveBeenCalled();
  expect(m.items).not.toHaveBeenCalled();
});
it("requires the teacher's active course before reading marks", async () => {
  m.course.mockResolvedValueOnce(null);
  await expect(open()).rejects.toThrow("missing");
  expect(m.course).toHaveBeenCalledWith("course", "teacher");
  expect(m.students).not.toHaveBeenCalled();
  expect(m.items).not.toHaveBeenCalled();
});
it("renders the owner's preview without former students or excluded scores", async () => {
  m.items.mockResolvedValue([
    { id: "a", name: "สอบ", publishedAt: new Date(), fullScore: 100 },
  ]);
  m.students.mockResolvedValue(
    ["active", "former"].map((id, i) => ({
      id,
      removedAt: i ? new Date() : null,
      student: { firstName: id, lastName: "" },
      scoreEntries: [
        { scoreItemId: "a", value: 75 },
        { scoreItemId: "old", value: 50 },
      ],
    }))
  );
  render(await open());
  expect(m.items.mock.calls[0][0].where).toEqual({
    courseOfferingId: "course",
    OR: [
      { assignment: null },
      { assignment: { deletedAt: null, cancelledAt: null } },
    ],
  });
  fireEvent.click(screen.getByText("ดูผลรายคน"));
  expect(screen.queryByText("former")).toBeNull();
  expect(screen.getByText("active")).toBeTruthy();
  expect(screen.getByText("75/100")).toBeTruthy();
  cleanup();
});
