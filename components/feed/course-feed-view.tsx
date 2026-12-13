import Image from "next/image";
import Link from "next/link";
import {
  BookOpen,
  CalendarClock,
  CheckCircle2,
  ClipboardList,
  FileText,
  Link2,
  Megaphone,
  Paperclip,
  Sparkles,
  ShieldAlert,
  TrendingUp,
} from "lucide-react";
import type { FeedAttachment, FeedItem, FeedKind } from "@/lib/feed/aggregator";
import { feedMomentOf } from "@/lib/feed/moment";
import { resolveCourseFeedHref } from "@/lib/feed/navigation";
import { EntryStagger } from "@/components/motion/entry-stagger";
import { UserAvatar } from "@/components/profile/user-avatar";
import { FeedAttachmentPreview } from "@/components/feed/feed-attachment-preview";
import { ReportContentButton } from "@/components/moderation/report-content-button";
import { moderationCenterEnabled } from "@/lib/moderation/feature-flags";

/**
 * Course Feed — Phase 11.8 Instagram-style redesign.
 *
 * Full-width post-style cards with author header + type chip + bold
 * title + body preview + attachment line + day grouping dividers.
 * The previous Phase 10C list-row layout is replaced; the FeedItem
 * shape widens to carry bodyPreview / authorName / attachmentCount
 * via the aggregator (all optional for backwards compat with
 * inline FeedItem constructors in the dashboard recent-activity widget).
 *
 * Server component. Active filter is reflected in `?type=` so the chips
 * are server-rendered initial state.
 */

export type CourseFeedFilter =
  | "all"
  | "announcement"
  | "assignment"
  | "material"
  | "score";

const FILTER_TO_KIND: Record<CourseFeedFilter, ReadonlySet<FeedKind> | null> = {
  all: null,
  announcement: new Set(["ANNOUNCEMENT"]),
  assignment: new Set(["ASSIGNMENT"]),
  material: new Set(["MATERIAL"]),
  score: new Set(["SCORE_PUBLISHED"]),
};

export function feedKindsForFilter(
  filter: CourseFeedFilter
): ReadonlySet<FeedKind> | null {
  return FILTER_TO_KIND[filter];
}

export function CourseFeedView({
  items,
  courseId,
  role,
  filter,
}: {
  items: FeedItem[];
  courseId: string;
  role: "TEACHER" | "STUDENT";
  filter: CourseFeedFilter;
}) {
  const basePath =
    role === "TEACHER"
      ? `/teacher/courses/${courseId}/feed`
      : `/student/courses/${courseId}/feed`;

  const groups = groupByDay(items);

  return (
    <div className="space-y-4">
      {/* iOS-segmented filter row — same vocabulary as the TabNav. */}
      <nav
        role="tablist"
        aria-label="Filter feed by type"
        className="inline-flex w-full max-w-full gap-1 overflow-x-auto rounded-2xl bg-black/[0.04] p-1"
        style={{ scrollbarWidth: "none" }}
      >
        <FilterChip href={basePath} active={filter === "all"} label="ทั้งหมด" />
        <FilterChip
          href={`${basePath}?type=announcement`}
          active={filter === "announcement"}
          label="ประกาศ"
          icon={<Megaphone className="h-3.5 w-3.5" />}
        />
        <FilterChip
          href={`${basePath}?type=assignment`}
          active={filter === "assignment"}
          label="การบ้าน"
          icon={<ClipboardList className="h-3.5 w-3.5" />}
        />
        <FilterChip
          href={`${basePath}?type=material`}
          active={filter === "material"}
          label="เอกสาร"
          icon={<FileText className="h-3.5 w-3.5" />}
        />
        <FilterChip
          href={`${basePath}?type=score`}
          active={filter === "score"}
          label="คะแนน"
          icon={<Sparkles className="h-3.5 w-3.5" />}
        />
      </nav>

      {items.length === 0 ? (
        <EmptyState filter={filter} />
      ) : (
        <div className="space-y-6">
          {groups.map((group) => (
            <section key={group.label} className="space-y-3">
              <h3 className="px-1 text-xs font-medium uppercase tracking-wider text-black/40">
                {group.label}
              </h3>
              <EntryStagger className="space-y-4">
                {group.items.map((it) => (
                  <FeedCard key={`${it.kind}-${it.id}`} item={it} role={role} />
                ))}
              </EntryStagger>
            </section>
          ))}
        </div>
      )}
    </div>
  );
}

