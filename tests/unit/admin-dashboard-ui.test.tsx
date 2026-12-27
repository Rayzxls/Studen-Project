import { cleanup, render, screen, fireEvent } from "@testing-library/react";
import { afterEach, expect, it } from "vitest";
import { ReportFilters } from "@/components/admin/dashboard/report-filters";
import { CreationTrend } from "@/components/admin/dashboard/creation-trend";
import { readInsights } from "@/lib/dashboard/admin-insights";

afterEach(cleanup);

it("retains the current cohort, sort and search but not page on period change", () => {
  const q = readInsights({
    period: "7d",
    role: "STUDENT",
    search: "นที",
    scope: "created",
    page: "2",
    sort: "name",
    dir: "asc",
  })!;
  const { container } = render(<ReportFilters q={q} />);
  fireEvent.change(screen.getByLabelText("ช่วงวันที่"), {
    target: { value: "custom" },
  });
  const form = container.querySelector("form")!;
  fireEvent.change(screen.getByLabelText("ตั้งแต่วันที่"), {
    target: { value: "2026-12-31" },
  });
  fireEvent.change(screen.getByLabelText("ถึงวันที่"), {
    target: { value: "2027-01-01" },
  });
  const data = Object.fromEntries(new FormData(form));
  expect(data).toMatchObject({
    period: "custom",
    from: "2026-12-31",
    to: "2027-01-01",
    role: "STUDENT",
    scope: "created",
    sort: "name",
    dir: "asc",
    search: "นที",
  });
  expect(data).not.toHaveProperty("page");
  fireEvent.change(screen.getByLabelText("ช่วงวันที่"), {
    target: { value: "today" },
  });
  expect(new FormData(form).has("from")).toBe(false);
});

it("drills into a single plotted interval with both years and the active filters", () => {
  const q = readInsights({
    period: "all",
    role: "TEACHER",
    lifecycle: "archive",
    search: "old",
    page: "3",
  })!;
  const { container } = render(
    <CreationTrend
      q={q}
      bins={[{ from: "2026-12-30", to: "2027-01-02", accounts: 2, courses: 1 }]}
      dates="ทุกช่วงเวลา"
    />
  );
  const links = container.querySelectorAll("tbody a");
  expect(links).toHaveLength(2);
  links.forEach((link, index) => {
    const u = new URL(link.getAttribute("href")!, "http://localhost");
    expect(u.hash).toBe("#records");
    expect(Object.fromEntries(u.searchParams)).toMatchObject({
      period: "custom",
      from: "2026-12-30",
      to: "2027-01-02",
      scope: "created",
      view: index === 0 ? "users" : "courses",
      role: "TEACHER",
      lifecycle: "archive",
    });
    expect(u.searchParams.has("search")).toBe(false);
    expect(u.searchParams.has("page")).toBe(false);
    expect(link.getAttribute("aria-label")).toMatch(/2569.*2570/);
  });
});

it("distinguishes an empty period from a zero on an otherwise populated line", () => {
  const q = readInsights({})!;
  const { rerender } = render(<CreationTrend q={q} bins={[]} dates="30 วัน" />);
  expect(screen.getByText("ไม่มีรายการสร้างใหม่ในช่วงนี้")).toBeTruthy();
  expect(screen.queryByRole("slider")).toBeNull();
  rerender(
    <CreationTrend
      q={q}
      bins={[{ from: "2026-12-27", to: "2026-12-27", accounts: 1, courses: 0 }]}
      dates="วันนี้"
    />
  );
  expect(screen.getByRole("slider")).toBeTruthy();
  expect(screen.queryByText("ไม่มีรายการสร้างใหม่ในช่วงนี้")).toBeNull();
});
