import {
  calculate,
  previewPublication,
  resolveThresholds,
} from "@/lib/scoring/publication";
import type { TeacherScoreboard } from "@/lib/scoring/queries";

function date(value: Date) {
  return value.toLocaleString("th-TH", {
    timeZone: "Asia/Bangkok",
    dateStyle: "medium",
    timeStyle: "short",
  });
}

export function roundingLabel(rounding: "NONE" | "HALF_UP") {
  return rounding === "NONE" ? "ไม่ปัดเศษ" : "ปัดเป็นจำนวนเต็ม (.5 ขึ้น)";
}
export function gradeReport(board: TeacherScoreboard) {
  const meta = board.gradeReport;
  if (!meta) throw Error("missing_grade_metadata");
  const published = meta.state === "PUBLISHED";
  const preview = previewPublication({
    board,
    archivedAt: null,
    policy: meta.policy,
    published: null,
    revising: false,
  });
  const byId = new Map(board.rows.map((r) => [r.enrollmentId, r]));
  const rows = preview.rows.map(({ enrollmentId, result }) => {
    const person = byId.get(enrollmentId)!;
    const saved = meta.archived ? person.preserved : undefined;
    if (published && saved && !person.reviewing && !person.waitingPolicy) {
      if (
        !result ||
        saved.grade !== person.officialGrade ||
        saved.earned !== result.earned ||
        saved.possible !== result.possible
      )
        throw Error("grade_snapshot_mismatch");
      const prior = calculate(
        board.items,
        person.entries,
        resolveThresholds(saved.policy),
        saved.policy.rounding
      );
      if (!prior) throw Error("grade_snapshot_mismatch");
      return { person, result: { ...prior, grade: saved.grade } };
    }
    if (
      published &&
      (person.reviewing || person.waitingPolicy || person.legacyFrozen)
    ) {
      return {
        person,
        result: !result
          ? null
          : {
              ...result,
              grade:
                person.reviewing || person.waitingPolicy
                  ? null
                  : (person.officialGrade ?? null),
            },
      };
    }
    // Never label a recalculated projection as the published result.
    if (published && (!result || person.officialGrade !== result.grade))
      throw Error("grade_snapshot_mismatch");
    return { person, result };
  });
  const graded = rows.filter((r) => r.result?.grade != null).length;
  const distribution = preview.distribution.map((d) => {
    const count = rows.filter((r) => r.result?.grade === d.grade).length;
    return { ...d, count, percent: graded ? (count * 100) / graded : null };
  });
  // Dashboard charts never treat draft previews as official grades.
  const officialCount = published ? graded : 0;
  const official = {
    active: rows.length,
    graded: officialCount,
    excluded: rows.length - officialCount,
    distribution: published
      ? distribution
      : distribution.map((d) => ({ ...d, count: 0, percent: null })),
  };
  const summary = distribution
    .map((d) => `เกรด ${d.grade}: ${d.count} คน`)
    .join(" · ");
  const status = published
    ? "ประกาศเกรดแล้ว"
    : meta.state === "WITHDRAWN"
      ? "ฉบับร่าง · ถอนประกาศแล้ว"
      : "ฉบับร่าง · ยังไม่ประกาศ";
  const revision = meta.version ? String(meta.version) : "ยังไม่มีรุ่น";
  const publishedAt = published
    ? meta.publishedAt
      ? date(meta.publishedAt)
      : "ไม่ปรากฏวันที่เดิม"
    : "—";
  const rounding = roundingLabel(meta.policy.rounding);
  const retained = rows.find(
    (r) => r.person.preserved && r.result?.grade != null
  )?.person.preserved;
  const issued = date(meta.issuedAt);
  return {
    rows,
    summary,
    status,
    revision,
    publishedAt,
    issued,
    rounding,
    originalRounding: retained ? roundingLabel(retained.policy.rounding) : null,
    published,
    course: meta.courseName,
    official,
    distribution,
    drafts: preview.drafts.length,
  };
}
export function displayPercent(n: number) {
  const rounded = Number(n.toFixed(4));
  return (rounded === n ? "" : "≈ ") + rounded + "%";
}