function FilterChip({
  href,
  active,
  label,
  icon,
}: {
  href: string;
  active: boolean;
  label: string;
  icon?: React.ReactNode;
}) {
  return (
    <Link
      href={href}
      role="tab"
      aria-selected={active}
      className={
        "inline-flex shrink-0 items-center gap-1.5 rounded-xl px-4 py-1.5 text-sm font-medium " +
        (active
          ? "bg-white text-black shadow-lift"
          : "text-black/60 hover:text-black")
      }
      style={{
        transition:
          "background-color var(--duration-spring-standard) var(--ease-spring), box-shadow var(--duration-spring-standard) var(--ease-spring), color var(--duration-spring-standard) var(--ease-spring)",
      }}
    >
      {icon}
      {label}
    </Link>
  );
}

// ─────────────────────────────────────────────────────────────
// FeedCard — Instagram-style post
// ─────────────────────────────────────────────────────────────

function FeedCard({
  item,
  role,
}: {
  item: FeedItem;
  role: "TEACHER" | "STUDENT";
}) {
  const href = resolveCourseFeedHref({
    kind: item.kind,
    courseOfferingId: item.courseOfferingId,
    itemId: item.id,
    role,
  });
  const decor = kindDecor(item.kind);
  const headline =
    item.title ??
    (item.kind === "ANNOUNCEMENT" ? "ประกาศไม่มีหัวข้อ" : "(ไม่มีชื่อ)");
  const authorName = item.authorName ?? "ครูผู้สอน";
  const initials = initialsOf(authorName);

  // Due-date chip — orange when within 48h, neutral otherwise.
  const dueAt =
    item.kind === "ASSIGNMENT" && item.detail ? new Date(item.detail) : null;
  const dueSoon = dueAt !== null && isWithin48h(dueAt);
  const scheduledForFuture =
    role === "TEACHER" &&
    item.publishAt != null &&
    isFuturePublishTime(item.publishAt);
  const publishedFromSchedule =
    role === "TEACHER" && item.publishAt != null && !scheduledForFuture;
  const shownAt = feedMomentOf(item);

  if (item.moderationRestriction) {
    return (
      <article className="card p-5">
        <div className="flex items-start gap-3">
          <span className="grid h-10 w-10 shrink-0 place-items-center rounded-xl bg-blue-50 text-blue-700">
            <ShieldAlert className="h-4 w-4" />
          </span>
          <div>
            <h3 className="text-sm font-semibold text-black">
              เนื้อหานี้ถูกจำกัดการแสดงผลชั่วคราว
            </h3>
            <p className="mt-1 text-sm text-ink-soft">
              ผู้ดูแลกำลังตรวจสอบรายงาน เนื้อหาและไฟล์แนบจะไม่แสดงระหว่างนี้
            </p>
          </div>
        </div>
      </article>
    );
  }

  return (
    <article
      className="card group overflow-hidden p-0"
      style={{
        transition:
          "transform var(--duration-spring-standard) var(--ease-spring), box-shadow var(--duration-spring-standard) var(--ease-spring)",
      }}
    >
      {/* Header strip — avatar + author + kind chip + relative time */}
      <header className="flex items-center gap-3 px-5 pt-5">
        {item.authorUserId ? (
          <UserAvatar
            userId={item.authorUserId}
            hasImage={Boolean(item.authorHasAvatar)}
            size={40}
            alt={authorName}
          />
        ) : (
          <span
            className={
              "flex h-10 w-10 shrink-0 items-center justify-center rounded-full font-medium " +
              decor.avatarBg
            }
            aria-hidden="true"
          >
            <span className={"text-sm " + decor.avatarText}>{initials}</span>
          </span>
        )}
        <div className="min-w-0 flex-1">
          <p className="truncate text-sm font-medium text-black">
            {authorName}
          </p>
          <p className="mt-0.5 text-[11px] text-black/45">
            {fmtRelative(shownAt)}
          </p>
        </div>
        {/* Type chip — tinted by kind */}
        <div className="flex shrink-0 items-center gap-1">
          {moderationCenterEnabled() && item.kind !== "SCORE_PUBLISHED" && (
            <ReportContentButton
              targetType={moderationTargetType(item.kind)}
              targetId={item.id}
              compact
            />
          )}
          <span
            className={
              "inline-flex shrink-0 items-center gap-1 rounded-full px-2.5 py-1 text-[11px] font-medium " +
              decor.chip
            }
          >
            {decor.icon}
            {decor.kindLabel}
          </span>
        </div>
      </header>

      {item.draftedAt && (
        <span className="badge badge-info">ฉบับร่าง · นักเรียนยังไม่เห็น</span>
      )}
      {item.editedAt && (
        <span className="text-xs text-ink-mute">แก้ไขแล้ว</span>
      )}
      {scheduledForFuture && item.publishAt && (
        <div className="mx-5 mt-4 flex items-center gap-2 rounded-xl border border-hairline bg-blue-50 px-3 py-2 text-xs text-blue-700">
          <CalendarClock className="h-4 w-4 shrink-0" aria-hidden="true" />
          <span>
            <strong className="font-semibold">ตั้งเวลา</strong> · เผยแพร่{" "}
            {formatPublishingMoment(item.publishAt)} · นักเรียนยังไม่เห็น
          </span>
        </div>
      )}
      {publishedFromSchedule && item.publishAt && (
        <div className="mx-5 mt-4 flex items-center gap-2 rounded-xl border border-hairline bg-green-50 px-3 py-2 text-xs text-green-700">
          <CheckCircle2 className="h-4 w-4 shrink-0" aria-hidden="true" />
          <span>
            <strong className="font-semibold">เผยแพร่แล้ว</strong> ·
            นักเรียนเข้าถึงได้ตั้งแต่ {formatPublishingMoment(item.publishAt)}
          </span>
        </div>
      )}

      {/* Body — title + preview */}
      <div className="px-5 pt-4">
        <LessonFlag item={item} role={role} />
        <h3
          className={`${hasLessonFlag(item, role) ? "mt-2.5" : ""} text-lg font-semibold text-black`}
          style={{ letterSpacing: "-0.02em", lineHeight: 1.3 }}
        >
          {headline}
        </h3>
        {item.bodyPreview && (
          <p className="mt-2 whitespace-pre-line text-sm leading-relaxed text-black/70">
            {item.bodyPreview}
          </p>
        )}
      </div>

      {/* Score-published callout — bigger visual moment for the
            student's score being live (replaces a plain body). */}
      {item.kind === "SCORE_PUBLISHED" && (
        <div className="mx-5 mt-4 flex items-center gap-3 rounded-xl bg-blue-50 px-4 py-3">
          <span className="flex h-9 w-9 items-center justify-center rounded-xl bg-white">
            <TrendingUp className="h-4 w-4 text-blue-700" />
          </span>
          <p className="text-sm font-medium text-blue-700">
            {role === "STUDENT"
              ? "คะแนนของคุณพร้อมดูแล้ว"
              : "คะแนนถูกเผยแพร่ให้นักเรียนเห็นแล้ว"}
          </p>
        </div>
      )}

      {/* Meta row — due date + attachments */}
      {(dueAt || (item.attachmentCount ?? 0) > 0) && (
        <div className="flex flex-wrap items-center gap-2 px-5 pt-4 text-[12px]">
          {dueAt && (
            <span
              className={
                "inline-flex items-center gap-1 rounded-full px-2.5 py-1 font-medium " +
                (dueSoon
                  ? "bg-orange-50 text-orange-700"
                  : "bg-black/[0.04] text-black/70")
              }
            >
              <CalendarClock className="h-3.5 w-3.5" />
              ส่งภายใน {fmtThaiDateShort(dueAt)}
            </span>
          )}
          {(item.attachmentCount ?? 0) > 0 && (
            <span className="inline-flex items-center gap-1 rounded-full bg-black/[0.04] px-2.5 py-1 font-medium text-black/70">
              {item.kind === "MATERIAL" ? (
                <Link2 className="h-3.5 w-3.5" />
              ) : (
                <Paperclip className="h-3.5 w-3.5" />
              )}
              {item.attachmentCount} ไฟล์/ลิงก์
            </span>
          )}
        </div>
      )}

      {/* Footer — soft action CTA */}
      <FeedAttachmentPreview
        attachments={item.attachments ?? []}
        linkUrls={item.linkUrls ?? []}
      />

      <footer className="mt-5 flex items-center justify-between border-t border-black/[0.05] px-5 py-3 text-xs">
        <span className="font-medium text-black/55">
          {ctaLabel(item.kind, role)}
        </span>
        <Link
          href={href}
          className="inline-flex items-center gap-1 text-blue-700 transition-transform hover:translate-x-0.5 hover:no-underline"
        >
          ดูเพิ่มเติม
          <span aria-hidden="true">→</span>
        </Link>
      </footer>
    </article>
  );
}

