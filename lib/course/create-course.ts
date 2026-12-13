import { Prisma } from "@prisma/client";
import { db } from "@/lib/db/client";
import { audit } from "@/lib/audit/log";
import { Conflict, NotFound } from "@/lib/errors";
import { generateUniqueClassCode } from "./class-code";
import {
  CreateCourseSchema,
  type CreateCourseInput,
} from "@/lib/validation/course";

type CourseWrite = CreateCourseInput & {
  teacherUserId: string;
  ipAddress?: string;
  userAgent?: string;
};

// Whitelist only teacher-editable metadata. Clearing a field removes its value.
function courseDetails(input: CreateCourseInput) {
  const data = CreateCourseSchema.parse(input);
  return {
    name: data.name,
    description: data.description || null,
    subjectCode: data.subjectCode || null,
    learnerGroupLabel: data.learnerGroupLabel || null,
    academicPeriodLabel: data.academicPeriodLabel || null,
    creditHours: data.creditHours ?? null,
  };
}

/**
 * Create a CourseOffering (workspace) owned by a teacher.
 * Auto-generates a class code.
 *
 * ADR-0012: no Subject FK — fields are owned by the CourseOffering.
 */
export async function createCourseOffering(
  params: CourseWrite
): Promise<{ id: string; classCode: string }> {
  const details = courseDetails(params);
  const teacher = await db.teacher.findUnique({
    where: { userId: params.teacherUserId },
    select: { userId: true },
  });
  if (!teacher) throw new NotFound("teacher_not_found");

  // Labels are display metadata only. Identical labels never merge courses,
  // memberships, or any legacy Class/Term identity.
  const codeHint = params.subjectCode
    ? params.subjectCode.split("-")[0]
    : params.name.replace(/[^A-Za-z0-9]/g, "").slice(0, 4);
  const hint = `${codeHint}${params.learnerGroupLabel?.replace(/[^0-9]/g, "") ?? ""}`;
  const classCode = await generateUniqueClassCode(hint);

  try {
    const created = await db.$transaction(async (tx) => {
      const course = await tx.courseOffering.create({
        data: {
          teacherId: params.teacherUserId,
          ...details,
          classCode,
          codeActive: true,
        },
        select: { id: true, classCode: true },
      });

      await audit(
        {
          actorId: params.teacherUserId,
          actorRole: "TEACHER",
          action: "COURSE_OFFERING_CREATED",
          targetType: "CourseOffering",
          targetId: course.id,
          ipAddress: params.ipAddress,
          userAgent: params.userAgent,
          after: { ...details, classCode },
        },
        tx
      );

      return course;
    });

    return created;
  } catch (err) {
    if (
      err instanceof Prisma.PrismaClientKnownRequestError &&
      err.code === "P2002"
    ) {
      throw new Conflict("course_offering_already_exists");
    }
    throw err;
  }
}

/** Replace the six fields in the course settings form, never its membership or join code. */
export async function updateCourseOffering(
  params: CourseWrite & { courseOfferingId: string }
) {
  if (!params.courseOfferingId || !params.teacherUserId) {
    throw new NotFound("course_not_found");
  }
  const details = courseDetails(params);
  const where = {
    id: params.courseOfferingId,
    teacherId: params.teacherUserId,
    archivedAt: null,
  };
  await db.$transaction(async (tx) => {
    const before = await tx.courseOffering.findFirst({
      where,
      select: {
        name: true,
        description: true,
        subjectCode: true,
        learnerGroupLabel: true,
        academicPeriodLabel: true,
        creditHours: true,
      },
    });
    if (!before) throw new NotFound("course_not_found");

    // Re-check ownership and archive state at write time, including concurrent changes.
    const result = await tx.courseOffering.updateMany({
      where: { ...where, ...before },
      data: details,
    });
    if (!result.count) throw new Conflict("course_changed");
    await audit(
      {
        actorId: params.teacherUserId,
        actorRole: "TEACHER",
        action: "COURSE_OFFERING_UPDATED",
        targetType: "CourseOffering",
        targetId: params.courseOfferingId,
        targetLabel: details.name,
        ipAddress: params.ipAddress,
        userAgent: params.userAgent,
        before,
        after: details,
      },
      tx
    );
  });
}
