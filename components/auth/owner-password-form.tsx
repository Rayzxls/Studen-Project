"use client";

import { useEffect, useRef } from "react";
import { SetNewPasswordForm } from "./set-new-password-form";
import { completeOwnerRecoveryAction } from "@/app/(auth)/reset-password/confirm/actions";

export function OwnerPasswordForm() {
  const code = useRef("");
  useEffect(() => {
    // Keep the one-time secret out of HTTP URLs and referrers.
    const fragment = window.location.hash.slice(1);
    if (fragment) {
      code.current = fragment;
      window.history.replaceState(
        window.history.state,
        "",
        window.location.pathname + "?owner=1"
      );
    }
  }, []);
  return (
    <div className="space-y-4">
      <p>
        กู้บัญชีเจ้าของระบบ: ตั้งรหัสผ่านใหม่อย่างน้อย 12 ตัวอักษร ไม่เกิน 72
        ไบต์ และไม่ใช้ชื่อบัญชีเป็นส่วนหนึ่งของรหัสผ่าน
      </p>
      <SetNewPasswordForm
        token=""
        action={async (previous, data) => {
          if (!/^[a-f0-9]{64}$/.test(code.current)) {
            return { error: "กรุณาเปิดลิงก์จากอีเมลกู้บัญชีเจ้าของระบบอีกครั้ง" };
          }
          data.set("token", code.current);
          return completeOwnerRecoveryAction(previous, data);
        }}
      />
    </div>
  );
}