function LessonFlag({
  item,
  role,
}: {
  item: FeedItem;
  role: "TEACHER" | "STUDENT";
}) {
  if (item.kind !== "ASSIGNMENT" && item.kind !== "MATERIAL") return null;

  if (item.lessonId && item.lessonTitle) {
    const href = `/${role === "TEACHER" ? "teacher" : "student"}/courses/${item.courseOfferingId}/lessons/${item.lessonId}`;
    return (
      <Link
        href={href}
        className="inline-flex max-w-full items-center gap-1.5 rounded-full border border-blue-200 bg-blue-50 px-2.5 py-1 text-[11px] font-semibold text-blue-700 hover:border-blue-300 hover:no-underline"
        title={`เปิดบทเรียน ${item.lessonTitle}`}
      >
        <BookOpen className="h-3.5 w-3.5 shrink-0" />
        <span className="truncate">{item.lessonTitle}</span>
      </Link>
    );
  }

  if (role !== "TEACHER") return null;
  return (
    <span className="inline-flex items-center gap-1.5 rounded-full border border-hairline bg-black/[0.04] px-2.5 py-1 text-[11px] font-medium text-ink-mute">
      <BookOpen className="h-3.5 w-3.5" />
      ยังไม่จัดบทเรียน
    </span>
  );
}

