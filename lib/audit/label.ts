/**
 * PURE — Thai noun-phrase labels for audit action enum literals.
 *
 * Used by:
 *   - `/admin/audit` viewer "เหตุการณ์" column (as a chip)
 *   - `lib/audit/render.renderRow` (verb in the verbose sentence)
 *   - CSV export "เหตุการณ์" column
 *
 * Phase 10A · ADR-0027.
 *
 * Adding a new audit event:
 *   1. Extend `AuditEvent` union in `lib/audit/log.ts`
 *   2. Add a corresponding entry below — keep the tone as a short Thai
 *      noun phrase (≤ 6 words). Verbs in the sentence form happen in
 *      `render.ts`; the label here is the noun (subject of the audit).
 */

import type { AuditEvent } from "./log";

const ACTION_LABEL_TH: Record<AuditEvent, string> = {
  // Auth
  LOGIN_SUCCESS: "เข้าสู่ระบบ",
  LOGIN_FAILED: "เข้าสู่ระบบไม่สำเร็จ",
  USER_LOCKED: "ล็อกบัญชีอัตโนมัติ",
  LOGOUT: "ออกจากระบบ",
  PASSWORD_RESET_BY_OTHER: "รีเซ็ตรหัสผ่านโดยผู้อื่น",
  PASSWORD_CHANGED_SELF: "เปลี่ยนรหัสผ่านด้วยตัวเอง",
  // Identity
  STUDENT_SELF_REGISTERED: "นักเรียนสมัครเอง",
  USER_CREATED_BY_ADMIN: "Admin สร้างผู้ใช้",
  USER_ANONYMIZED: "ลบข้อมูลผู้ใช้แบบนิรนาม",
  ROLE_CHANGE: "เปลี่ยนบทบาทผู้ใช้",
  CONSENT_GRANTED: "ให้ความยินยอม",
  CONSENT_WITHDRAWN: "ถอนความยินยอม",
  TEACHER_INVITE_ISSUED: "Teacher invite issued",
  TEACHER_INVITE_REPLACED: "Teacher invite replaced",
  TEACHER_INVITE_REVOKED: "Teacher invite revoked",
  TEACHER_INVITE_ACCEPTED: "Teacher invite accepted",
  AUTH_PROVIDER_LINKED: "ผูกผู้ให้บริการเข้าสู่ระบบ",
  // CSV Import
  CSV_IMPORT: "นำเข้า CSV",
  COURSE_OFFERING_CREATED: "ครูสร้างวิชาใหม่",
  COURSE_OFFERING_UPDATED: "ครูแก้ไขข้อมูลรายวิชา",
  // Class Code
  CLASS_CODE_REGENERATED: "สร้าง Class Code ใหม่",
  CLASS_CODE_DEACTIVATED: "ปิด Class Code",
  CLASS_CODE_REACTIVATED: "เปิด Class Code อีกครั้ง",
  CLASS_CODE_EXPIRY_SET: "ตั้งเวลาหมดอายุ Class Code",
  // Course Membership
  COURSE_MEMBER_JOINED: "นักเรียนเข้าห้อง",
  COURSE_MEMBER_LEFT: "นักเรียนออกจากวิชา",
  COURSE_MEMBER_REMOVED: "นำนักเรียนออกจากห้อง",
  COURSE_MEMBER_RESTORED_BY_REJOIN: "นักเรียนกลับเข้าห้องอัตโนมัติ",
  COURSE_OFFERING_ARCHIVED: "ครูยกเลิกวิชา",
  // Lesson Workspace
  LESSON_ARCHIVED: "เก็บบทเรียนเข้าคลัง",
  LESSON_DELETED: "ลบบทเรียนว่าง",
  LESSON_CONTENT_MOVED: "ย้ายเนื้อหาระหว่างบทเรียน",
  // Scoring
  SCORE_ITEM_PUBLISHED: "เผยแพร่รายการคะแนน",
  SCORE_EDIT_AFTER_PUBLISH: "แก้คะแนนหลังเผยแพร่",
  SCORE_DELETE_AFTER_PUBLISH: "ลบรายการคะแนนหลังเผยแพร่",
  QUIZ_REOPENED: "เปิดแบบทดสอบอีกครั้ง",
  QUIZ_STUDENT_EXCEPTION_GRANTED: "ให้สิทธิ์พิเศษแบบทดสอบ",
  // Reward ledger
  REWARD_POINTS_AWARDED: "ให้แต้มรางวัล",
  REWARD_ENTRY_REVERSED: "หักกลับรายการแต้ม",
  COURSE_REWARD_TIER_CREATED: "สร้างเกณฑ์รางวัลวิชา",
  COURSE_REWARD_TIER_UPDATED: "แก้ไขเกณฑ์รางวัลวิชา",
  COURSE_REWARD_TIER_ARCHIVED: "เก็บเกณฑ์รางวัลวิชา",
  COURSE_REWARD_CLAIM_REQUESTED: "นักเรียนขอรับรางวัลวิชา",
  COURSE_REWARD_CLAIM_APPROVED: "อนุมัติคำขอรับรางวัลวิชา",
  COURSE_REWARD_CLAIM_WITHDRAWN: "ถอนอนุมัติคำขอรับรางวัลวิชา",
  COURSE_REWARD_CLAIM_CANCELLED: "ยกเลิกคำขอรับรางวัลวิชา",
  COURSE_REWARD_CLAIM_REPLACED: "เปลี่ยนคำขอรับรางวัลวิชา",
  COURSE_REWARD_CLAIM_EXCEPTION: "ส่งมอบรางวัลกรณีพิเศษ",
  COURSE_REWARD_CLAIM_FULFILLED: "ส่งมอบรางวัลวิชาแล้ว",
  COURSE_REWARD_CLAIM_REJECTED: "ปฏิเสธคำขอรางวัลวิชา",
  // Attendance
  ATTENDANCE_BACK_EDIT: "แก้การเข้าเรียนย้อนหลัง",
  SESSION_CANCELLED: "ยกเลิกคาบเรียน",
  // Assignment + Submission
  ASSIGNMENT_UPDATED: "ยกเลิกการนับคะแนนของการบ้าน",
  SUBMISSION_RETURNED: "ส่งงานกลับให้นักเรียนแก้",
  SUBMISSION_WITHDRAWN: "นักเรียนยกเลิกการส่งงาน",
  SUBMISSION_VERSION_HIDDEN: "นักเรียนซ่อนการส่งครั้งก่อนจากรายการตัวเอง",
  // Profile (Phase 13)
  DISPLAY_NAME_CHANGED: "เปลี่ยนชื่อที่แสดง",
  PROFILE_IMAGE_CHANGED: "เปลี่ยนรูปโปรไฟล์",
  PROFILE_IMAGE_DELETED: "ลบรูปโปรไฟล์ของตัวเอง",
  PROFILE_IMAGE_RESET_BY_ADMIN: "Admin รีเซ็ตรูปโปรไฟล์",
  // Moderation
  COMMENT_MODERATED: "ลบข้อความโดยผู้ดูแล",
  // Material + Announcement
  CONTENT_CREATED: "สร้างเนื้อหา",
  CONTENT_EDITED: "แก้ไขเนื้อหา",
  CONTENT_RESCHEDULED: "ตั้งเวลาเผยแพร่",
  CONTENT_DRAFTED: "ยกเลิกเวลาและเก็บเป็นฉบับร่าง",
  CONTENT_PUBLISHED: "เผยแพร่ทันที",
  ASSIGNMENT_CANCELLED: "ยกเลิกงาน",
  ASSIGNMENT_DELETED: "ลบงานแบบเก็บประวัติ",
  MATERIAL_DELETED: "ลบเอกสาร",
  ANNOUNCEMENT_DELETED: "ลบประกาศ",
  // Files
  FILE_UPLOADED: "อัปโหลดไฟล์",
  FILE_REJECTED: "ไฟล์ถูกปฏิเสธ",
  FILE_DELETED: "ลบไฟล์",
  FILE_INFECTED_BLOCKED: "บล็อกไฟล์ที่ติดมัลแวร์",
  // Admin (Phase 7-8)
  ADMIN_VIEW_STUDENT_DATA: "Admin เปิดดูข้อมูลนักเรียน",
  ADMIN_AUDIT_EXPORTED: "Admin ส่งออก Audit Log",
  // Phase 10
  ACADEMIC_YEAR_CREATED: "เพิ่มปีการศึกษา",
  ACADEMIC_YEAR_UPDATED: "แก้ปีการศึกษา",
  ACADEMIC_YEAR_DELETED: "ลบปีการศึกษา",
  TERM_CREATED: "เพิ่มภาคเรียน",
  TERM_UPDATED: "แก้ภาคเรียน",
  TERM_DELETED: "ลบภาคเรียน",
  CLASS_CREATED: "เพิ่มห้องเรียน",
  CLASS_UPDATED: "แก้ห้องเรียน",
  CLASS_DELETED: "ลบห้องเรียน",
  TEACHER_CREATED_SINGLE: "เพิ่มครู (รายคน)",
  PASSWORD_RESET_BY_ADMIN: "Admin รีเซ็ตรหัสผ่าน",
  ACCOUNT_SUSPENDED: "ระงับบัญชีผู้ใช้",
  ACCOUNT_REACTIVATED: "เปิดใช้งานบัญชีอีกครั้ง",
  CLASS_ANALYTICS_EXPORTED: "ส่งออกรายงานห้องเรียน",
};

/**
 * Short Thai noun phrase for an audit action — chip / column header style.
 * Unknown action → the raw enum literal (defensive — newly-added events
 * that haven't been labelled yet still render rather than breaking the
 * page; the lint of the union catches them at typecheck time).
 */
export function actionLabel(action: AuditEvent): string {
  return ACTION_LABEL_TH[action] ?? action;
}
