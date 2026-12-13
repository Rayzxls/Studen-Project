"use client";

import { useActionState, useState } from "react";
import {
  saveCourseAction,
  type CourseFormState,
} from "./course-details-actions";
import { COURSE_DESCRIPTION_MAX } from "@/lib/validation/course";
import type { CourseOffering } from "@prisma/client";

const initial: CourseFormState = {};

type Details = Pick<
  CourseOffering,
  | "id"
  | "name"
  | "subjectCode"
  | "description"
  | "learnerGroupLabel"
  | "academicPeriodLabel"
  | "creditHours"
>;

export function CourseDetailsForm({ course }: { course?: Details }) {
  const [state, action, pending] = useActionState(
    saveCourseAction.bind(null, course?.id ?? null),
    initial
  );
  const [dirty, setDirty] = useState(false);
  const values = state.values ?? course;

  return (
    <form
      action={action}
      onChange={() => setDirty(true)}
      onSubmit={() => setDirty(false)}
      className="space-y-5"
    >
      <fieldset disabled={pending} className="min-w-0 space-y-5">
        {/* Workspace name */}
        <div className="card p-5">
          <label htmlFor="name" className="mb-1.5 block text-sm font-medium">
            ชื่อวิชา (ตั้งเอง)
          </label>
          <input
            id="name"
            name="name"
            type="text"
            required
            maxLength={200}
            className="input"
            placeholder="เช่น คณิตศาสตร์ ม.4 ครูสมชาย"
            defaultValue={values?.name ?? ""}
          />
          <p className="mt-1.5 text-xs text-ink-soft">
            นักเรียนจะเห็นชื่อนี้ในรายการวิชา
          </p>
          {state.fieldErrors?.name && (
            <p className="mt-1 text-xs text-red-700">
              {state.fieldErrors.name}
            </p>
          )}
          <label
            htmlFor="description"
            className="mb-1.5 mt-4 block text-sm font-medium"
          >
            คำอธิบายรายวิชา (ไม่บังคับ)
          </label>
          <textarea
            id="description"
            name="description"
            rows={4}
            className="input min-h-28 resize-y"
            maxLength={COURSE_DESCRIPTION_MAX}
            placeholder="เช่น เนื้อหาที่เรียนและสิ่งที่นักเรียนจะได้ฝึก"
            defaultValue={values?.description ?? ""}
            aria-describedby="description-help"
          />
          <p id="description-help" className="mt-1.5 text-xs text-ink-soft">
            แสดงบนหน้าวิชาของครูและนักเรียน ไม่เกิน 2,000 ตัวอักษร
          </p>
          {state.fieldErrors?.description && (
            <p className="mt-1 text-xs text-red-700">
              {state.fieldErrors.description}
            </p>
          )}
        </div>

        {/* Teacher-owned display metadata */}
        <div className="grid gap-4 md:grid-cols-2">
          <div className="card p-5">
            <label
              htmlFor="learnerGroupLabel"
              className="mb-1.5 block text-sm font-medium"
            >
              ระดับชั้น / กลุ่มผู้เรียน (ไม่บังคับ)
            </label>
            <input
              id="learnerGroupLabel"
              name="learnerGroupLabel"
              defaultValue={values?.learnerGroupLabel ?? ""}
              type="text"
              maxLength={80}
              className="input"
              placeholder="เช่น ม.4/3 หรือ นักศึกษาปี 1"
            />
            {state.fieldErrors?.learnerGroupLabel && (
              <p className="mt-1 text-xs text-red-700">
                {state.fieldErrors.learnerGroupLabel}
              </p>
            )}
            <p className="mt-2 text-xs text-ink-soft">
              ใช้เพื่อแสดงผลเท่านั้น วิชาที่เขียนเหมือนกันจะไม่ถูกรวมเข้าด้วยกัน
            </p>
          </div>

          <div className="card p-5">
            <label
              htmlFor="academicPeriodLabel"
              className="mb-1.5 block text-sm font-medium"
            >
              ช่วงการศึกษา (ไม่บังคับ)
            </label>
            <input
              id="academicPeriodLabel"
              name="academicPeriodLabel"
              defaultValue={values?.academicPeriodLabel ?? ""}
              type="text"
              maxLength={80}
              className="input"
              placeholder="เช่น ภาคเรียน 1 ปี 2569"
            />
            {state.fieldErrors?.academicPeriodLabel && (
              <p className="mt-1 text-xs text-red-700">
                {state.fieldErrors.academicPeriodLabel}
              </p>
            )}
          </div>
        </div>

        {/* Credit */}
        <div className="card p-5">
          <label
            htmlFor="creditHours"
            className="mb-1.5 block text-sm font-medium"
          >
            หน่วยกิต
          </label>
          <input
            id="creditHours"
            name="creditHours"
            defaultValue={values?.creditHours ?? ""}
            type="number"
            step="0.5"
            min="0"
            max="10"
            className="input"
          />
          <p className="mt-1.5 text-xs text-ink-soft">
            ไม่บังคับ ใช้เป็นข้อมูลประกอบในหน้าวิชาและรายงาน
          </p>
          {state.fieldErrors?.creditHours && (
            <p className="mt-1 text-xs text-red-700">
              {state.fieldErrors.creditHours}
            </p>
          )}
        </div>

        <div className="card p-5">
          <label
            htmlFor="subjectCode"
            className="mb-1.5 block text-sm font-medium"
          >
            รหัสวิชา (ไม่บังคับ)
          </label>
          <input
            id="subjectCode"
            name="subjectCode"
            defaultValue={values?.subjectCode ?? ""}
            type="text"
            maxLength={20}
            className="input"
            placeholder="เช่น MATH-M4 หรือ ค31101"
          />
          <p className="mt-1.5 text-xs text-ink-soft">
            รหัสวิชาของโรงเรียน ไม่ใช่รหัสเข้าร่วมห้องเรียน
          </p>
          {state.fieldErrors?.subjectCode && (
            <p className="mt-1 text-xs text-red-700">
              {state.fieldErrors.subjectCode}
            </p>
          )}
        </div>
      </fieldset>
      {state.saved && !dirty && !pending && (
        <p role="status" className="text-sm font-medium text-ink">
          บันทึกข้อมูลรายวิชาแล้ว
        </p>
      )}

      {/* red-200 is not in the theme scale, so it stayed Tailwind's default
          pink in every mode — a bright edge around the dark error box. */}
      {state.error && (
        <div className="rounded-lg border border-red-500/30 bg-red-50 px-3 py-2 text-sm text-red-700">
          {state.error}
        </div>
      )}

      <div className="flex gap-3">
        <button
          type="submit"
          disabled={pending}
          className="btn-primary flex-1 justify-center"
        >
          {course
            ? pending
              ? "กำลังบันทึก..."
              : "บันทึกข้อมูลรายวิชา"
            : pending
              ? "กำลังสร้าง..."
              : "สร้างวิชา & รับรหัสห้อง"}
        </button>
      </div>
    </form>
  );
}
