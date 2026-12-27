// @vitest-environment node
// Opt-in only: the reward rehearsal's disposable PostgreSQL and a fresh Chrome
// profile. No saved credentials, personal browser, or other course is used.
import { once } from "node:events";
import { readFileSync, realpathSync } from "node:fs";
import { createServer } from "node:http";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { basename, dirname } from "node:path";
import type { BrowserContext } from "@playwright/test";
import { it, vi } from "vitest";
import webpush from "web-push";
import { assertIsolatedTestDatabase } from "@/tests/helpers/database-safety";
import { deliverRewardNotices } from "@/lib/reward/notice-delivery";

function check(ok: unknown): asserts ok {
  if (!ok) throw new Error("reward_live_check_failed");
}

async function bounded<T>(work: Promise<T>, ms: number) {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([
      work,
      new Promise<never>((_, reject) => {
        timer = setTimeout(() => reject(new Error("timeout")), ms);
      }),
    ]);
  } finally {
    clearTimeout(timer);
  }
}

async function isolatedDb() {
  assertIsolatedTestDatabase();
  const raw = process.env.DATABASE_URL;
  check(
    raw &&
      raw === process.env.QA_DATABASE_URL &&
      /^postgresql:\/\/reward22:[a-f0-9]{60}@127\.0\.0\.1:\d{5}\/postgres\?sslmode=disable$/.test(
        raw
      )
  );
  const port = Number(new URL(raw).port);
  check(port >= 24000 && port < 36000);
  const { db } = await import("@/lib/db/client");
  const [info] = await db.$queryRaw<
    { owner: string; local: boolean; port: number; dir: string }[]
  >`SELECT current_user::text AS owner, inet_server_addr()='127.0.0.1'::inet AS local,
      inet_server_port() AS port, current_setting('data_directory') AS dir`;
  const dir = realpathSync(info.dir);
  check(
    info.owner === "reward22" &&
      info.local &&
      info.port === port &&
      basename(dir) === "data" &&
      /^beagle-reward22-[A-Za-z0-9_-]+$/.test(basename(dirname(dir))) &&
      dirname(dirname(dir)) === realpathSync(tmpdir())
  );
  return db;
}

async function approveFixture(db: Awaited<ReturnType<typeof isolatedDb>>) {
  const { setupTestCourse, enrollStudent } = await import("./_fixtures");
  const {
    createCourseRewardTier,
    claimHighestEligibleCourseReward,
    resolveCourseRewardClaim,
  } = await import("@/lib/reward/course-milestones");
  const { teacherUserId, studentUserId, courseOfferingId } =
    await setupTestCourse();
  const enrollment = await enrollStudent(courseOfferingId, studentUserId);
  const teacher = { actorUserId: teacherUserId };
  await createCourseRewardTier({
    courseOfferingId,
    title: "QA only",
    requiredScore: 60,
    ctx: teacher,
  });
  await db.scoreItem.create({
    data: {
      courseOfferingId,
      name: "QA",
      publishedAt: new Date(),
      fullScore: 100,
      entries: {
        create: {
          enrollmentId: enrollment.id,
          value: 80,
          markedById: teacherUserId,
        },
      },
    },
  });
  const claim = await claimHighestEligibleCourseReward({
    enrollmentId: enrollment.id,
    ctx: { actorUserId: studentUserId },
  });
  await resolveCourseRewardClaim({
    claimId: claim.id,
    expectedVersion: claim.rowVersion,
    outcome: "APPROVED",
    ctx: teacher,
  });
  return { teacherUserId, studentUserId, courseOfferingId, claimId: claim.id };
}

