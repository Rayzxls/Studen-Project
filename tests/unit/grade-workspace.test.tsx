import {
  cleanup,
  fireEvent,
  render,
  screen,
  within,
} from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { standardPolicy } from "@/lib/scoring/publication";
import { act } from "@testing-library/react";
import { GradeWorkspace } from "@/components/scoring/grade-workspace";
afterEach(cleanup);
const board = {
  items: [
    { id: "a", name: "สอบ", fullScore: 200, publishedAt: new Date() },
    { id: "b", name: "รายงาน", fullScore: 100, publishedAt: null },
  ],
  rows: [159, 160, null, 0].map((value, i) => ({
    name: ["มะลิ", "ดาว", "เมฆ", "ฝน"][i],
    enrollmentId: String(i),
    removedAt: null,
    entries:
      value === null
        ? []
        : [
            { scoreItemId: "a", value },
            { scoreItemId: "b", value: 100 },
          ],
  })),
};
const click = (name: string) =>
  fireEvent.click(screen.getByText(name, { exact: true }));
const change = (label: string | RegExp, value: string) =>
  fireEvent.change(screen.getByLabelText(label), { target: { value } });
it("requires confirmation and sends only policy plus the preview token", async () => {
  const save = vi.fn().mockResolvedValue("ข้อมูลเปลี่ยนแล้ว");
  const confirm = vi
    .spyOn(window, "confirm")
    .mockReturnValueOnce(false)
    .mockReturnValue(true);
  try {
    render(
      <GradeWorkspace
        board={board}
        live={{
          token: "snapshot",
          version: 0,
          history: [],
          policy: standardPolicy,
          published: null,
          save,
        }}
      />
    );
    click("ประกาศ");
    click("ประกาศเกรด");
    expect(save).not.toHaveBeenCalled();
    click("รับทราบว่าไม่รวมคะแนนฉบับร่าง");
    click("ประกาศเกรด");
    expect(save).not.toHaveBeenCalled();
    await act(async () => {
      click("ประกาศเกรด");
    });
    expect(save).toHaveBeenCalledOnce();
    expect(save.mock.calls[0][0]).toEqual({
      event: "PUBLISH",
      reason: "",
      requestId: expect.any(String),
      token: "snapshot",
      acknowledgedDrafts: true,
      restoredVersion: null,
      policy: standardPolicy,
    });
    expect(screen.getByRole("alert").textContent).toBe("ข้อมูลเปลี่ยนแล้ว");
  } finally {
    confirm.mockRestore();
  }
});
it("restores only policy and requires withdrawal reason", async () => {
  const save = vi.fn().mockResolvedValue(null);
  const confirm = vi.spyOn(window, "confirm").mockReturnValue(true);
  try {
    const policy = { ...standardPolicy, rounding: "HALF_UP" as const };
    render(
      <GradeWorkspace
        board={board}
        live={{
          token: "snapshot",
          version: 2,
          history: [
            {
              state: "PENDING",
              event: "CONFIGURE",
              version: 1,
              mode: "STANDARD",
              rounding: "HALF_UP",
              bounds: [...policy.bounds],
              createdAt: new Date(),
              reason: null,
              restoredVersion: null,
              publishedAt: null,
              policy,
            },
          ],
          policy: standardPolicy,
          published: new Map([["0", 3.5]]),
          save,
        }}
      />
    );
    click("ประวัติ");
    click("จำลองเกณฑ์รุ่นนี้กับคะแนนปัจจุบัน");
    click("ถอนประกาศ");
    expect(save).not.toHaveBeenCalled();
    change(/เหตุผลในการปรับ/, "คืนเกณฑ์เดิม");
    click("รับทราบว่าไม่รวมคะแนนฉบับร่าง");
    await act(async () => {
      click("ยืนยันคืนเกณฑ์และปรับผลประกาศ");
    });
    expect(save.mock.calls[0][0]).toMatchObject({
      event: "RESTORE",
      restoredVersion: 1,
      policy,
    });
    await act(async () => {
      click("ถอนประกาศ");
    });
    expect(save.mock.calls[1][0]).toMatchObject({
      event: "WITHDRAW",
      restoredVersion: null,
      policy: standardPolicy,
    });
  } finally {
    confirm.mockRestore();
  }
});
it("rounds 79.5 only for grading and filters changed students", () => {
  render(<GradeWorkspace board={board} />);
  expect(screen.getByText(/ไม่นำฉบับร่าง.*รายงาน/)).toBeTruthy();
  change("วิธีปัดเศษ", "HALF_UP");
  click("ดูผลรายคน");
  click("เฉพาะคนที่เกรดเปลี่ยน");
  expect(screen.queryByText("ดาว")).toBeNull();
  const row = within(screen.getAllByRole("row")[1]);
  for (const value of [
    "มะลิ",
    "159/200",
    "79.5%",
    "80%",
    "3.5",
    "4",
    "เพิ่มขึ้น",
  ])
    expect(row.getByText(value)).toBeTruthy();
  change("ค้นหานักเรียน", "เมฆ");
  expect(screen.getByText("ไม่พบนักเรียนตามเงื่อนไข")).toBeTruthy();
  click("เฉพาะคนที่เกรดเปลี่ยน");
  expect(screen.getByText(/ว่าง \(คิด 0\)/)).toBeTruthy();
  change("ค้นหานักเรียน", "ฝน");
  expect(screen.getByText("สอบ: 0/200")).toBeTruthy();
});
it("validates and resets custom rules across tabs", () => {
  render(<GradeWorkspace board={board} />);
  expect((screen.getByLabelText("เกรด 4") as HTMLInputElement).disabled).toBe(
    true
  );
  click("กำหนดเอง");
  for (const v of ["", "75", "80.1", "101", "-1", "abc"]) {
    change("เกรด 4", v);
    expect(screen.getByRole("alert")).toBeTruthy();
    expect(screen.queryByText("ดูผลรายคน")).toBeNull();
  }
  change("เกรด 4", "81");
  click("ผลการเรียน");
  expect(screen.getByRole("cell", { name: "ลดลง" })).toBeTruthy();
  click("ตั้งค่า");
  click("คืนค่ามาตรฐาน");
  click("ดูผลรายคน");
  expect(screen.getAllByRole("cell", { name: "เท่าเดิม" })).toHaveLength(4);
});
it("checks draft acknowledgement and reason without committing", () => {
  render(<GradeWorkspace board={board} />);
  click("กำหนดเอง");
  change("เกรด 4", "79");
  click("ประกาศ");
  expect(screen.getByText(/กรุณารับทราบ/)).toBeTruthy();
  click("รับทราบว่าไม่รวมคะแนนฉบับร่าง");
  change(/เหตุผลในการเปลี่ยน/, "    a");
  expect(screen.getByText(/กรุณาระบุเหตุผล/)).toBeTruthy();
  change(/เหตุผลในการเปลี่ยน/, "ทบทวนเกณฑ์");
  expect(screen.getByText(/ตรวจเงื่อนไขเบื้องต้นแล้ว/)).toBeTruthy();
  click("ประวัติ");
  expect(screen.getByText(/ไม่สร้างประวัติ/)).toBeTruthy();
});
it("handles drafts only, empty class and invalid marks", () => {
  const { rerender } = render(
    <GradeWorkspace board={{ ...board, items: board.items.slice(1) }} />
  );
  expect(screen.getByText(/ยังไม่มีคะแนน/)).toBeTruthy();
  rerender(<GradeWorkspace board={{ ...board, rows: [] }} />);
  expect(screen.getByText(/ยังไม่มีนักเรียน/)).toBeTruthy();
  rerender(
    <GradeWorkspace
      board={{ ...board, items: [{ ...board.items[0], fullScore: 10 }] }}
    />
  );
  expect(screen.getByRole("alert")).toBeTruthy();
});
