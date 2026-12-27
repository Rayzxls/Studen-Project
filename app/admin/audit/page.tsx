import Link from "next/link";
import { auditColumns, auditFilters, auditSegments } from "@/lib/audit/filters";
import { requireRole } from "@/lib/auth/guards";
import { db } from "@/lib/db/client";
import { PaginationLinks } from "@/components/pagination";
import { auditRowTier, type AuditTier } from "@/lib/audit/tier";
import { actionLabel } from "@/lib/audit/label";
import { renderAuditLog } from "@/lib/audit/render";
import { DateTimeField } from "@/components/ui/date-time-field";
import { ExportButtons } from "@/components/dashboard/export-buttons";
import { auditSnapshot } from "@/lib/audit/report";
import { auditDate } from "@/lib/dashboard/export-audit";

/**
 * Admin Audit viewer — Phase 8 · Q1 = A (pure-helper tier dispatch)
 *
 * Filters wired via searchParams (shareable URL, browser-back works):
 *   - action       — exact match against AuditLog.action
 *   - actorId      — exact match against AuditLog.actorId
 *   - actor        — substring match against User.identifier (FK join)
 *   - target       — substring match against targetType OR targetId
 *   - tier         — row tier including private moderation escalation
 *   - from / to    — Bangkok-local `YYYY-MM-DDTHH:mm`, converted to UTC at the edge
 *   - page         — 1-based
 *
 * Each row links to `/admin/audit/[id]` for the per-event drill-down
 * (Q2 = A). PDF and CSV both use the same filters without pagination.
 */

interface PageProps {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}

const PAGE_SIZE = 25;

function tierBadgeClass(tier: AuditTier): string {
  if (tier === "CRITICAL") return "bg-red-50 text-red-700 ring-1 ring-red-200";
  if (tier === "IMPORTANT")
    return "bg-orange-50 text-orange-700 ring-1 ring-orange-200";
  return "bg-black/[0.04] text-black/60";
}

