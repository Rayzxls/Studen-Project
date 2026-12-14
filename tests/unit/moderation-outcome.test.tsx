import { render, screen } from "@testing-library/react";
import { expect, it, vi } from "vitest";
import MyModerationPage from "@/app/moderation/page";

vi.mock("@/components/layout/top-nav", () => ({ TopNav: () => null }));
vi.mock("@/components/moderation/appeal-form", () => ({
  AppealForm: () => null,
}));
vi.mock("@/lib/auth/guards", () => ({
  requireAuth: async () => ({ user: { id: "owner" } }),
}));
vi.mock("@/lib/moderation/feature-flags", () => ({
  moderationCenterEnabled: () => true,
}));
vi.mock("@/lib/moderation/queries", () => ({
  getOwnedModerationCases: async () => [
    {
      id: "case-1",
      targetType: "CHAT_MESSAGE",
      targetLabel: "ข้อความตัวอย่าง",
      status: "RESOLVED",
      restrictionKind: "HIDDEN",
      updatedAt: new Date(),
      appealDeadline: null,
      userMessage: "กรุณางดโฆษณาในห้องเรียน",
    },
  ],
}));

it("shows the owner a closed, still-hidden chat decision in Thai", async () => {
  render(await MyModerationPage());
  expect(screen.getByText("ดำเนินการแล้ว")).toBeVisible();
  expect(screen.getByText("กรุณางดโฆษณาในห้องเรียน")).toBeVisible();
  expect(screen.queryByText(/ระหว่างการตรวจสอบ|CHAT_MESSAGE/)).toBeNull();
  expect(screen.getByText("ข้อความแชท")).toBeVisible();
  expect(screen.getByText("เนื้อหานี้ถูกซ่อนตามผลการพิจารณา")).toBeVisible();
});
