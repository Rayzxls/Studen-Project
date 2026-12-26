import { fireEvent, render, screen } from "@testing-library/react";
import { expect, it, vi } from "vitest";
import { ScoreGrid } from "@/components/scoring/score-grid";

vi.mock("@/app/teacher/courses/[id]/scores/[scoreItemId]/actions", () => ({
  submitScoreGridAction: vi.fn(),
}));

it("sends only the edited cell and its original version, including a real zero", () => {
  const rows = ["a", "b"].map((id) => ({
    enrollmentId: id,
    studentName: id,
    initialValue: 9,
    initialNote: null,
    removed: false,
    editCount: 0,
    version: "original-" + id,
  }));
  const grid = () => (
    <ScoreGrid courseId="c" scoreItemId="i" fullScore={10} isPublished={false} rows={rows} />
  );
  const { container, rerender } = render(grid());
  const data = () => new FormData(container.querySelector("form")!);
  expect(data().has("value_a")).toBe(false);
  fireEvent.change(screen.getAllByRole("spinbutton")[0], { target: { value: "0" } });
  expect(data().get("value_a")).toBe("0");
  expect(data().get("version_a")).toBe("original-a");
  expect(data().has("value_b")).toBe(false);
  rows[0] = { ...rows[0], version: "updated", initialValue: 0 };
  rerender(grid());
  expect(data().has("value_a")).toBe(false);
  fireEvent.change(screen.getAllByRole("spinbutton")[0], { target: { value: "8" } });
  expect(data().get("version_a")).toBe("updated");
});
