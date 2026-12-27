import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import Terms from "@/app/student/terms/page";
import Report from "@/app/teacher/courses/[id]/scores/report/page";

const m = vi.hoisted(() => ({
  role: vi.fn(),
  rows: vi.fn(),
  report: vi.fn(),
  print: vi.fn(),
}));
vi.mock("@/lib/auth/guards", () => ({ requireRole: m.role }));
vi.mock("@/lib/scoring/grade-service", () => ({ gradesEnabled: () => true }));
vi.mock("@/lib/scoring/queries", () => ({
  listStudentLearningResults: m.rows,
  readTeacherReport: m.report,
}));
vi.mock("@/lib/db/client", () => ({
  db: {
    student: {
      findUnique: async () => ({ firstName: "ปอ", lastName: "ใจดี" }),
    },
  },
}));
vi.mock("@/lib/audit/log", () => ({ audit: vi.fn() }));
vi.mock("@/components/scoring/student-terms-shell", () => ({
  StudentTermsShell: ({ children }: { children: React.ReactNode }) => children,
}));
vi.mock("@/lib/report/grades", () => ({
  gradeReport: (board: object) => ({
    course: "Math",
    rows: [],
    distribution: [],
    ...board,
  }),
}));

beforeEach(() => {
  vi.stubGlobal("print", m.print);
  m.role.mockResolvedValue({ user: { id: "owner" } });
  m.rows.mockResolvedValue([]);
  m.report.mockResolvedValue({ revision: "1", issued: "10:00" });
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.resetAllMocks();
});

const student = () =>
  Terms({ searchParams: Promise.resolve({ view: "archive" }) });
const teacher = () => Report({ params: Promise.resolve({ id: "math" }) });
const click = () =>
  fireEvent.click(screen.getByRole("button", { name: "พิมพ์ PDF" }));

it("checks the student again and refuses a switched account before querying results", async () => {
  render(await student());
  m.role.mockResolvedValue({ user: { id: "another" } });
  click();
  await screen.findByRole("alert");
  expect(m.rows).toHaveBeenCalledTimes(1);
  expect(m.print).not.toHaveBeenCalled();
});

it("does not print stale personal results", async () => {
  render(await student());
  m.rows.mockResolvedValue([{ officialGrade: 0 }]);
  click();
  await screen.findByRole("alert");
  expect(m.print).not.toHaveBeenCalled();
});

it("requires current ownership even for a teacher who already has a report open", async () => {
  render(await teacher());
  m.report.mockRejectedValueOnce(Error("not_course_owner"));
  click();
  await screen.findByRole("alert");
  expect(m.report).toHaveBeenLastCalledWith("math", "owner");
  expect(m.print).not.toHaveBeenCalled();
});

it("ignores the new issue time, but blocks a changed grade revision", async () => {
  render(await teacher());
  m.report.mockResolvedValue({ revision: "1", issued: "10:03" });
  click();
  await waitFor(() => expect(m.print).toHaveBeenCalledOnce());
  m.report.mockResolvedValue({ revision: "2", issued: "10:04" });
  click();
  await screen.findByRole("alert");
  expect(m.print).toHaveBeenCalledOnce();
});
