// @vitest-environment node
import { expect, it, vi } from "vitest";
import { getTeacherRoster } from "@/lib/dashboard/teacher-roster";
import { Forbidden } from "@/lib/errors";

const { guard, read } = vi.hoisted(() => ({ guard: vi.fn(), read: vi.fn() }));
vi.mock("@/lib/auth/guards", () => ({ requireRole: guard }));
vi.mock("@/lib/db/client", () => ({ db: { student: { findMany: read } } }));

it("rejects non-teachers before fetching any names", async () => {
  read.mockClear();
  guard.mockRejectedValueOnce(new Forbidden());
  await expect(getTeacherRoster()).rejects.toBeInstanceOf(Forbidden);
  expect(guard).toHaveBeenCalledWith(["TEACHER"]);
  expect(read).not.toHaveBeenCalled();
});

it("matches active memberships in the roster and nested courses and keeps a stable Thai name order", async () => {
  guard.mockResolvedValueOnce({ user: { id: "owner" } });
  const courseA = {
    course: { id: "a", name: "คณิตศาสตร์", learnerGroupLabel: " ม.1 " },
  };
  const courseB = {
    course: { id: "b", name: "ภาษาไทย", learnerGroupLabel: null },
  };
  read.mockResolvedValueOnce([
    {
      userId: "1",
      firstName: "วารี",
      lastName: "ใจดี",
      enrollments: [courseA],
    },
    {
      userId: "3",
      firstName: "กานต์",
      lastName: "แก้ว",
      enrollments: [courseB],
    },
    {
      userId: "2",
      firstName: "กานต์",
      lastName: "แก้ว",
      enrollments: [courseB, courseA],
    },
  ]);
  const roster = await getTeacherRoster();
  const active = {
    removedAt: null,
    course: { teacherId: "owner", archivedAt: null },
  };
  const { where, select } = read.mock.lastCall![0];
  expect(where).toEqual({ enrollments: { some: active } });
  expect(select.enrollments.where).toEqual(active);
  expect(select).not.toHaveProperty("user");
  expect(roster.map((r) => r.id)).toEqual(["2", "3", "1"]);
  expect(roster[0]).toEqual({
    id: "2",
    name: "กานต์ แก้ว",
    courses: [
      { id: "a", name: "คณิตศาสตร์", group: "ม.1" },
      { id: "b", name: "ภาษาไทย", group: null },
    ],
  });
});

it("does not reuse a roster when another teacher opens the panel", async () => {
  guard.mockResolvedValueOnce({ user: { id: "another" } });
  read.mockResolvedValueOnce([]);
  expect(await getTeacherRoster()).toEqual([]);
  expect(read.mock.lastCall![0].where.enrollments.some.course.teacherId).toBe(
    "another"
  );
});
