"use client";
export default function DashboardError({ reset }: { reset: () => void }) {
  return (
    <main role="alert" className="mx-auto grid max-w-xl gap-4 p-8 text-ink">
      <h1 className="text-xl font-semibold">โหลดแดชบอร์ดไม่สำเร็จ</h1>
      <p>กรุณาตรวจการเชื่อมต่อแล้วลองอีกครั้ง</p>
      <button type="button" onClick={reset} className="btn-primary min-h-11">
        ลองอีกครั้ง
      </button>
    </main>
  );
}
