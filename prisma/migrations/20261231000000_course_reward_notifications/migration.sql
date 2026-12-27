BEGIN;
SET LOCAL lock_timeout='3s';
ALTER TYPE "NotificationKind" ADD VALUE 'COURSE_REWARD';
ALTER TYPE "NotifEntityType" ADD VALUE 'COURSE_REWARD_CLAIM';
ALTER TABLE "CourseRewardNotice" ADD COLUMN "pushAttempts" integer NOT NULL DEFAULT 0 CHECK ("pushAttempts" >= 0);
-- Mutable comparison cursor; claim snapshots and event history stay immutable.
CREATE TABLE "CourseRewardWatch" (
 "claimId" text PRIMARY KEY REFERENCES "CourseRewardClaim"(id) ON DELETE CASCADE,
 qualified boolean NOT NULL,
 "alternativeId" text,
 generation integer NOT NULL DEFAULT 0 CHECK (generation >= 0)
);
COMMIT;
