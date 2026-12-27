"use client";

import { useActionState, useState, useRef, type FormEvent } from "react";
import { RewardImagePicker } from "./reward-image";
import { validRewardImage } from "@/lib/reward/image-policy";
import { uploadRewardImage } from "@/lib/reward/upload-image";
import { useFormStatus } from "react-dom";
import { Archive, Check, Gift, Pencil, Plus, X } from "lucide-react";

import {
  archiveCourseRewardTierAction,
  createCourseRewardTierAction,
  resolveCourseRewardClaimAction,
  updateCourseRewardTierAction,
  type CourseRewardActionState,
} from "@/app/teacher/courses/[id]/rewards/actions";
import {
  changeCourseRewardAction,
  claimCourseRewardAction,
  type ClaimCourseRewardState,
} from "@/app/student/courses/[id]/rewards/actions";
import type {
  CourseRewardClaimView,
  CourseRewardTierView,
} from "@/lib/reward/course-milestones";

const INITIAL_STATE: CourseRewardActionState = {};
const INITIAL_CLAIM_STATE: ClaimCourseRewardState = {};

function fieldMessage(code: string | undefined) {
  const messages: Record<string, string> = {
    title_required: "กรุณาใส่ชื่อรางวัล",
    reward_image_invalid: "ไม่สามารถใช้รูปนี้ได้ กรุณาเลือกรูปใหม่",
    title_too_long: "ชื่อรางวัลยาวเกินไป",
    description_too_long: "รายละเอียดต้องไม่เกิน 1,000 ตัวอักษร",
    fulfillment_instructions_too_long:
      "วิธีรับรางวัลต้องไม่เกิน 1,000 ตัวอักษร",
    required_score_invalid: "เกณฑ์ต้องเป็นจำนวนเต็มตั้งแต่ 1–100",
  };
  return code ? (messages[code] ?? code) : undefined;
}

