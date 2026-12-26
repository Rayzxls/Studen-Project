import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import {
  ReviewNotice,
  ScoreOverview,
} from "@/components/scoring/score-overview";
vi.mock("@/components/scoring/create-score-item-form", () => ({
  CreateScoreItemForm: () => null,
}));
afterEach(cleanup);

it("keeps normal courses free of review controls but links to actionable issues", () => {
  const { rerender } = render(
    <ReviewNotice courseId="eng" needsPolicy={false} count={0} />
  );
  expect(screen.queryByRole("link")).toBeNull();
  for (const needsPolicy of [false, true]) {
    rerender(
      <ReviewNotice
        courseId="eng"
        needsPolicy={needsPolicy}
        count={needsPolicy ? 0 : 2}
      />
    );
    const link = screen.getByRole("link");
    expect(link.getAttribute("href")).toBe("/teacher/courses/eng/grade-review");
    expect(link.textContent).toContain(needsPolicy ? "ยืนยันเกณฑ์" : "2 คน");
  }
});

it("separates points published, reserved by drafts and unassigned", () => {
  render(
    <ScoreOverview
      courseId="eng"
      total={64}
      published={19}
      count={6}
      postedCount={2}
      remaining={36}
      students={1}
    />
  );
  for (const [label, value] of [
    ["ใช้ตัดเกรด", 19],
    ["ฉบับร่าง", 45],
    ["คงเหลือ", 36],
  ]) {
    expect(
      screen.getByText(label).closest("dt")?.nextElementSibling?.textContent
    ).toContain(value + " คะแนน");
  }
  expect(
    screen.getByRole("link", { name: "จัดการเกรด" }).getAttribute("href")
  ).toBe("/teacher/courses/eng/scores?view=grades");
});