function hasLessonFlag(item: FeedItem, role: "TEACHER" | "STUDENT"): boolean {
  if (item.kind !== "ASSIGNMENT" && item.kind !== "MATERIAL") return false;
  return Boolean(item.lessonId && item.lessonTitle) || role === "TEACHER";
}

function moderationTargetType(
  kind: Exclude<FeedKind, "SCORE_PUBLISHED">
): "ANNOUNCEMENT" | "MATERIAL" | "ASSIGNMENT" {
  return kind;
}

function _AttachmentPreview({
  attachments,
}: {
  attachments: FeedAttachment[];
}) {
  if (attachments.length === 0) return null;

  const images = attachments.filter((file) =>
    file.mimeType.startsWith("image/")
  );
  const documents = attachments.filter(
    (file) => !file.mimeType.startsWith("image/")
  );
  const visibleImages = images.slice(0, 4);
  const hiddenImageCount = Math.max(0, images.length - visibleImages.length);

  return (
    <div className="px-5 pt-4">
      {visibleImages.length > 0 && (
        <div
          className={
            "grid max-w-[560px] overflow-hidden rounded-2xl border border-black/[0.06] bg-black/[0.03] " +
            (visibleImages.length === 1 ? "grid-cols-1" : "grid-cols-2")
          }
        >
          {visibleImages.map((file, index) => (
            <a
              key={file.id}
              href={fileHref(file.id)}
              className="relative aspect-video overflow-hidden bg-black/[0.04]"
              aria-label={`เปิดรูป ${file.originalFilename}`}
            >
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img
                src={fileHref(file.id)}
                alt={file.originalFilename}
                className="h-full w-full object-cover transition-transform duration-300 hover:scale-[1.02]"
              />
              {hiddenImageCount > 0 && index === visibleImages.length - 1 && (
                <span className="absolute inset-0 flex items-center justify-center bg-black/45 text-lg font-semibold text-white">
                  +{hiddenImageCount}
                </span>
              )}
            </a>
          ))}
        </div>
      )}

      {documents.length > 0 && (
        <div
          className={
            visibleImages.length > 0
              ? "mt-2 max-w-[560px] space-y-2"
              : "max-w-[560px] space-y-2"
          }
        >
          {documents.map((file) => (
            <a
              key={file.id}
              href={fileHref(file.id)}
              className="flex items-center gap-3 rounded-xl border border-black/[0.06] bg-black/[0.025] px-3 py-2.5 text-sm hover:bg-blue-50/70 hover:no-underline"
            >
              <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-white text-black/55">
                <FileText className="h-4 w-4" />
              </span>
              <span className="min-w-0 flex-1">
                <span className="block truncate font-medium text-black">
                  {file.originalFilename}
                </span>
                <span className="block text-xs text-black/40">
                  {formatBytes(file.sizeBytes)}
                </span>
              </span>
            </a>
          ))}
        </div>
      )}
    </div>
  );
}

