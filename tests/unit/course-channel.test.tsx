import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@/app/moderation/actions", () => ({
  reportContentAction: vi.fn(),
}));

import {
  CourseChannel,
  type CourseChannelMessage,
} from "@/components/chat/course-channel";

const TEACHER_MESSAGE: CourseChannelMessage = {
  id: "m1",
  author: {
    userId: "teacher-1",
    firstName: "ครูเรย์",
    lastName: null,
    profileImageId: null,
  },
  body: "อ่านบทที่ 3 ก่อนเข้าเรียน",
  createdAt: "2026-08-14T03:00:00.000Z",
  deleted: false,
};

beforeEach(() => {
  vi.stubGlobal("fetch", vi.fn());
  Object.defineProperty(document, "visibilityState", {
    configurable: true,
    value: "visible",
  });
  Object.defineProperty(document, "hasFocus", {
    configurable: true,
    value: () => true,
  });
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe("CourseChannel", () => {
  it("sends one trimmed message and prevents an empty submission", async () => {
    const fetchMock = vi.mocked(fetch);
    fetchMock.mockResolvedValue({
      ok: true,
      json: async () => ({
        ...TEACHER_MESSAGE,
        id: "m2",
        author: { ...TEACHER_MESSAGE.author, userId: "student-1" },
        body: "เข้าใจแล้วครับ",
      }),
    } as Response);

    render(
      <CourseChannel
        courseId="course-1"
        currentUserId="student-1"
        initialMessages={[]}
      />
    );

    expect(screen.getByRole("button", { name: "ส่งข้อความ" })).toBeDisabled();
    fireEvent.change(screen.getByLabelText("พิมพ์ข้อความ"), {
      target: { value: "  เข้าใจแล้วครับ  " },
    });
    fireEvent.click(screen.getByRole("button", { name: "ส่งข้อความ" }));

    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(1));
    expect(fetchMock).toHaveBeenCalledWith(
      "/api/chat/course/course-1/messages",
      expect.objectContaining({
        method: "POST",
        body: JSON.stringify({ body: "เข้าใจแล้วครับ" }),
      })
    );
    expect(await screen.findByText("เข้าใจแล้วครับ")).toBeVisible();
    expect(screen.getByLabelText("พิมพ์ข้อความ")).toHaveValue("");
  });

  it("polls only while the tab is visible and focused", async () => {
    vi.useFakeTimers();
    let focused = false;
    Object.defineProperty(document, "hasFocus", {
      configurable: true,
      value: () => focused,
    });
    const fetchMock = vi.mocked(fetch);
    fetchMock.mockResolvedValue({
      ok: true,
      json: async () => ({ conversationId: "chat-1", messages: [] }),
    } as Response);

    render(
      <CourseChannel
        courseId="course-1"
        currentUserId="student-1"
        initialMessages={[TEACHER_MESSAGE]}
      />
    );

    await vi.advanceTimersByTimeAsync(5_000);
    expect(fetchMock).not.toHaveBeenCalled();

    focused = true;
    await vi.advanceTimersByTimeAsync(5_000);
    expect(fetchMock).toHaveBeenCalledWith(
      "/api/chat/course/course-1/messages?after=m1",
      { cache: "no-store", headers: { "X-Chat-State": "m1" } }
    );

    Object.defineProperty(document, "visibilityState", {
      configurable: true,
      value: "hidden",
    });
    await vi.advanceTimersByTimeAsync(5_000);
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it.each([undefined, "/api/chat/conversations/direct-1/messages"])(
    "hides and restores an older message without losing a draft or duplicating its neighbor (%s)",
    async (endpoint) => {
      const neighbor = { ...TEACHER_MESSAGE, id: "m2", body: "ข้อความถัดไป" };
      const fetchMock = vi.mocked(fetch);
      const poll = (deleted: boolean) => {
        fetchMock.mockResolvedValueOnce({
          ok: true,
          json: async () => ({
            messages: [],
            changes: [
              {
                id: "m1",
                deleted,
                body: deleted ? null : TEACHER_MESSAGE.body,
              },
            ],
          }),
        } as Response);
        fireEvent.focus(window);
      };
      render(
        <CourseChannel
          courseId="course-1"
          endpoint={endpoint}
          currentUserId="student-1"
          initialMessages={[TEACHER_MESSAGE, neighbor]}
          reportingEnabled
        />
      );
      const input = screen.getByLabelText("พิมพ์ข้อความ");
      fireEvent.change(input, { target: { value: "กำลังพิมพ์" } });
      poll(true);
      expect(await screen.findByText("ข้อความนี้ถูกนำออกแล้ว")).toBeVisible();
      expect(screen.queryByText(TEACHER_MESSAGE.body!)).toBeNull();
      expect(screen.getAllByTitle("รายงานเนื้อหา")).toHaveLength(1);
      poll(false);
      expect(await screen.findByText(TEACHER_MESSAGE.body!)).toBeVisible();
      expect(screen.getAllByTitle("รายงานเนื้อหา")).toHaveLength(2);
      expect(fetchMock).toHaveBeenLastCalledWith(
        (endpoint ?? "/api/chat/course/course-1/messages") + "?after=m2",
        expect.objectContaining({ headers: { "X-Chat-State": "-m1,m2" } })
      );
      expect(screen.getAllByText(neighbor.body)).toHaveLength(1);
      expect(input).toHaveValue("กำลังพิมพ์");
    }
  );

  it("shows an archived channel as read-only", () => {
    render(
      <CourseChannel
        courseId="course-1"
        currentUserId="teacher-1"
        initialMessages={[TEACHER_MESSAGE]}
        readOnly
      />
    );

    expect(
      screen.getByText("อ่านประวัติได้แต่ส่งข้อความใหม่ไม่ได้", {
        exact: false,
      })
    ).toBeVisible();
    expect(screen.queryByLabelText("พิมพ์ข้อความ")).not.toBeInTheDocument();
  });
});
