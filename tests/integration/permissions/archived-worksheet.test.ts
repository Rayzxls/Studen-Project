// @vitest-environment node
import { expect, it, vi } from "vitest";
import { GET } from "@/app/api/storage/files/[fileId]/route";
import { db } from "@/lib/db/client";
import { createAssignment } from "@/lib/assignment/assignment";
import { archiveCourseOffering } from "@/lib/course/archive";
import { setupTestCourse, enrollStudent } from "./_fixtures";

const { auth } = vi.hoisted(() => ({ auth: vi.fn() }));
vi.mock("@/lib/auth", () => ({ auth }));
vi.mock("@/lib/storage/local-dev", () => ({
  isLocalStorageFallbackEnabled: () => true,
  readLocalObject: async () => Buffer.from("worksheet"),
}));

it("keeps a published worksheet readable for an enrolled student after archival", async () => {
  const ctx = await setupTestCourse();
  try {
    const courseOfferingId = ctx.courseOfferingId;
    const actorUserId = ctx.teacherUserId;
    await enrollStudent(courseOfferingId, ctx.studentUserId);
    const assignment = await createAssignment(
      {
        courseOfferingId,
        title: "Worksheet",
        description: "",
        allowText: true,
        allowFile: false,
        allowLink: false,
        isScored: false,
      },
      { actorUserId }
    );
    const file = await db.fileAttachment.create({
      data: {
        ownerType: "ASSIGNMENT",
        ownerId: assignment.id,
        uploadedById: actorUserId,
        originalFilename: "worksheet.pdf",
        mimeType: "application/pdf",
        sizeBytes: 9,
        r2Key: `permanent/ASSIGNMENT/${assignment.id}/worksheet.pdf`,
      },
    });
    await db.assignment.update({
      where: { id: assignment.id },
      data: { fileAttachmentIds: [file.id] },
    });
    auth.mockResolvedValue({
      user: { role: "STUDENT", id: ctx.studentUserId, sessionVersion: 0 },
    });
    const read = (query = "") =>
      GET(new Request(`http://localhost/api/storage/files/${file.id}${query}`), {
        params: Promise.resolve({ fileId: file.id }),
      });
    expect((await read()).status).toBe(200);
    await archiveCourseOffering({
      courseOfferingId,
      actorUserId,
      reason: "Term ended",
    });
    const preview = await read();
    expect(preview.status).toBe(200);
    expect(await preview.text()).toBe("worksheet");
    const download = await read("?download=1");
    expect(download.headers.get("content-disposition")).toMatch(/^attachment/);

    auth.mockResolvedValue({
      user: { role: "STUDENT", id: ctx.otherStudentUserId, sessionVersion: 0 },
    });
    expect((await read()).status).toBe(403);

    auth.mockResolvedValue({
      user: { role: "STUDENT", id: ctx.studentUserId, sessionVersion: 0 },
    });
    // Simulate a scheduled post whose publish time passed after archival.
    const { archivedAt } = await db.courseOffering.findUniqueOrThrow({
      where: { id: courseOfferingId },
    });
    await db.assignment.update({
      where: { id: assignment.id },
      data: { publishAt: new Date(archivedAt!.getTime() + 1) },
    });
    expect((await read()).status).toBe(404);
    await db.assignment.update({
      where: { id: assignment.id },
      data: { publishAt: null, fileAttachmentIds: [] },
    });
    expect((await read()).status).toBe(404);
  } finally {
    await ctx.cleanup();
  }
}, 90000);
