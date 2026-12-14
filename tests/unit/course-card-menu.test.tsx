import { fireEvent, render, screen } from "@testing-library/react";
import { expect, it, vi } from "vitest";
import {
  StudentCourseCardMenu,
  TeacherCourseCardMenu,
} from "@/components/course/course-card-menu";

vi.mock("next/navigation", () => ({ useRouter: () => ({}) }));
vi.mock("@/app/student/courses/[id]/overview/actions", () => ({
  leaveCourseAction: vi.fn(),
}));
vi.mock("@/app/teacher/courses/[id]/settings/actions", () => ({
  archiveCourseAction: vi.fn(),
}));

const course = { courseId: "course-23", courseName: "การจัดการระบบ" };

function openMenu() {
  fireEvent.click(screen.getByRole("button", { name: "เมนูรายวิชา" }));
  return screen.getAllByRole("menuitem");
}

it("links the teacher directly to the selected course editor above archive", () => {
  render(<TeacherCourseCardMenu {...course} />);
  const [edit, archive] = openMenu();
  expect(edit).toHaveAccessibleName("แก้ไขรายวิชา");
  expect(edit).toHaveAttribute(
    "href",
    "/teacher/courses/course-23/settings?edit=1#course-details"
  );
  expect(archive).toHaveAccessibleName("ยกเลิกวิชา");
});

it("keeps teacher archive behind a separate confirmation dialog", () => {
  const { container } = render(<TeacherCourseCardMenu {...course} />);
  const dialog = container.querySelector("dialog")!;
  dialog.showModal = vi.fn();
  openMenu();
  fireEvent.click(screen.getByRole("menuitem", { name: "ยกเลิกวิชา" }));
  expect(dialog.showModal).toHaveBeenCalledOnce();
  expect(dialog).toHaveTextContent("ยืนยันยกเลิกวิชา");
});

it("only offers leave to students", () => {
  render(<StudentCourseCardMenu {...course} />);
  const items = openMenu();
  expect(items).toHaveLength(1);
  expect(items[0]).toHaveAccessibleName("ออกจากวิชา");
});
