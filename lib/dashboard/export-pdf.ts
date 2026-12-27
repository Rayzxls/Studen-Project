import "server-only";
import PDFDocument from "pdfkit";
import path from "node:path";
import { ExportLimit, type ExportSheet } from "./export-model";
import { exportTime, MAX_EXPORT_BYTES } from "./export-file";

const fonts = path.join(
  process.cwd(),
  "node_modules/@expo-google-fonts/sarabun"
);
const normal = path.join(fonts, "400Regular/Sarabun_400Regular.ttf");
const bold = path.join(fonts, "600SemiBold/Sarabun_600SemiBold.ttf");
const words = new Intl.Segmenter("th", { granularity: "word" });
const graphemes = new Intl.Segmenter("th", { granularity: "grapheme" });
const navy = "#153456",
  blue = "#165BB1",
  ink = "#213550",
  muted = "#465D77";

/** Break Thai on word boundaries; preserve combining marks even in long codes. */
function lines(doc: PDFKit.PDFDocument, text: string, max: number) {
  const result: string[] = [];
  for (const part of text.replaceAll("\t", " ").split(/\r\n?|\n/)) {
    if (doc.widthOfString(part) <= max) {
      result.push(part);
      continue;
    }
    let line = "";
    function append(token: string) {
      if (line && doc.widthOfString(line + token) > max) {
        result.push(line.trimEnd());
        line = "";
      }
      if (line || token.trim()) line += token;
    }
    const tokens = /^[A-Z0-9_]+$/.test(part)
      ? part.split(/(?<=_)/)
      : Array.from(words.segment(part), (word) => word.segment);
    for (const segment of tokens) {
      if (doc.widthOfString(segment) <= max) append(segment);
      else for (const char of graphemes.segment(segment)) append(char.segment);
    }
    if (line) result.push(line);
  }
  return result;
}

function draw(doc: PDFKit.PDFDocument, sheet: ExportSheet, now: Date) {
  const left = 34,
    step = 15,
    pad = 5;
  const width = doc.page.width - 2 * left,
    bottom = doc.page.height - 49;
  const total = sheet.widths.reduce((sum, w) => sum + w, 0);
  const widths = sheet.widths.map((w) => (w * width) / total);
  let y = 0,
    page = 0;
  function write(s: string, x: number, top: number, color = ink) {
    doc.fillColor(color).text(s, x, top, { lineBreak: false });
  }
  function right(s: string, top: number) {
    write(s, left + width - doc.widthOfString(s), top, muted);
  }
  function heading() {
    if (++page > 250) throw new ExportLimit();
    if (page > 1) doc.addPage();
    doc.font(bold).fontSize(11);
    write("BEAGLE  /  CLASSROOM", left, 26, blue);
    doc.font(normal).fontSize(10);
    right("จัดทำเมื่อ " + exportTime(now) + " น.  (เวลาไทย)", 27);
    doc.font(bold).fontSize(20);
    write(sheet.title, left, 46, navy);
    doc.font(bold).fontSize(11);
    right(sheet.rows.length.toLocaleString("th-TH") + " รายการ", 54);
    doc.rect(left, bottom + 8, width, 0.8).fill("#CDDCEB");
    doc.font(normal).fontSize(9.5);
    write("Beagle Classroom    /    " + sheet.title, left, bottom + 16, muted);
    right("หน้า " + page, bottom + 16);
    y = 81;
  }
  function context(entries: string[], highlight: boolean) {
    doc.font(highlight ? bold : normal).fontSize(10.5);
    const groups: string[] = [];
    for (const entry of entries) {
      const combined = groups.at(-1) + "     |     " + entry;
      if (groups.length && doc.widthOfString(combined) <= width - 24) {
        groups[groups.length - 1] = combined;
      } else {
        groups.push(entry);
      }
    }
    if (highlight) {
      doc.rect(left, y, width, 5).fill("#EBF4FF");
      y += 5;
    }
    for (const entry of groups) {
      const parts = lines(doc, entry, width - 24);
      for (const part of parts) {
        if (y + step > bottom) {
          heading();
          doc.font(highlight ? bold : normal).fontSize(10.5);
        }
        if (highlight) doc.rect(left, y, width, step + 5).fill("#EBF4FF");
        write(
          part,
          left + (highlight ? 10 : 0),
          y + 0.5,
          highlight ? navy : muted
        );
        y += step;
      }
    }
    y += highlight ? 14 : 8;
  }

  function band(
    cells: string[][],
    count: number,
    background: string,
    header = false
  ) {
    const height = count * step + 2 * pad;
    doc.rect(left, y, width, height).fill(background);
    doc.font(header ? bold : normal).fontSize(10);
    let x = left;
    cells.forEach((parts, i) => {
      parts.forEach((part, n) =>
        write(part, x + pad, y + pad + n * step, header ? "#FFFFFF" : ink)
      );
      x += widths[i];
    });
    y += height;
    doc.rect(left, y - 0.5, width, 0.5).fill("#DCE6F1");
  }
  heading();
  context(sheet.filters, false);
  context(sheet.summary, true);
  doc.font(bold).fontSize(10);
  const keys = sheet.headers.map((s, i) => lines(doc, s, widths[i] - 2 * pad));
  const headerLines = Math.max(...keys.map((col) => col.length));
  const headerHeight = headerLines * step + 2 * pad;
  const tableHeader = () => band(keys, headerLines, navy, true);
  if (y + headerHeight + 2 * step + 2 * pad > bottom) heading();
  tableHeader();
  if (!sheet.rows.length) {
    doc.font(normal).fontSize(11);
    write("ไม่พบรายการตามเงื่อนไขที่เลือก", left + pad, y + 10, muted);
  }
  sheet.rows.forEach((row, index) => {
    doc.font(normal).fontSize(10);
    const cells = row.map((value, i) =>
      lines(doc, String(value ?? "—"), widths[i] - 2 * pad)
    );
    const count = Math.max(1, ...cells.map((col) => col.length));
    // Keep normal records intact. A single very long row can span pages.
    if (y + count * step + 2 * pad > bottom && y > 81 + headerHeight) {
      heading();
      tableHeader();
    }
    let start = 0;
    while (start < count) {
      const fit = Math.min(
        count - start,
        Math.floor((bottom - y - 2 * pad) / step)
      );
      if (fit > 0) {
        band(
          cells.map((col) => col.slice(start, start + fit)),
          fit,
          index % 2 ? "#F2F6FC" : "#FFFFFF"
        );
        start += fit;
      }
      if (start < count) {
        heading();
        tableHeader();
      }
    }
  });
}

export async function dashboardPdf(
  sheet: ExportSheet,
  now: Date
): Promise<Buffer> {
  const doc = new PDFDocument({
    size: "A4",
    layout: "landscape",
    margin: 0,
    font: normal,
    info: { Title: sheet.title, Author: "Beagle Classroom", CreationDate: now },
  });
  const chunks: Buffer[] = [];
  let length = 0;
  return new Promise((resolve, reject) => {
    doc.on("data", (chunk: Buffer) => {
      length += chunk.length;
      if (length <= MAX_EXPORT_BYTES) chunks.push(chunk);
    });
    doc.once("error", reject);
    doc.once("end", () =>
      length > MAX_EXPORT_BYTES
        ? reject(new ExportLimit())
        : resolve(Buffer.concat(chunks))
    );
    try {
      draw(doc, sheet, now);
      doc.end();
    } catch (error) {
      doc.destroy();
      reject(error);
    }
  });
}
