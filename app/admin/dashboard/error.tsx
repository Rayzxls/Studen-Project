"use client";
export default function DashboardError({ reset }: { reset: () => void }) {
  return (
    <section role="alert" className="m-6 rounded-2xl bg-surface p-6">
      <h2 className="text-xl font-semibold">โหลดแดชบอร์ดไม่สำเร็จ</h2>
      <p className="mt-2 text-ink-soft">
        ตรวจสอบการเชื่อมต่อแล้วโหลดข้อมูลอีกครั้ง
      </p>
      <button
        className="mt-3 min-h-11 cursor-pointer rounded-xl bg-blue-50 px-4 font-semibold text-blue-700"
        onClick={reset}
      >
        ลองอีกครั้ง
      </button>
    </section>
  );
}
