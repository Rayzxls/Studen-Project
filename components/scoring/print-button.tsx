"use client";

import { Printer } from "lucide-react";
import { useState } from "react";

export function PrintButton({
  checkAction,
}: {
  checkAction: () => Promise<boolean>;
}) {
  const [checking, setChecking] = useState(false);
  const [error, setError] = useState(false);

  async function print() {
    setChecking(true);
    setError(false);
    try {
      if (await checkAction()) window.print();
      else setError(true);
    } catch {
      setError(true);
    } finally {
      setChecking(false);
    }
  }

  return (
    <div className="print:hidden">
      <button
        type="button"
        onClick={print}
        disabled={checking}
        className="btn-secondary btn-sm"
      >
        <Printer className="mr-1 inline h-3.5 w-3.5" aria-hidden="true" />
        {checking ? "กำลังตรวจสอบ…" : "พิมพ์ PDF"}
      </button>
      {error && (
        <p role="alert" className="mt-2 text-sm">
          ยืนยันสิทธิ์หรือข้อมูลล่าสุดไม่ได้ กรุณา
          <button
            type="button"
            className="underline"
            onClick={() => window.location.reload()}
          >
            โหลดหน้าใหม่
          </button>
        </p>
      )}
    </div>
  );
}
