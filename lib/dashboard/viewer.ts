import { redirect } from "next/navigation";
import { getValidSession } from "@/lib/auth/guards";
import { resolveAccountName } from "@/lib/profile/account-name";
import { db } from "@/lib/db/client";

export async function dashboardViewer() {
  const session = await getValidSession();
  if (!session) redirect("/login");
  if (session.user.role === "ADMIN") redirect("/admin/dashboard");

  const user = await db.user.findUnique({
    where: {
      id: session.user.id,
      role: session.user.role,
      isActive: true,
      accountStatus: "ACTIVE",
      deletedAt: null,
    },
    select: {
      role: true,
      identifier: true,
      profileImageId: true,
      teacher: {
        select: {
          firstName: true,
          lastName: true,
        },
      },
      student: {
        select: {
          firstName: true,
          lastName: true,
        },
      },
    },
  });
  if (!user) redirect("/login");

  const realName = user.teacher
    ? `${user.teacher.firstName} ${user.teacher.lastName}`
    : user.student
      ? `${user.student.firstName} ${user.student.lastName}`
      : null;
  const name = resolveAccountName({
    realName,
    identifier: user.identifier,
  });

  return { session, role: user.role, name, hasAvatar: !!user.profileImageId };
}
