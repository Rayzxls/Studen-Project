import { describe, expect, it } from "vitest";

import {
  parseTeacherInviteCsv,
  reviewTeacherInviteCsv,
  TeacherInviteCsvError,
} from "@/lib/identity/teacher-invite-csv";

describe("parseTeacherInviteCsv", () => {
  it("keeps invalid and duplicate rows visible for review", () => {
    expect(
      reviewTeacherInviteCsv(
        "\uFEFFemail\r\n A@EXAMPLE.COM \r\na@example.com\r\nwrong"
      )
    ).toEqual([
      { row: 2, email: "a@example.com", status: "ready" },
      { row: 3, email: "a@example.com", status: "duplicate" },
      { row: 4, email: "wrong", status: "invalid" },
    ]);
  });

  it("rejects oversized batches before preview", () => {
    expect(() =>
      reviewTeacherInviteCsv("email\n" + "a@example.com\n".repeat(501))
    ).toThrow(TeacherInviteCsvError);
    expect(() =>
      reviewTeacherInviteCsv("email\n" + "ก".repeat(340000))
    ).toThrow(TeacherInviteCsvError);
  });
  it("normalizes emails, ignores legacy name columns, and deduplicates", () => {
    expect(
      parseTeacherInviteCsv(
        [
          "email,firstName,lastName",
          " Teacher.One@Example.COM ,Teacher,One",
          "teacher.two@example.com,Teacher,Two",
          "teacher.one@example.com,Duplicate,Teacher",
        ].join("\n")
      )
    ).toEqual([
      { row: 2, email: "teacher.one@example.com" },
      { row: 3, email: "teacher.two@example.com" },
    ]);
  });

  it("requires the email header", () => {
    expect(() => parseTeacherInviteCsv("name\nTeacher One")).toThrowError(
      TeacherInviteCsvError
    );
  });

  it("reports invalid row numbers without issuing a partial batch", () => {
    expect(() =>
      parseTeacherInviteCsv(
        ["email", "valid@example.com", "not-an-email"].join("\n")
      )
    ).toThrowError(/อีเมลไม่ถูกต้อง/);

    try {
      parseTeacherInviteCsv(
        ["email", "valid@example.com", "not-an-email"].join("\n")
      );
    } catch (error) {
      expect(error).toMatchObject({ detail: "ตรวจสอบแถว 3" });
    }
  });
});