function EmptyState({ filter }: { filter: CourseFeedFilter }) {
  const label =
    filter === "all"
      ? "ยังไม่มีกิจกรรมในวิชานี้"
      : `ยังไม่มี${
          filter === "announcement"
            ? "ประกาศ"
            : filter === "assignment"
              ? "การบ้าน"
              : filter === "material"
                ? "เอกสาร"
                : "คะแนนที่เผยแพร่"
        }ในวิชานี้`;
  return (
    <div className="card-flat p-10 text-center text-sm text-black/40">
      <Image
        src="/brand/beagle-mark.png"
        alt=""
        width={464}
        height={483}
        className="mx-auto mb-3 h-[58px] w-auto opacity-80"
        aria-hidden="true"
      />
      <p>{label}</p>
      <p className="mt-1 text-xs text-black/30">
        เมื่อครูโพสต์ รายการใหม่จะขึ้นที่นี่
      </p>
    </div>
  );
}

// ─────────────────────────────────────────────────────────────
// Per-kind decor
// ─────────────────────────────────────────────────────────────

interface KindDecor {
  icon: React.ReactNode;
  kindLabel: string;
  chip: string;
  avatarBg: string;
  avatarText: string;
}

function kindDecor(kind: FeedKind): KindDecor {
  switch (kind) {
    case "ANNOUNCEMENT":
      return {
        icon: <Megaphone className="h-3 w-3" />,
        kindLabel: "ประกาศ",
        chip: "bg-orange-50 text-orange-700 ring-1 ring-orange-200/60",
        avatarBg: "bg-orange-50",
        avatarText: "text-orange-700",
      };
    case "ASSIGNMENT":
      return {
        icon: <ClipboardList className="h-3 w-3" />,
        kindLabel: "การบ้าน",
        chip: "bg-blue-50 text-blue-700 ring-1 ring-blue-200/60",
        avatarBg: "bg-blue-50",
        avatarText: "text-blue-700",
      };
    case "MATERIAL":
      return {
        icon: <FileText className="h-3 w-3" />,
        kindLabel: "เอกสาร",
        chip: "bg-green-50 text-green-700 ring-1 ring-green-200/60",
        avatarBg: "bg-green-50",
        avatarText: "text-green-700",
      };
    case "SCORE_PUBLISHED":
      return {
        icon: <Sparkles className="h-3 w-3" />,
        kindLabel: "คะแนนเผยแพร่",
        chip: "bg-blue-50 text-blue-700 ring-1 ring-blue-200/60",
        avatarBg: "bg-blue-50",
        avatarText: "text-blue-700",
      };
  }
}

function ctaLabel(kind: FeedKind, role: "TEACHER" | "STUDENT"): string {
  if (kind === "ANNOUNCEMENT") return "ประกาศจากครู";
  if (kind === "ASSIGNMENT")
    return role === "STUDENT" ? "ดูและส่งงาน" : "ดูการส่งของนักเรียน";
  if (kind === "MATERIAL") return "เปิดเอกสาร";
  return role === "STUDENT" ? "ดูคะแนนของคุณ" : "ดูรายการคะแนน";
}

