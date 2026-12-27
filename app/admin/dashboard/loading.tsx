export default function DashboardLoading() {
  return (
    <div className="grid gap-5 p-6" role="status">
      <span>กำลังโหลดแดชบอร์ด…</span>
      <div className="grid grid-cols-2 gap-4 lg:grid-cols-4" aria-hidden>
        {[1, 2, 3, 4].map((i) => (
          <div
            key={i}
            className="h-36 rounded-2xl bg-surface motion-safe:animate-pulse"
          />
        ))}
      </div>
    </div>
  );
}
