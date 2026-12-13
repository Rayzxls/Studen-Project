"use server";

import { redirect } from "next/navigation";
import { revalidatePath } from "next/cache";
import { requireRole } from "@/lib/auth/guards";
import { CreateCourseSchema } from "@/lib/validation/course";
import {
  createCourseOffering,
  updateCourseOffering,
} from "@/lib/course/create-course";
import { getRequestMeta } from "@/lib/utils/request";
import { HttpError, ValidationError } from "@/lib/errors";

export type CourseFormState = {
  fieldErrors?: Record<string, string>;
  error?: string;
  saved?: boolean;
  values?: Record<string, string>;
};

export async function saveCourseAction(
  courseId: string | null,
  _prev: CourseFormState,
  formData: FormData
): Promise<CourseFormState> {
  const session = await requireRole(["TEACHER"]);

  const values = {
    name: String(formData.get("name") ?? ""),
    description: String(formData.get("description") ?? "").replace(
      /\r\n/g,
      "\n"
    ),
    subjectCode: String(formData.get("subjectCode") ?? ""),
    learnerGroupLabel: String(formData.get("learnerGroupLabel") ?? ""),
    academicPeriodLabel: String(formData.get("academicPeriodLabel") ?? ""),
    creditHours: String(formData.get("creditHours") ?? "").trim(),
  };

  const parsed = CreateCourseSchema.safeParse({
    ...values,
    creditHours:
      values.creditHours === "" ? undefined : Number(values.creditHours),
  });
  if (!parsed.success) {
    const fieldErrors: Record<string, string> = {};
    for (const issue of parsed.error.issues) {
      const field = issue.path.join(".");
      if (!fieldErrors[field]) fieldErrors[field] = issue.message;
    }
    return { fieldErrors, values };
  }

  const meta = await getRequestMeta();

  const input = {
    ...parsed.data,
    teacherUserId: session.user.id,
    ipAddress: meta.ipAddress ?? undefined,
    userAgent: meta.userAgent ?? undefined,
  };
  let createdId: string;
  try {
    if (courseId !== null) {
      await updateCourseOffering({ ...input, courseOfferingId: courseId });
      revalidatePath(`/teacher/courses/${courseId}`, "layout");
      revalidatePath(`/student/courses/${courseId}`, "layout");
      for (const path of [
        "/dashboard",
        "/teacher/courses",
        "/student/courses",
        "/teacher/timetable",
        "/student/timetable",
        "/admin/courses",
      ])
        revalidatePath(path);
      return { saved: true };
    }
    createdId = (await createCourseOffering(input)).id;
  } catch (err) {
    if (err instanceof ValidationError)
      return { fieldErrors: err.errors, values };
    if (err instanceof HttpError)
      return {
        values,
        error:
          courseId !== null
            ? "บันทึกไม่ได้ ข้อมูลวิชาอาจเปลี่ยนแปลงหรือวิชานี้สิ้นสุดแล้ว กรุณาโหลดหน้าใหม่"
            : "สร้างวิชาไม่ได้ กรุณาลองอีกครั้ง",
      };
    throw err;
  }

  redirect(`/teacher/courses/${createdId}`);
}
