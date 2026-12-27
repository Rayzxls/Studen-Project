import {
  fireEvent,
  render,
  screen,
  waitFor,
  cleanup,
} from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { CourseRewardTierForm } from "@/components/reward/course-milestone-actions";
const save = vi.hoisted(() => vi.fn());
vi.mock("@/app/teacher/courses/[id]/rewards/actions", () => ({
  createCourseRewardTierAction: save,
  updateCourseRewardTierAction: save,
}));
vi.mock("@/app/student/courses/[id]/rewards/actions", () => ({}));
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  save.mockReset();
});
const tier = {
  basis: "POINTS_V2",
  id: "abc",
  version: 4,
  title: "ดาว",
  description: null,
  requiredScore: 50,
  fulfillmentInstructions: null,
  imageId: "old",
  archivedAt: null,
};
it("falls back for a broken link; reset explicitly submits null with version", async () => {
  save.mockResolvedValue({ ok: true });
  const { container } = render(
    <CourseRewardTierForm courseId="course" tier={tier} />
  );
  const img = container.querySelector("img")!;
  expect(img).toHaveAttribute("src", "/api/storage/files/old");
  fireEvent.error(img);
  expect(container.querySelector("img")).toBeNull();
  fireEvent.click(screen.getByText("ใช้รูปเริ่มต้น"));
  fireEvent.submit(container.querySelector("form")!);
  await waitFor(() => expect(save).toHaveBeenCalledOnce());
  const data = save.mock.calls[0][1];
  expect(data.get("imageId")).toBe("");
  expect(data.get("version")).toBe("4");
});
it("uploads only on save, retains receipt for a retry and clears preview on success", async () => {
  const http = vi
    .fn()
    .mockResolvedValueOnce(
      Response.json({ uploadUrl: "/put", commitToken: "tok" })
    )
    .mockResolvedValueOnce(new Response())
    .mockResolvedValueOnce(Response.json({ fileId: "new" }));
  vi.stubGlobal("fetch", http);
  vi.stubGlobal(
    "URL",
    Object.assign(class extends URL {}, {
      createObjectURL: () => "blob:preview",
      revokeObjectURL: vi.fn(),
    })
  );
  save
    .mockResolvedValueOnce({ error: "ซ้ำ" })
    .mockResolvedValueOnce({ ok: true });
  const { container } = render(<CourseRewardTierForm courseId="course" />);
  const input = screen.getByLabelText("รูปรางวัล");
  fireEvent.change(input, {
    target: { files: [new File(["abc"], "a.gif", { type: "image/gif" })] },
  });
  expect(screen.getByRole("alert")).toBeTruthy();
  fireEvent.change(input, {
    target: { files: [new File(["abc"], "a.png", { type: "image/png" })] },
  });
  expect(container.querySelector("img")).toHaveAttribute("src", "blob:preview");
  expect(http).not.toHaveBeenCalled();
  const form = container.querySelector("form")!;
  fireEvent.submit(form);
  await screen.findByText("ซ้ำ");
  fireEvent.submit(form);
  await waitFor(() => expect(container.querySelector("img")).toBeNull());
  expect(http.mock.calls.map((c) => c[0])).toEqual([
    "/api/storage/presign",
    "/put",
    "/api/storage/commit",
  ]);
  const data = save.mock.calls[1][1];
  expect(data.get("draftId")).toMatch(/^course_d_[a-z0-9]{24}$/);
  expect(JSON.parse(http.mock.calls[0][1].body).ownerId).toBe(
    data.get("draftId")
  );
  expect(data.get("imageId")).toBe("new");
  // React runs the effect cleanup after removing the preview from the DOM.
  await waitFor(() =>
    expect(URL.revokeObjectURL).toHaveBeenCalledWith("blob:preview")
  );
});