export function CourseRewardTierForm({
  courseId,
  tier,
  planned = 100,
  onSaved,
}: {
  planned?: number;
  onSaved?: () => void;
  courseId: string;
  tier?: CourseRewardTierView;
}) {
  const [state, setState] = useState<CourseRewardActionState>({});
  const [threshold, setThreshold] = useState(
    tier?.basis === "POINTS_V2" ? tier.requiredScore : 0
  );
  const [busy, setBusy] = useState(false);
  // undefined keeps the saved version; null explicitly restores the default.
  const [selection, setSelection] = useState<File | null>();
  const receipt = useRef<Awaited<ReturnType<typeof uploadRewardImage>> | null>(
    null
  );
  const invalid =
    selection && !validRewardImage(selection.type, selection.size);
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy || invalid) return;
    const target = event.currentTarget;
    const data = new FormData(target);
    if (tier) data.set("version", String(tier.version));
    setState({});
    setBusy(true);
    try {
      if (selection) {
        if (!receipt.current) {
          const owner =
            tier?.id ??
            courseId +
              "_d_" +
              crypto.randomUUID().replaceAll("-", "").slice(0, 24);
          receipt.current = await uploadRewardImage(selection, owner);
        }
        if (!tier) data.set("draftId", receipt.current.ownerId);
        data.set("imageId", receipt.current.fileId);
      } else if (selection === null) data.set("imageId", "");
      const save = tier
        ? updateCourseRewardTierAction
        : createCourseRewardTierAction;
      const result = await save({}, data);
      setState(result);
      if (result.ok) {
        if (!tier) {
          target.reset();
          setThreshold(0);
        }
        onSaved?.();
        setSelection(undefined);
        receipt.current = null;
      }
    } catch {
      setState({
        error:
          selection && !receipt.current
            ? "อัปโหลดรูปไม่สำเร็จ กรุณาตรวจสอบไฟล์แล้วลองอีกครั้ง"
            : "บันทึกรางวัลไม่สำเร็จ กรุณาลองอีกครั้ง",
      });
    } finally {
      setBusy(false);
    }
  }

  const form = (
    <form onSubmit={submit} aria-busy={busy}>
      <fieldset disabled={busy} className="min-w-0 space-y-4">
        <RewardImagePicker
          imageId={tier?.imageId}
          selection={selection}
          onChange={(file) => {
            receipt.current = null;
            setSelection(file);
            setState({});
          }}
        />
        {invalid && (
          <p role="alert" className="text-sm text-red-700">
            กรุณาเลือกไฟล์ JPG หรือ PNG ขนาดไม่เกิน 5 MB
          </p>
        )}
        <input type="hidden" name="courseId" value={courseId} />
        {tier && <input type="hidden" name="tierId" value={tier.id} />}
        <div className="grid gap-4 sm:grid-cols-[minmax(0,1fr)_8rem]">
          <label className="block">
            <span className="mb-1.5 block text-sm font-medium">ชื่อรางวัล</span>
            <input
              className="input"
              name="title"
              required
              maxLength={120}
              defaultValue={tier?.title}
              placeholder="เช่น ใบประกาศนักเรียนดาวเด่น"
            />
          </label>
          <label className="block">
            <span className="mb-1.5 block text-sm font-medium">
              เกณฑ์ (คะแนน)
            </span>
            <input
              className="input tabular-nums"
              name="requiredScore"
              onChange={(e) => setThreshold(e.currentTarget.valueAsNumber)}
              type="number"
              min={1}
              max={100}
              step={1}
              required
              defaultValue={
                tier?.basis === "PERCENT_V1" ? undefined : tier?.requiredScore
              }
              placeholder="80"
            />
          </label>
        </div>
        {threshold > planned && (
          <p role="status" className="rw-note rw-warm">
            เกณฑ์สูงกว่าคะแนนเต็มที่ตั้งไว้ {planned} คะแนน รวมฉบับร่าง
            บันทึกได้โดยไม่ลดเกณฑ์
          </p>
        )}
        {tier?.basis === "PERCENT_V1" && (
          <label className="flex items-start gap-2 text-sm">
            <input
              type="checkbox"
              required
              name="confirmPointConversion"
              value="yes"
            />
            ยืนยันเกณฑ์ใหม่เป็นคะแนนสะสมแทนเกณฑ์เดิม {tier.requiredScore}%
            โดยไม่เปลี่ยนคำขอเก่า
          </label>
        )}
        <label className="block">
          <span className="mb-1.5 block text-sm font-medium">รายละเอียด</span>
          <textarea
            className="input min-h-20 resize-y"
            name="description"
            maxLength={1000}
            defaultValue={tier?.description ?? ""}
            placeholder="นักเรียนจะได้รับอะไร และรางวัลนี้มีความหมายอย่างไร"
          />
        </label>
        <label className="block">
          <span className="mb-1.5 block text-sm font-medium">
            วิธีรับรางวัล
          </span>
          <textarea
            className="input min-h-20 resize-y"
            name="fulfillmentInstructions"
            maxLength={1000}
            defaultValue={tier?.fulfillmentInstructions ?? ""}
            placeholder="เช่น ติดต่อครูหลังคาบเรียน หรือแสดงสถานะคำขอนี้"
          />
        </label>
        <div aria-live="polite">
          {fieldMessage(state.fieldErrors?.reward) && (
            <p className="rounded-xl bg-red-50 px-3 py-2 text-xs text-red-700">
              {fieldMessage(state.fieldErrors?.reward)}
            </p>
          )}
          {state.error && (
            <p className="rounded-xl bg-red-50 px-3 py-2 text-xs text-red-700">
              {state.error}
            </p>
          )}
          {state.ok && (
            <p className="rounded-xl bg-green-50 px-3 py-2 text-xs text-green-700">
              {tier ? "บันทึกการแก้ไขแล้ว" : "เพิ่มรางวัลแล้ว"}
            </p>
          )}
        </div>
        <div className="flex justify-end">
          <SubmitButton
            busy={busy}
            disabled={!!invalid}
            icon={tier ? Pencil : Plus}
            label={tier ? "บันทึกการแก้ไข" : "เพิ่มรางวัล"}
            pendingLabel={
              selection ? "กำลังบันทึกรูปและรางวัล…" : "กำลังบันทึก…"
            }
          />
        </div>
      </fieldset>
    </form>
  );

  return form;
}

