"use client";

import { useActionState, useId, useRef, useState } from "react";
import { Pencil } from "lucide-react";
import { updateScoreItemAction } from "@/app/teacher/courses/[id]/scores/actions";
import { NAME_MAX, REASON_MIN, REASON_MAX } from "@/lib/scoring/constants";

type Props = {
  courseId: string;
  scoreItemId: string;
  name: string;
  fullScore: number;
  remaining: number;
  published: boolean;
};

export function EditScoreItemDialog(props: Props) {
  const dialog = useRef<HTMLDialogElement>(null);
  const title = useId();
  const [open, setOpen] = useState(false);
  return (
    <>
      <button
        type="button"
        className="btn-ghost btn-sm"
        aria-label={`แก้ไขรายการคะแนน ${props.name}`}
        onClick={() => {
          setOpen(true);
          dialog.current?.showModal();
        }}
      >
        <Pencil className="h-3.5 w-3.5" aria-hidden="true" />
        แก้ไข
      </button>
      <dialog
        ref={dialog}
        aria-labelledby={title}
        onClose={() => setOpen(false)}
        className="fixed inset-0 m-auto h-fit max-h-[90svh] w-[calc(100%-2rem)] max-w-md overflow-auto rounded-2xl bg-surface p-6 shadow-lift backdrop:bg-black/40"
      >
        <h2 id={title} className="text-lg font-semibold text-ink">
          แก้ไขรายการคะแนน
        </h2>
        {open && <EditForm {...props} close={() => dialog.current?.close()} />}
      </dialog>
    </>
  );
}

function EditForm({
  courseId,
  scoreItemId,
  name,
  fullScore,
  remaining,
  published,
  close,
}: Props & { close: () => void }) {
  const [label, setLabel] = useState(name);
  const [points, setPoints] = useState(String(fullScore));
  const [reason, setReason] = useState("");
  const [state, action, pending] = useActionState(updateScoreItemAction, {});
  const changingTotal = Number(points) !== fullScore;
  return (
    <form action={action} className="mt-4 space-y-4">
      <input type="hidden" name="courseId" value={courseId} />
      <input type="hidden" name="scoreItemId" value={scoreItemId} />
      <input type="hidden" name="originalName" value={name} />
      <input type="hidden" name="originalFullScore" value={fullScore} />
      <label className="block text-sm">
        ชื่อรายการคะแนน
        <input
          className="input mt-1"
          name="name"
          value={label}
          onChange={(e) => setLabel(e.target.value)}
          required
          maxLength={NAME_MAX}
        />
      </label>
      <label className="block text-sm">
        คะแนนเต็ม (รายการนี้ได้สูงสุด {fullScore + remaining} คะแนน)
        <input
          className="input mt-1"
          name="fullScore"
          type="number"
          min={1}
          step={1}
          max={fullScore + remaining}
          value={points}
          onChange={(e) => setPoints(e.target.value)}
          required
        />
      </label>
      {changingTotal && (
        <p className="text-xs text-ink-soft">
          คะแนนที่กรอกไว้จะเท่าเดิม
          แต่สัดส่วนคะแนนรวมของรายวิชาจะเปลี่ยนตามคะแนนเต็มใหม่
        </p>
      )}
      {published && changingTotal && (
        <label className="block text-sm">
          เหตุผลที่เปลี่ยนคะแนนเต็มหลังเผยแพร่
          <textarea
            name="reason"
            rows={2}
            className="input mt-1"
            placeholder={`อย่างน้อย ${REASON_MIN} ตัวอักษร`}
            value={reason}
            onChange={(e) => setReason(e.target.value)}
            minLength={REASON_MIN}
            maxLength={REASON_MAX}
            required
          />
        </label>
      )}
      {(state.error || state.fieldErrors) && (
        <p role="alert" className="text-sm text-red-700">
          {state.error ?? Object.values(state.fieldErrors ?? {}).join(" ")}
        </p>
      )}
      <div className="flex justify-end gap-2">
        <button
          className="btn-ghost btn-sm"
          type="button"
          disabled={pending}
          onClick={close}
        >
          ยกเลิก
        </button>
        <button
          className="btn-primary btn-sm"
          disabled={
            pending ||
            (!changingTotal && label.trim() === name) ||
            !label.trim()
          }
          type="submit"
        >
          {pending ? "กำลังบันทึก…" : "บันทึกการแก้ไข"}
        </button>
      </div>
    </form>
  );
}
