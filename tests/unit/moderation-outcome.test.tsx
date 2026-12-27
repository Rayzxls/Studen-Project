import { render, screen } from "@testing-library/react";
import { expect, it, vi } from "vitest";
import MyModerationPage from "@/app/moderation/page";
import { getOwnedModerationCases } from "@/lib/moderation/queries";

const { session } = vi.hoisted(() => ({
  session: vi.fn<
    () => { user: { id: string; role: string; sessionVersion: number } } | null
  >(() => ({ user: { id: "owner", role: "STUDENT", sessionVersion: 1 } })),
}));
vi.mock("@/lib/auth", () => ({ auth: session }));
vi.mock("@/lib/db/client", () => ({
  db: {
    user: {
      findUnique: async () => ({
        sessionVersion: 1,
        role: "STUDENT",
        accountStatus: "ACTIVE",
        isActive: true,
        deletedAt: null,
        anonymizedAt: null,
      }),
    },
  },
}));
vi.mock("@/components/layout/top-nav", () => ({ TopNav: () => null }));
vi.mock("@/components/moderation/appeal-form", () => ({
  AppealForm: () => null,
}));
vi.mock("@/lib/moderation/feature-flags", () => ({
  moderationCenterEnabled: () => true,
}));
vi.mock("@/lib/moderation/queries", () => ({
  getOwnedModerationCases: vi.fn(async () => [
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
  ]),
}));

it.each([
  ["missing", null],
  ["revoked", { user: { id: "owner", role: "STUDENT", sessionVersion: 0 } }],
] as const)("redirects a %s session before reading cases", async (_, value) => {
  session.mockReturnValueOnce(value);
  vi.mocked(getOwnedModerationCases).mockClear();
  await expect(MyModerationPage()).rejects.toMatchObject({
    digest: "NEXT_REDIRECT;replace;/login;307;",
  });
  expect(getOwnedModerationCases).not.toHaveBeenCalled();
});

it("shows the owner a closed, still-hidden chat decision in Thai", async () => {
  render(await MyModerationPage());
  expect(getOwnedModerationCases).toHaveBeenCalledWith("owner");
  expect(screen.getByText("ดำเนินการแล้ว")).toBeVisible();
  expect(screen.getByText("กรุณางดโฆษณาในห้องเรียน")).toBeVisible();
  expect(screen.queryByText(/ระหว่างการตรวจสอบ|CHAT_MESSAGE/)).toBeNull();
  expect(screen.getByText("ข้อความแชท")).toBeVisible();
  expect(screen.getByText("เนื้อหานี้ถูกซ่อนตามผลการพิจารณา")).toBeVisible();
});
