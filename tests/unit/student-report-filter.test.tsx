import { cleanup, render, screen, within } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { StudentReports } from "@/components/dashboard/student-reports";
import { readStudentQuery } from "@/lib/dashboard/teacher-insights";

vi.mock("@/lib/dashboard/student-reports", () => ({
  readStudentReport: async () => ({
    course: { id: "abc", name: "วิทยาการคำนวณ" },
    submissions: {
      required: 4,
      submitted: 3,
      submitRate: 75,
      pendingReview: 2,
      byStatus: {
        SUBMITTED: 1,
        LATE_SUBMITTED: 1,
        RETURNED: 1,
        DRAFT: 1,
        NOT_SUBMITTED: 0,
        GRADED: 0,
      },
      rows: ["SUBMITTED", "LATE_SUBMITTED", "RETURNED", "DRAFT"].map(
        (status, i) => ({
          assignmentId: String(i),
          title: "งาน " + (i + 1),
          status,
          isOverdue: status === "DRAFT",
          dueAt: null,
          submittedAt: null,
        })
      ),
    },
  }),
}));

afterEach(cleanup);

it.each([
  ["pending", "รอตรวจ", ["งาน 1", "งาน 2"]],
  ["overdue", "เกินกำหนด", ["งาน 4"]],
] as const)(
  "filters the student's %s rows without changing the rate",
  async (status, label, titles) => {
    const q = readStudentQuery({ course: "abc", period: "all", status });
    render(await StudentReports({ q }));
    expect(
      screen.getByRole("option", { name: label, selected: true })
    ).toBeTruthy();
    expect(screen.getByText("75%")).toBeTruthy();
    expect(
      screen.getByText("พบ " + titles.length + " จาก 4 รายการ")
    ).toBeTruthy();
    const table = within(screen.getByRole("table"));
    const rows = table.getAllByRole("row").slice(1);
    expect(rows.map((r) => within(r).getByRole("link").textContent)).toEqual(
      titles
    );
  }
);