export default async function AdminAuditPage({ searchParams }: PageProps) {
  await requireRole(["ADMIN"]);
  const sp = await searchParams;
  const filters = auditFilters(sp);
  if (!filters) {
    return (
      <p role="alert">
        เงื่อนไขไม่ถูกต้อง โปรดตรวจสอบช่วงเวลา{" "}
        <Link href="/admin/audit">ล้างตัวกรอง</Link>
      </p>
    );
  }
  const page =
    typeof sp.page === "string" && /^[1-9]\d{0,6}$/.test(sp.page)
      ? Number(sp.page)
      : 1;
  const { where, values } = filters;
  const {
    action,
    actorId,
    actor: actorQ,
    target: targetQ,
    tier,
    from,
    to,
  } = values;

  const { total, items, distinctActions, version } = await db.$transaction(
    async (tx) => {
      const total = await tx.auditLog.count({ where });
      const parts = await auditSegments(
        tx,
        filters,
        (page - 1) * PAGE_SIZE,
        PAGE_SIZE
      );
      const items = (
        await Promise.all(
          parts.map((part) =>
            tx.auditLog.findMany({
              ...part,
              select: {
                id: true,
                timestamp: true,
                action: true,
                actorRole: true,
                targetType: true,
                targetId: true,
                targetLabel: true,
                ipAddress: true,
                reason: true,
                before: true,
                actor: {
                  select: {
                    identifier: true,
                    teacher: { select: { firstName: true, lastName: true } },
                    student: { select: { firstName: true, lastName: true } },
                    admin: { select: { firstName: true, lastName: true } },
                  },
                },
              },
            })
          )
        )
      ).flat();
      const distinctActions = await tx.auditLog.groupBy({
        by: ["action"],
        orderBy: { action: "asc" },
      });
      const version = await auditSnapshot(tx, filters, total);
      return { total, items, distinctActions, version };
    },
    { isolationLevel: "RepeatableRead" }
  );

  const pageCount = Math.max(1, Math.ceil(total / PAGE_SIZE));

  // Re-build the querystring without `page` so both exports and the paginator
  // forwards the active filters.
  const filterQs = new URLSearchParams();
  for (const [key, value] of Object.entries(values)) {
    if (value) filterQs.set(key, value);
  }

  return (
    <div className="animate-fade-in space-y-5 p-6 md:p-10">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="text-3xl font-medium tracking-tight">Audit Log</h1>
          <p className="mt-1 text-sm text-ink-soft">
            กิจกรรมที่ตรวจสอบได้ทั้งหมด · เก็บ 2 ปีการศึกษา ·{" "}
            {total.toLocaleString("th-TH")} รายการ
          </p>
        </div>
        <ExportButtons
          kind="audit"
          query={filterQs.toString()}
          version={version}
        />
      </div>

      <form
        key={filterQs.toString()}
        method="get"
        className="card audit-filters space-y-3 p-4"
      >
        <input type="hidden" name="sort" value={values.sort} />
        <input type="hidden" name="dir" value={values.dir} />
        {actorId && (
          <p className="text-sm text-ink-soft">
            <input type="hidden" name="actorId" value={actorId} />
            เฉพาะผู้กระทำที่เลือก · กดล้างเพื่อดูทุกบัญชี
          </p>
        )}
        <div className="grid gap-3 md:grid-cols-3 lg:grid-cols-4">
          <div>
            <label className="mb-1 block text-xs font-medium text-ink-soft">
              ระดับ (Tier)
            </label>
            <select name="tier" defaultValue={tier ?? ""} className="input">
              <option value="">ทั้งหมด</option>
              <option value="CRITICAL">Critical</option>
              <option value="IMPORTANT">Important</option>
              <option value="VERBOSE">Verbose</option>
            </select>
          </div>
          <div>
            <label className="mb-1 block text-xs font-medium text-ink-soft">
              ประเภท Event
            </label>
            <select name="action" defaultValue={action} className="input">
              <option value="">ทั้งหมด</option>
              {distinctActions.map((a) => (
                <option key={a.action} value={a.action}>
                  {a.action}
                </option>
              ))}
            </select>
          </div>
          <div>
            <label className="mb-1 block text-xs font-medium text-ink-soft">
              ค้นหา Actor (identifier)
            </label>
            <input
              name="actor"
              defaultValue={actorQ}
              placeholder="เช่น admin@studennnn"
              className="input"
            />
          </div>
          <div>
            <label className="mb-1 block text-xs font-medium text-ink-soft">
              ค้นหาจากชื่อ ประเภท หรือรหัสรายการ
            </label>
            <input
              name="target"
              defaultValue={targetQ}
              placeholder="เช่น ใบงานที่ 1"
              className="input"
            />
          </div>
          <div>
            <label
              htmlFor="audit-from"
              className="mb-1 block text-xs font-medium text-ink-soft"
            >
              ตั้งแต่ (เวลาไทย)
            </label>
            <DateTimeField
              id="audit-from"
              name="from"
              defaultValue={from}
              aria-label="กรอง Audit ตั้งแต่"
            />
          </div>
          <div>
            <label
              htmlFor="audit-to"
              className="mb-1 block text-xs font-medium text-ink-soft"
            >
              ถึง (เวลาไทย)
            </label>
            <DateTimeField
              id="audit-to"
              name="to"
              defaultValue={to}
              aria-label="กรอง Audit ถึง"
            />
          </div>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <button type="submit" className="btn-secondary btn-sm">
            กรอง
          </button>
          {(action ||
            actorId ||
            actorQ ||
            targetQ ||
            tier ||
            from ||
            to ||
            values.sort !== "timestamp" ||
            values.dir !== "desc") && (
            <Link href="/admin/audit" className="btn-ghost btn-sm">
              ล้าง
            </Link>
          )}
        </div>
      </form>

      <div className="overflow-x-auto">
        <table className="table">
          <thead>
            <tr>
              {(
                [
                  "timestamp",
                  "tier",
                  "action",
                  "actor",
                  "target",
                  "ip",
                ] as const
              ).map((key, i) => {
                const active = values.sort === key;
                const ascending = active && values.dir === "asc";
                const next = new URLSearchParams(filterQs);
                next.set("sort", key);
                next.set("dir", ascending ? "desc" : "asc");
                const label =
                  "เรียงตาม" +
                  auditColumns[key] +
                  (ascending ? " จากมากไปน้อย" : " จากน้อยไปมาก");
                return (
                  <th
                    key={key}
                    scope="col"
                    className="whitespace-nowrap"
                    aria-sort={
                      active ? (ascending ? "ascending" : "descending") : "none"
                    }
                  >
                    <Link
                      href={"/admin/audit?" + next}
                      prefetch={false}
                      title={label}
                      aria-label={label}
                      className="inline-flex items-center gap-1 min-h-9 text-ink-soft hover:underline"
                    >
                      {
                        [
                          "เวลา",
                          "Tier",
                          "เหตุการณ์",
                          "ผู้กระทำ",
                          "เกิดอะไรขึ้น",
                          "IP",
                        ][i]
                      }{" "}
                      <span aria-hidden="true">
                        {active ? (ascending ? "↑" : "↓") : "↕"}
                      </span>
                    </Link>
                  </th>
                );
              })}
              <th />
            </tr>
          </thead>
          <tbody>
            {items.length === 0 ? (
              <tr>
                <td
                  colSpan={7}
                  className="py-10 text-center text-sm text-ink-soft"
                >
                  ไม่มีรายการตาม filter
                </td>
              </tr>
            ) : (
              items.map((it) => {
                const rowTier = auditRowTier(it);
                const actorName = it.actor?.teacher
                  ? `${it.actor.teacher.firstName} ${it.actor.teacher.lastName}`
                  : it.actor?.student
                    ? `${it.actor.student.firstName} ${it.actor.student.lastName}`
                    : it.actor?.admin
                      ? `${it.actor.admin.firstName} ${it.actor.admin.lastName}`
                      : (it.actor?.identifier ?? null);
                const sentence = renderAuditLog(it, actorName);
                return (
                  <tr key={it.id}>
                    <td className="whitespace-nowrap text-xs text-ink-soft">
                      {auditDate.format(it.timestamp)}
                    </td>
                    <td>
                      <span
                        className={`inline-flex items-center rounded-full px-2 py-0.5 text-[10px] font-medium ${tierBadgeClass(rowTier)}`}
                      >
                        {rowTier}
                      </span>
                    </td>
                    <td>
                      <span
                        className="text-xs"
                        title={it.action /* technical name on hover */}
                      >
                        {actionLabel(
                          it.action as Parameters<typeof actionLabel>[0]
                        )}
                      </span>
                    </td>
                    <td className="text-sm">
                      {actorName ?? "—"}
                      {it.actorRole && (
                        <div className="text-[10px] text-ink-soft">
                          {it.actorRole}
                        </div>
                      )}
                    </td>
                    <td className="max-w-[420px] text-xs text-black/80">
                      {sentence}
                    </td>
                    <td className="font-mono text-xs text-ink-soft">
                      {it.ipAddress ?? "—"}
                    </td>
                    <td className="text-right">
                      <Link
                        href={`/admin/audit/${it.id}`}
                        className="text-xs text-black hover:underline"
                      >
                        ดู →
                      </Link>
                    </td>
                  </tr>
                );
              })
            )}
          </tbody>
        </table>
      </div>

      <PaginationLinks
        basePath="/admin/audit"
        page={page}
        pageCount={pageCount}
        searchParams={Object.fromEntries(filterQs.entries())}
      />
    </div>
  );
}