// ─────────────────────────────────────────────────────────────
// Date helpers + day grouping
// ─────────────────────────────────────────────────────────────

interface FeedGroup {
  label: string;
  items: FeedItem[];
}

/**
 * Group feed items by relative day bucket: วันนี้ / เมื่อวาน /
 * <weekday-name> for items within the past week / fallback to month +
 * year for older items. Keeps cards visually anchored in time.
 */
function groupByDay(items: FeedItem[]): FeedGroup[] {
  if (items.length === 0) return [];
  const now = new Date();
  const groups: FeedGroup[] = [];
  let current: FeedGroup | null = null;

  for (const item of items) {
    const label = dayBucketLabel(item.sortAt, now);
    if (!current || current.label !== label) {
      current = { label, items: [] };
      groups.push(current);
    }
    current.items.push(item);
  }
  return groups;
}

function dayBucketLabel(d: Date, now: Date): string {
  const a = startOfDay(d);
  const b = startOfDay(now);
  const diffDays = Math.round((b.getTime() - a.getTime()) / 86_400_000);
  if (diffDays <= 0) return "วันนี้";
  if (diffDays === 1) return "เมื่อวาน";
  if (diffDays < 7) {
    const weekday = new Intl.DateTimeFormat("th-TH", {
      weekday: "long",
    }).format(d);
    return weekday;
  }
  return new Intl.DateTimeFormat("th-TH-u-ca-buddhist", {
    day: "numeric",
    month: "long",
    year: "numeric",
  }).format(d);
}

function startOfDay(d: Date): Date {
  const x = new Date(d);
  x.setHours(0, 0, 0, 0);
  return x;
}

// Date.now() is wrapped in a named helper so the react-hooks/purity lint
// doesn't flag a bare Date.now() in component render — this is a
// Server Component and the value is intentionally request-time.
function isWithin48h(d: Date): boolean {
  return d.getTime() - Date.now() < 48 * 60 * 60 * 1000;
}

function isFuturePublishTime(d: Date): boolean {
  return d.getTime() > Date.now();
}

function formatPublishingMoment(d: Date): string {
  const date = new Intl.DateTimeFormat("th-TH-u-ca-buddhist", {
    timeZone: "Asia/Bangkok",
    day: "numeric",
    month: "short",
    year: "numeric",
  }).format(d);
  const time = new Intl.DateTimeFormat("th-TH", {
    timeZone: "Asia/Bangkok",
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
  }).format(d);
  return `${date} เวลา ${time} น.`;
}

function fmtThaiDateShort(d: Date): string {
  return new Intl.DateTimeFormat("th-TH-u-ca-buddhist", {
    day: "numeric",
    month: "short",
    year: "numeric",
  }).format(d);
}

function fileHref(fileId: string): string {
  return `/api/storage/files/${fileId}`;
}

function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${Math.round(bytes / 1024)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

function fmtRelative(d: Date): string {
  const diffMs = Date.now() - d.getTime();
  const diffMin = Math.floor(diffMs / 60_000);
  if (diffMin < 1) return "เพิ่งนี้";
  if (diffMin < 60) return `${diffMin} นาทีก่อน`;
  const diffHr = Math.floor(diffMin / 60);
  if (diffHr < 24) return `${diffHr} ชม. ก่อน`;
  const diffDay = Math.floor(diffHr / 24);
  if (diffDay < 7) return `${diffDay} วันก่อน`;
  return fmtThaiDateShort(d);
}

function initialsOf(name: string): string {
  // Two-character initial — first non-space character of the first word
  // plus the first non-space character of the last word. Thai surnames
  // commonly start with the family name particle so this lands "สใ" for
  // "สมชาย ใจดี" which reads nicely on the avatar.
  const parts = name.trim().split(/\s+/).filter(Boolean);
  if (parts.length === 0) return "—";
  const first = parts[0]!.charAt(0);
  const last = parts[parts.length - 1]!.charAt(0);
  return parts.length === 1 ? first : first + last;
}
