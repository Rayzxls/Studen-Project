"use client";

import { useEffect, useState } from "react";
import { FileText, Sheet, LoaderCircle, RefreshCw } from "lucide-react";

type Format = "pdf" | "csv";
type Props = {
  kind: "school" | "audit" | "teacher";
  query: string;
  version: string;
};
const messages: Record<number, string> = {
  400: "ตัวกรองไม่ถูกต้อง กรุณาเลือกใหม่",
  401: "เซสชันหมดอายุ กรุณาเข้าสู่ระบบอีกครั้ง",
  403: "บัญชีนี้ไม่มีสิทธิ์ส่งออกรายงานนี้แล้ว",
  404: "ไม่พบรายวิชานี้หรือไม่มีสิทธิ์เข้าถึง",
  409: "ข้อมูลเปลี่ยนระหว่างเปิดหน้านี้ กรุณาโหลดข้อมูลล่าสุดก่อนส่งออก",
  413: "รายงานใหญ่เกินไป กรุณากรองให้แคบลงแล้วลองใหม่",
};

export function ExportButtons(props: Props) {
  return <Download key={props.query + props.version} {...props} />;
}

function Download({ kind, query, version }: Props) {
  const [sending, setSending] = useState<Format | null>(null);
  const [reloading, setReloading] = useState(false);
  const [error, setError] = useState(0);
  useEffect(() => {
    if (!reloading) return;
    // An admin export creates an event in the very data being viewed. Keep
    // the URL (including page and filters) and reload after the browser has
    // dispatched the blob download. A client refresh can be cancelled by it.
    const timer = window.setTimeout(() => window.location.reload(), 250);
    return () => window.clearTimeout(timer);
  }, [reloading]);
  async function download(format: Format) {
    setSending(format);
    setError(0);
    try {
      const response = await fetch(
        "/api/dashboard/export?kind=" + kind + "&format=" + format,
        {
          method: "POST",
          body: query,
          redirect: "manual",
          headers: { "X-Report-Version": version },
        }
      );
      if (!response.ok) {
        setError(
          response.type === "opaqueredirect" ? 401 : response.status || 500
        );
        return;
      }
      const filename = /filename="([\w.-]+)"/.exec(
        response.headers.get("Content-Disposition") ?? ""
      )?.[1];
      if (!filename?.endsWith("." + format)) {
        setError(500);
        return;
      }
      const url = URL.createObjectURL(await response.blob());
      const a = document.createElement("a");
      a.href = url;
      a.download = filename;
      a.target = "_blank";
      a.rel = "noopener";
      document.body.appendChild(a);
      a.click();
      a.remove();
      window.setTimeout(() => URL.revokeObjectURL(url), 60_000);
      if (kind !== "teacher") setReloading(true);
    } catch {
      setError(500);
    } finally {
      setSending(null);
    }
  }
  return (
    <div className="min-w-0">
      <div
        role="group"
        aria-label="ส่งออกรายงานทุกหน้าที่ตรงตัวกรอง"
        className="flex flex-wrap items-center gap-2"
      >
        {(["pdf", "csv"] as const).map((format) => {
          const Icon =
            sending === format
              ? LoaderCircle
              : format === "pdf"
                ? FileText
                : Sheet;
          return (
            <button
              key={format}
              type="button"
              className="btn-secondary inline-flex min-h-11 items-center gap-2 text-sm disabled:opacity-60"
              onClick={() => download(format)}
              disabled={!!sending || reloading || error === 409}
            >
              <Icon
                size={17}
                aria-hidden
                className={
                  sending === format
                    ? "animate-spin motion-reduce:animate-none"
                    : ""
                }
              />
              {sending === format ? "กำลังสร้าง " : "ดาวน์โหลด "}
              {format.toUpperCase()}
            </button>
          );
        })}
      </div>
      {reloading && (
        <p role="status" className="mt-2 text-sm">
          กำลังโหลดข้อมูลล่าสุดหลังส่งออก…
        </p>
      )}
      {!!error && (
        <div role="alert" className="mt-2 max-w-lg text-sm">
          {messages[error] ?? "ส่งออกไม่สำเร็จ กรุณาลองอีกครั้ง"}
          {error === 409 && (
            <button
              type="button"
              onClick={() => window.location.reload()}
              className="inline-flex min-h-11 items-center gap-1 px-2 underline"
            >
              <RefreshCw size={15} aria-hidden />
              โหลดข้อมูลล่าสุด
            </button>
          )}
        </div>
      )}
    </div>
  );
}
