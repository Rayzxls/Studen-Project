import "server-only";
import { buildCsv } from "@/lib/report/csv";
import { ExportLimit, type ExportSheet } from "./export-model";

// Stay below the deployment response limit. Never return a partial report.
export const MAX_EXPORT_BYTES = 4_000_000;

export function exportTime(now: Date) {
  return new Intl.DateTimeFormat("th-TH", {
    dateStyle: "medium",
    timeStyle: "medium",
    timeZone: "Asia/Bangkok",
  }).format(now);
}

export function validateSize(sheet: ExportSheet) {
  let length = 0;
  for (const row of [
    sheet.headers,
    sheet.filters,
    sheet.summary,
    ...sheet.rows,
  ]) {
    for (const value of row) {
      if (typeof value !== "string") continue;
      length += value.length;
      if (length > 1_500_000 || value.length > 32_000) throw new ExportLimit();
    }
  }
}

export function dashboardCsv(sheet: ExportSheet, now: Date) {
  // Never use ="..." formulas to force Excel to preserve leading zeroes.
  const asText = (value: string | number | null) =>
    typeof value === "string" &&
    /^\s*0\d/.test(value) &&
    /^\s*\d+\s*$/.test(value)
      ? "'" + value
      : value;
  const meta = [
    exportTime(now),
    sheet.filters.join(" | "),
    sheet.summary.join(" | "),
  ];
  // Keep a single rectangular table with one header. Put context in the
  // trailing cells of the first record, avoiding phantom detail records.
  const headers = [
    ...sheet.headers,
    "จัดทำเมื่อ (เวลาไทย)",
    "เงื่อนไข",
    "สรุป",
  ];
  return buildCsv(
    sheet.rows.length
      ? headers
      : [
          ...sheet.headers,
          ...meta.map((v, i) => headers[sheet.headers.length + i] + ": " + v),
        ],
    sheet.rows.map((row, i) => [
      ...row.map(asText),
      ...(i ? [null, null, null] : meta),
    ])
  );
}