export function TierEditor(props: {
  courseId: string;
  tier?: CourseRewardTierView;
  planned: number;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [open, setOpen] = useState(false);
  const [saved, setSaved] = useState(false);
  const edit = !!props.tier;
  const title = edit ? "แก้ไขรางวัล" : "เพิ่มรางวัล";
  return (
    <>
      <button
        type="button"
        aria-haspopup="dialog"
        className={edit ? "btn-secondary" : "btn-primary"}
        onClick={() => {
          setSaved(false);
          setOpen(true);
          dialog.current?.showModal();
        }}
      >
        {edit ? (
          <Pencil size={16} aria-hidden />
        ) : (
          <Plus size={19} aria-hidden />
        )}
        {edit ? "แก้ไข" : title}
      </button>
      {saved && (
        <p role="status" className="rw-key">
          {edit ? "บันทึกการแก้ไขแล้ว" : "เพิ่มรางวัลแล้ว"}
        </p>
      )}
      <dialog
        ref={dialog}
        className="rw-dialog"
        aria-label={title}
        onClose={() => setOpen(false)}
      >
        <header className="rw-line">
          <h3 className="rw-grow">{title}</h3>
          <button
            type="button"
            className="btn-secondary"
            aria-label="ปิด"
            onClick={() => dialog.current?.close()}
          >
            <X size={20} aria-hidden />
          </button>
        </header>
        <p className="rw-muted">
          คะแนนสะสม 1–100 คะแนน ห้ามซ้ำระดับอื่น
          {edit ? " · คำขอเดิมจะใช้เงื่อนไขตอนยื่น" : ""}
        </p>
        {open && (
          <CourseRewardTierForm
            {...props}
            onSaved={() => {
              setSaved(true);
              dialog.current?.close();
            }}
          />
        )}
      </dialog>
    </>
  );
}

export function ArchiveCourseRewardTierButton({
  courseId,
  tier,
  affected,
}: {
  affected: number;
  courseId: string;
  tier: CourseRewardTierView;
}) {
  const dialogRef = useRef<HTMLDialogElement>(null);
  const [state, formAction] = useActionState(
    archiveCourseRewardTierAction,
    INITIAL_STATE
  );

  return (
    <>
      <button
        type="button"
        className="btn-ghost btn-sm text-red-700 hover:bg-red-50"
        onClick={() => dialogRef.current?.showModal()}
      >
        <Archive className="h-3.5 w-3.5" aria-hidden="true" />
        เก็บถาวร
      </button>
      <dialog
        ref={dialogRef}
        aria-label="เก็บรางวัลถาวร"
        className="rw-dialog rw-archive"
      >
        <form action={formAction} className="rw-confirm">
          <input type="hidden" name="version" value={tier.version} />
          <input type="hidden" name="affected" value={affected} />
          <input type="hidden" name="courseId" value={courseId} />
          <input type="hidden" name="tierId" value={tier.id} />
          <div className="flex items-start justify-between gap-4">
            <div>
              <h3 className="text-lg font-semibold text-black">
                เก็บรางวัลนี้ถาวร?
              </h3>
              <p className="mt-1 text-sm text-black/60">
                “{tier.title}” จะหยุดรับคำขอใหม่ ประวัติยังอยู่
                และครูยังจัดการคำขอเดิมตามเกณฑ์ตอนยื่นได้
              </p>
            </div>
            <button
              type="button"
              aria-label="ปิด"
              className="rounded-full p-1 text-black/40 hover:bg-black/[0.05] hover:text-black"
              onClick={() => dialogRef.current?.close()}
            >
              <X className="h-4 w-4" aria-hidden="true" />
            </button>
          </div>
          <p className="rw-note rw-warm">
            มีคำขอค้างของสมาชิกปัจจุบัน {affected} รายการ หากปฏิเสธหรือยกเลิก
            นักเรียนจะขอระดับนี้ใหม่ไม่ได้
          </p>
          {state.error && (
            <p
              role="alert"
              className="mt-4 rounded-xl bg-red-50 px-3 py-2 text-xs text-red-700"
            >
              {state.error}
            </p>
          )}
          <div className="mt-6 flex flex-wrap justify-end gap-2">
            <button
              type="button"
              className="btn-secondary btn-sm"
              onClick={() => dialogRef.current?.close()}
            >
              ยกเลิก
            </button>
            <SubmitButton
              icon={Archive}
              label="ยืนยันเก็บถาวร"
              pendingLabel="กำลังเก็บ…"
              danger
            />
          </div>
        </form>
      </dialog>
    </>
  );
}

export function ClaimCourseRewardButton({
  tierId,
  version,
  courseId,
  enrollmentId,
}: {
  tierId: string;
  version: number;
  courseId: string;
  enrollmentId: string;
}) {
  const [state, formAction] = useActionState(
    async (prev: ClaimCourseRewardState, data: FormData) => {
      data.set("commandId", crypto.randomUUID());
      return claimCourseRewardAction(prev, data);
    },
    INITIAL_CLAIM_STATE
  );
  return (
    <form action={formAction}>
      <input type="hidden" name="courseId" value={courseId} />
      <input type="hidden" name="enrollmentId" value={enrollmentId} />
      <input type="hidden" name="tierId" value={tierId} />
      <input type="hidden" name="version" value={version} />
      <SubmitButton
        icon={Gift}
        label="ส่งคำขอรับรางวัล"
        pendingLabel="กำลังส่งคำขอ…"
      />
      {state.error && (
        <p role="alert" className="mt-2 text-sm text-red-700">
          {state.error}
        </p>
      )}
    </form>
  );
}

const labels = {
  APPROVED: "อนุมัติ",
  REJECTED: "ปฏิเสธคำขอ",
  WITHDRAW: "ถอนอนุมัติ",
  FULFILLED: "ส่งมอบแล้ว",
  EXCEPTION: "ส่งมอบกรณีพิเศษ",
  CANCELLED: "ยกเลิกคำขอ",
  REPLACED: "เปลี่ยนคำขอ",
} as const;
type Choice = keyof typeof labels;
type ClaimOptions = {
  courseId: string;
  claim: Pick<
    CourseRewardClaimView,
    | "id"
    | "status"
    | "rowVersion"
    | "snapshotTierTitle"
    | "snapshotTierRequiredScore"
    | "basis"
  >;
  qualified: boolean;
  teacher?: boolean;
  alternative?: CourseRewardTierView;
};

export function ClaimDecisions(props: ClaimOptions) {
  const { claim, teacher, qualified, alternative } = props;
  const [choice, select] = useState<Choice | null>(null);
  const [state, submit, busy] = useActionState<
    ClaimCourseRewardState & { outcome?: FormDataEntryValue | null },
    FormData
  >(async (_, data) => {
    data.set("commandId", crypto.randomUUID());
    const action = teacher
      ? resolveCourseRewardClaimAction
      : changeCourseRewardAction;
    return { ...(await action({}, data)), outcome: data.get("outcome") };
  }, {});
  const choices: Choice[] = [];
  if (claim.status === "PENDING") {
    if (teacher) choices.push("APPROVED", "REJECTED");
    else {
      if (alternative) choices.push("REPLACED");
      choices.push("CANCELLED");
    }
  } else if (teacher && claim.status === "APPROVED")
    choices.push(qualified ? "FULFILLED" : "EXCEPTION", "WITHDRAW");
  if (!choices.length) return null;
  if (state.ok) return <p role="status">บันทึกคำขอแล้ว</p>;
  const delivery = choice === "FULFILLED" || choice === "EXCEPTION";
  const needsReason =
    choice === "REJECTED" || choice === "EXCEPTION" || choice === "WITHDRAW";
  const active =
    choice &&
    choices.includes(choice) &&
    !(choice === "APPROVED" && !qualified);
  return (
    <div className="rw-decisions space-y-3 text-sm">
      {active ? (
        <form
          key={choice}
          action={submit}
          className="rw-decision space-y-3 break-words p-4"
        >
          <input type="hidden" name="courseId" value={props.courseId} />
          <input type="hidden" name="claimId" value={claim.id} />
          <input type="hidden" name="rowVersion" value={claim.rowVersion} />
          <input type="hidden" name="confirm" value="yes" />
          <input type="hidden" name="outcome" value={choice} />
          <p className="font-semibold">
            {labels[choice]} · {claim.snapshotTierTitle} (
            {claim.snapshotTierRequiredScore}
            {claim.basis === "PERCENT_V1" ? "%" : " คะแนน"})
          </p>
          {choice === "REPLACED" && alternative && (
            <>
              <input type="hidden" name="tierId" value={alternative.id} />
              <input type="hidden" name="version" value={alternative.version} />
              <p>
                เปลี่ยนเป็น{" "}
                <strong>
                  {alternative.title} ({alternative.requiredScore} คะแนน)
                </strong>{" "}
                ระบบจะปิดใบเดิมและส่งใบใหม่ให้ครูตรวจ
              </p>
            </>
          )}
          {choice === "APPROVED" && (
            <p>นักเรียนจะเห็นว่าผ่านการอนุมัติ แต่ยังไม่ได้รับรางวัล</p>
          )}
          {choice === "WITHDRAW" && <p>คำขอจะกลับไปรอครูตรวจอีกครั้ง</p>}
          {choice === "CANCELLED" && (
            <p>ระบบจะเก็บประวัติไว้ คุณยื่นใหม่ได้ตามคะแนนปัจจุบัน</p>
          )}

          {choice === "EXCEPTION" && (
            <p className="font-medium text-orange-700">
              คะแนนปัจจุบันต่ำกว่าเกณฑ์ ยืนยันเพื่อมอบเป็นข้อยกเว้นเท่านั้น
            </p>
          )}
          {delivery && (
            <p>
              ยืนยันเมื่อส่งของจริงให้นักเรียนแล้วเท่านั้น
              เมื่อบันทึกแล้วจะย้อนกลับไม่ได้
            </p>
          )}
          {needsReason && (
            <label className="block">
              เหตุผลที่นักเรียนเห็น (5–500 ตัวอักษร)
              <textarea
                className="input min-h-20"
                name="reason"
                required
                minLength={5}
                maxLength={500}
              />
            </label>
          )}
          {teacher && (
            <label className="block">
              บันทึกส่วนตัวของครู (ไม่บังคับ)
              <textarea
                className="input min-h-16"
                name="internalNote"
                maxLength={500}
              />
            </label>
          )}
          <div className="flex flex-wrap gap-2">
            <button
              className="btn-secondary btn-sm"
              type="button"
              disabled={busy}
              onClick={() => select(null)}
            >
              กลับ
            </button>
            <SubmitButton
              icon={Check}
              label={
                delivery
                  ? choice === "EXCEPTION"
                    ? "ยืนยันมอบกรณีพิเศษ"
                    : "ยืนยันส่งมอบ"
                  : "ยืนยัน" + labels[choice]
              }
              danger={needsReason || choice === "CANCELLED"}
              pendingLabel="กำลังบันทึก…"
            />
          </div>
          {state.error && state.outcome === choice && (
            <div role="alert" className="text-red-700">
              {state.error}{" "}
              <button
                type="button"
                className="underline"
                onClick={() => window.location.reload()}
              >
                โหลดข้อมูลล่าสุด
              </button>
            </div>
          )}
        </form>
      ) : (
        <div className="flex flex-wrap gap-2">
          {choices.map((key, i) => (
            <button
              key={key}
              data-decision={key}
              type="button"
              className={
                (i === 0 && key !== "CANCELLED"
                  ? "btn-primary"
                  : "btn-secondary") + " btn-sm disabled:opacity-50"
              }
              disabled={key === "APPROVED" && !qualified}
              onClick={() => select(key)}
            >
              {labels[key]}
            </button>
          ))}
        </div>
      )}
    </div>
  );
}

function SubmitButton({
  busy,
  disabled,
  icon: Icon,
  label,
  pendingLabel,
  danger = false,
}: {
  icon: typeof Plus;
  busy?: boolean;
  disabled?: boolean;
  label: string;
  pendingLabel: string;
  danger?: boolean;
}) {
  const status = useFormStatus();
  const pending = busy ?? status.pending;
  return (
    <button
      type="submit"
      disabled={pending || disabled}
      className={`${danger ? "btn-danger" : "btn-primary"} btn-sm inline-flex cursor-pointer items-center gap-1.5 disabled:cursor-not-allowed disabled:opacity-50`}
    >
      <Icon className="h-3.5 w-3.5" aria-hidden="true" />
      {pending ? pendingLabel : label}
    </button>
  );
}
