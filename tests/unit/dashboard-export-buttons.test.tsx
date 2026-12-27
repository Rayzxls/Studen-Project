import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { ExportButtons } from "@/components/dashboard/export-buttons";

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

it("allows the next teacher format without navigation but stops on a stale report", async () => {
  const version = "a".repeat(64);
  const request = vi
    .fn()
    .mockResolvedValueOnce(
      new Response("csv", {
        headers: { "Content-Disposition": 'attachment; filename="report.csv"' },
      })
    )
    .mockResolvedValueOnce(new Response(null, { status: 409 }));
  vi.stubGlobal("fetch", request);
  vi.stubGlobal("URL", {
    createObjectURL: () => "blob:report",
    revokeObjectURL: vi.fn(),
  });
  const save = vi
    .spyOn(HTMLAnchorElement.prototype, "click")
    .mockImplementation(() => {});
  render(
    <ExportButtons kind="teacher" query="report=scores" version={version} />
  );
  const csv = screen.getByRole("button", { name: /CSV/ });
  const pdf = screen.getByRole("button", { name: /PDF/ });
  fireEvent.click(csv);
  expect(pdf.hasAttribute("disabled")).toBe(true);
  await waitFor(() => expect(save).toHaveBeenCalledOnce());
  expect(pdf.hasAttribute("disabled")).toBe(false);
  fireEvent.click(pdf);
  await screen.findByRole("alert");
  expect(request).toHaveBeenLastCalledWith(
    "/api/dashboard/export?kind=teacher&format=pdf",
    expect.objectContaining({
      headers: { "X-Report-Version": version },
      body: "report=scores",
    })
  );
  expect(save).toHaveBeenCalledOnce();
  expect(csv.hasAttribute("disabled")).toBe(true);
  expect(pdf.hasAttribute("disabled")).toBe(true);
  expect(screen.getByRole("button", { name: "โหลดข้อมูลล่าสุด" })).toBeTruthy();
});

it.each(["school", "audit"] as const)(
  "prevents a second %s request until the new audit event is reflected",
  async (kind) => {
    const request = vi.fn().mockResolvedValue(
      new Response("csv", {
        headers: { "Content-Disposition": 'attachment; filename="report.csv"' },
      })
    );
    vi.stubGlobal("fetch", request);
    vi.stubGlobal("URL", {
      createObjectURL: () => "blob:report",
      revokeObjectURL: vi.fn(),
    });
    vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(() => {});
    render(
      <ExportButtons kind={kind} query="page=2" version={"a".repeat(64)} />
    );
    fireEvent.click(screen.getByRole("button", { name: /CSV/ }));
    await screen.findByRole("status");
    const pdf = screen.getByRole("button", { name: /PDF/ });
    expect(pdf.hasAttribute("disabled")).toBe(true);
    fireEvent.click(pdf);
    expect(request).toHaveBeenCalledOnce();
  }
);