it.runIf(
  process.env.BEAGLE_REWARD_FIXTURES === "1" &&
    process.env.BEAGLE_REWARD_PUSH_QA === "1"
)(
  "delivers one approval only to the temporary QA Chrome subscription",
  async () => {
    let stage = "isolated database";
    let context: BrowserContext | undefined;
    let cleanupSubscription: (() => Promise<unknown>) | undefined;
    const assets = new Map(
      ["/sw.js", "/icons/icon-192.png", "/icons/badge-96.png"].map((path) => [
        path,
        readFileSync("public" + path),
      ])
    );
    const server = createServer((req, res) => {
      const path = req.url ?? "/";
      const file = assets.get(path);
      if (file) {
        res.setHeader(
          "Content-Type",
          path === "/sw.js" ? "application/javascript" : "image/png"
        );
        return res.end(file);
      }
      res.setHeader("Content-Type", "text/html");
      res.end(
        "<meta charset=utf-8><title>Beagle Classroom reward QA</title><main style='font:22px system-ui;margin:10%'>Beagle Classroom · QA 2.6<br>ทดสอบการแจ้งเตือนรางวัลด้วยข้อมูลจำลอง หน้าต่างนี้จะปิดเอง</main>"
      );
    });
    try {
      const db = await isolatedDb();
      const keys = webpush.generateVAPIDKeys();
      vi.stubEnv("VAPID_SUBJECT", "mailto:qa@example.org");
      vi.stubEnv("NEXT_PUBLIC_VAPID_PUBLIC_KEY", keys.publicKey);
      vi.stubEnv("VAPID_PRIVATE_KEY", keys.privateKey);
      vi.stubEnv("COURSE_REWARD_MILESTONES_ENABLED", "1");
      vi.stubEnv("COURSE_REWARD_MILESTONES_MUTATIONS_ENABLED", "1");
      const { sendPushToUsers } = await import("@/lib/notification/push");
      stage = "fixture approval";
      const { teacherUserId, studentUserId, courseOfferingId, claimId } =
        await approveFixture(db);
      const scope = { userId: { in: [teacherUserId, studentUserId] } };
      check((await db.webPushSubscription.count({ where: scope })) === 0);
      stage = "local Chrome startup";
      server.listen(0, "127.0.0.1");
      await once(server, "listening");
      const addr = server.address();
      check(addr && typeof addr !== "string");
      const origin = "http://127.0.0.1:" + addr.port;
      const { chromium } = createRequire(import.meta.url)(
        "@playwright/test"
      ) as typeof import("@playwright/test");
      context = await chromium.launchPersistentContext("", {
        channel: "chrome",
        // Desktop Chrome registers with FCM; headless mode may never subscribe.
        headless: false,
        viewport: { width: 800, height: 420 },
        timeout: 8500,
        ignoreDefaultArgs: [
          "--disable-background-networking",
          "--disable-component-update",
        ],
      });
      await context.grantPermissions(["notifications"], { origin });
      const page = context.pages()[0] ?? (await context.newPage());
      await page.goto(origin, { timeout: 3500 });
      stage = "FCM registration";
      const sub = await bounded(
        page.evaluate(
          async (publicBytes) => {
            await navigator.serviceWorker.register("/sw.js");
            const { pushManager } = await navigator.serviceWorker.ready;
            if (await pushManager.getSubscription())
              throw new Error("profile_not_fresh");
            return (
              await pushManager.subscribe({
                userVisibleOnly: true,
                applicationServerKey: new Uint8Array(publicBytes),
              })
            ).toJSON();
          },
          [...Buffer.from(keys.publicKey, "base64url")]
        ),
        42000
      );
      check(
        sub.endpoint &&
          new URL(sub.endpoint).origin === "https://fcm.googleapis.com" &&
          sub.keys?.auth &&
          sub.keys.p256dh
      );
      stage = "QA subscription binding";
      const { id } = await db.webPushSubscription.create({
        data: {
          userId: studentUserId,
          endpoint: sub.endpoint,
          auth: sub.keys.auth,
          p256dh: sub.keys.p256dh,
        },
        select: { id: true },
      });
      cleanupSubscription = () =>
        db.webPushSubscription.deleteMany({
          where: { id, userId: studentUserId },
        });
      stage = "listening for Chrome receipt";
      // Observe the actual PushEvent without replacing the shipped listener.
      const worker = context.serviceWorkers()[0];
      check(worker);
      const received = worker
        .evaluate(
          () =>
            new Promise<{
              title: string;
              body: string;
              url: string;
              tag: string;
            }>((resolve) => {
              self.addEventListener(
                "push",
                (event) => {
                  const data = (
                    event as unknown as {
                      data: {
                        json: () => {
                          title: string;
                          body: string;
                          url: string;
                          tag: string;
                        };
                      };
                    }
                  ).data;
                  resolve(data.json());
                },
                { once: true }
              );
            })
        )
        .catch(() => null);
      stage = "FCM acceptance";
      let calls = 0;
      let accepted = false;
      const url = "/student/courses/" + courseOfferingId + "/rewards";
      const send: typeof sendPushToUsers = async (ids, msg) => {
        check(++calls === 1 && ids.length === 1 && ids[0] === studentUserId);
        const subscriptions = await db.webPushSubscription.findMany({
          where: scope,
        });
        const one = subscriptions[0];
        check(
          subscriptions.length === 1 &&
            one.id === id &&
            one.userId === studentUserId &&
            one.endpoint === sub.endpoint &&
            one.auth === sub.keys?.auth &&
            one.p256dh === sub.keys?.p256dh
        );
        const bell = await db.notification.findFirstOrThrow({
          where: {
            recipientId: studentUserId,
            courseOfferingId,
            sourceEntityId: claimId,
            kind: "COURSE_REWARD",
          },
        });
        check(
          msg.title === "Beagle Classroom" &&
            msg.body === "มีการอัปเดตคำขอรับรางวัล" &&
            msg.url === url &&
            msg.tag === "reward-" + bell.id &&
            Object.keys(msg).length === 4
        );
        const result = await sendPushToUsers(ids, msg);
        accepted =
          result.configured &&
          result.sent === 1 &&
          result.removed === 0 &&
          result.failed === 0;
        return result;
      };
      await bounded(deliverRewardNotices(db, send, courseOfferingId), 10000);
      check(accepted);
      stage = "bell and deduplication";
      check(
        (await deliverRewardNotices(db, send, courseOfferingId)) === 0 &&
          calls === 1
      );
      const bells = await db.notification.findMany({
        where: { courseOfferingId, recipientId: studentUserId },
      });
      check(bells.length === 1 && bells[0].sourceEntityId === claimId);
      console.log(
        "Reward QA: FCM accepted one push; one student bell; repeat dispatch sent none."
      );
      stage = "Chrome receipt";
      const tag = "reward-" + bells[0].id;
      const actual = await bounded(received, 19000);
      check(
        actual?.title === "Beagle Classroom" &&
          actual.body === "มีการอัปเดตคำขอรับรางวัล" &&
          actual.url === url &&
          actual.tag === tag
      );
      console.log(
        "Reward QA: Chrome service worker receipt verified (title, body, URL, tag)."
      );
      stage = "notification registration";
      const visible = await page
        .waitForFunction(
          async ({ tag, url }) => {
            const registration = await navigator.serviceWorker.ready;
            const list = await registration.getNotifications({ tag });
            const first = list[0];
            return (
              list.length === 1 &&
              first.title === "Beagle Classroom" &&
              first.body === "มีการอัปเดตคำขอรับรางวัล" &&
              first.tag === tag &&
              first.data?.url === url
            );
          },
          { tag, url },
          { timeout: 4000, polling: 50 }
        )
        .then(
          () => true,
          () => false
        );
      console.log(
        "Chrome registration reported matching notification:",
        visible
      );
    } catch {
      // Never echo endpoint-bearing Playwright, Prisma or network errors.
      throw new Error("Reward push QA failed during " + stage);
    } finally {
      const page = context?.pages()[0];
      if (page)
        await bounded(
          page.evaluate(async () => {
            const registration =
              await navigator.serviceWorker.getRegistration();
            if (!registration) return;
            for (const banner of await registration.getNotifications())
              banner.close();
            await (
              await registration.pushManager.getSubscription()
            )?.unsubscribe();
          }),
          2500
        ).catch(() => undefined);
      await context?.close().catch(() => undefined);
      server.close();
      vi.unstubAllEnvs();
      await cleanupSubscription?.().catch(() => {
        throw new Error("QA subscription cleanup failed");
      });
    }
  },
  85000
);
