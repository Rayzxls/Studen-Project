"use client";
import { Gift, ImagePlus, RotateCcw } from "lucide-react";
import { useRef, useState, useEffect } from "react";
import { validRewardImage } from "@/lib/reward/image-policy";

export function RewardImage({
  imageId,
  title,
  preview,
  large = false,
}: {
  imageId?: string | null;
  title: string;
  preview?: string;
  large?: boolean;
}) {
  const [failed, setFailed] = useState<string>();
  const src =
    preview ||
    (imageId ? "/api/storage/files/" + encodeURIComponent(imageId) : undefined);
  return (
    <span className={large ? "rw-thumb rw-large" : "rw-thumb"}>
      {src && src !== failed ? (
        // Private file route requires the browser's session cookie, not an optimizer request.
        // eslint-disable-next-line @next/next/no-img-element
        <img
          src={src}
          alt={title}
          className="h-full w-full object-contain"
          loading="lazy"
          onError={() => setFailed(src)}
        />
      ) : (
        <Gift
          className={large ? "h-8 w-8" : "h-6 w-6"}
          aria-label="รูปเริ่มต้น"
        />
      )}
    </span>
  );
}

export function RewardImagePicker({
  imageId,
  selection,
  onChange,
}: {
  imageId?: string | null;
  selection: File | null | undefined;
  onChange: (file: File | null) => void;
}) {
  const input = useRef<HTMLInputElement>(null);
  const [url, setUrl] = useState<string>();
  const preview = selection ? url : undefined;
  useEffect(() => {
    if (preview) return () => URL.revokeObjectURL(preview);
  }, [preview]);
  const custom = selection === undefined ? !!imageId : !!selection;
  return (
    <div className="flex flex-wrap items-center gap-3 rounded-2xl border border-black/10 p-3">
      <RewardImage
        title="ตัวอย่างรูปรางวัล"
        imageId={selection === null ? null : imageId}
        preview={preview}
        large
      />
      <div className="min-w-0 flex-1 basis-44 space-y-1">
        <p className="text-sm font-semibold">
          รูปรางวัล{" "}
          <span className="font-normal text-black/60">(ไม่บังคับ)</span>
        </p>
        <input
          type="file"
          hidden
          ref={input}
          aria-label="รูปรางวัล"
          accept="image/png,image/jpeg"
          onChange={(e) => {
            const file = e.currentTarget.files?.[0];
            if (file) {
              setUrl(
                validRewardImage(file.type, file.size)
                  ? URL.createObjectURL(file)
                  : undefined
              );
              onChange(file);
            }
            e.currentTarget.value = "";
          }}
        />
        <div className="flex flex-wrap gap-2">
          <button
            type="button"
            className="btn-secondary btn-sm inline-flex min-h-11 items-center gap-1.5"
            onClick={() => input.current?.click()}
          >
            <ImagePlus size={16} aria-hidden />
            {custom ? "เปลี่ยนรูป" : "เลือกรูป"}
          </button>
          {custom && (
            <button
              type="button"
              className="btn-ghost btn-sm inline-flex min-h-11 items-center gap-1.5"
              onClick={() => onChange(null)}
            >
              <RotateCcw size={15} aria-hidden />
              ใช้รูปเริ่มต้น
            </button>
          )}
        </div>
        <p className="text-xs leading-relaxed text-black/60">
          JPG หรือ PNG ไม่เกิน 5 MB · คำขอเดิมจะใช้รูปตอนยื่น
        </p>
      </div>
    </div>
  );
}
