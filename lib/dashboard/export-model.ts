import "server-only";
import { createHash } from "node:crypto";

export const MAX_EXPORT_ROWS = 5000;
export class ExportLimit extends Error {}

export type ExportSheet = {
  title: string;
  filters: string[];
  summary: string[];
  headers: string[];
  widths: number[];
  rows: (string | number | null)[][];
  version: string;
};

/** A change detector, never a source of truth for authorization or report contents. */
export function snapshot(value: unknown): string {
  return createHash("sha256").update(JSON.stringify(value)).digest("hex");
}
