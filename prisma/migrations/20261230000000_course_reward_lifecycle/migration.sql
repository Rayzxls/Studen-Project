-- Only request lifecycle. Keep legacy statuses, snapshots and timestamps as-is.
BEGIN;
SET LOCAL lock_timeout='3s';
ALTER TYPE "CourseRewardClaimStatus" ADD VALUE 'APPROVED';
ALTER TYPE "CourseRewardClaimStatus" ADD VALUE 'CANCELLED';
ALTER TYPE "CourseRewardClaimStatus" ADD VALUE 'REPLACED';

ALTER TABLE "CourseRewardClaim"
  ADD COLUMN "replacesClaimId" text UNIQUE REFERENCES "CourseRewardClaim"(id) ON DELETE RESTRICT,
  ADD COLUMN "rowVersion" integer NOT NULL DEFAULT 0 CHECK ("rowVersion">=0);
-- Legacy SUPERSEDED is a synthetic skipped tier, not a student replacement.
ALTER TABLE "CourseRewardClaim" DROP CONSTRAINT "CourseRewardClaim_status_shape",
  ADD CONSTRAINT "reward_state_shape" CHECK (
    (status::text='SUPERSEDED' AND basis='PERCENT_V1' AND "requestedAt" IS NULL
     AND "resolvedAt" IS NOT NULL AND "resolvedByUserId" IS NULL
     AND "resolutionReason" IS NULL AND "supersededByClaimId" IS NOT NULL)
    OR ("requestedAt" IS NOT NULL AND "supersededByClaimId" IS NULL AND (
      (status::text IN ('PENDING','APPROVED') AND "resolvedAt" IS NULL
       AND "resolvedByUserId" IS NULL AND "resolutionReason" IS NULL)
      OR (status::text IN ('FULFILLED','REJECTED','CANCELLED','REPLACED')
       AND "resolvedAt" IS NOT NULL AND "resolvedByUserId" IS NOT NULL
       AND (status::text<>'REJECTED' OR length(btrim(coalesce("resolutionReason",'')))>=5))
    ))
  );
-- Enrollment already has UNIQUE(studentId, courseOfferingId).
CREATE UNIQUE INDEX "reward_one_open" ON "CourseRewardClaim" ("enrollmentId") WHERE "resolvedAt" IS NULL;
CREATE UNIQUE INDEX IF NOT EXISTS "reward_deliver_once" ON "CourseRewardClaim" ("enrollmentId","tierId") WHERE status='FULFILLED';
DROP INDEX "CourseRewardClaim_one_pending_per_enrollment";


-- Immutable observations of new writes; no invented rows for existing history.
CREATE TABLE "CourseRewardEvent" (
  "commandId" text PRIMARY KEY, action text NOT NULL, "requestKey" text NOT NULL,
  "claimId" text NOT NULL REFERENCES "CourseRewardClaim"(id) ON DELETE RESTRICT,
  "rowVersion" integer NOT NULL,
  "actorId" text NOT NULL REFERENCES "User"(id) ON DELETE RESTRICT,
  "fromStatus" text, "toStatus" text NOT NULL,
  earned integer NOT NULL, possible integer NOT NULL,
  eligible boolean NOT NULL,
  reason text, "internalNote" text,
  "createdAt" timestamptz NOT NULL DEFAULT clock_timestamp(),
  UNIQUE ("claimId","rowVersion"),
  CHECK (earned BETWEEN 0 AND possible)
);
-- Also supports changes of eligibility without a change in the claim state.
CREATE TABLE "CourseRewardNotice" (
  "claimId" text NOT NULL REFERENCES "CourseRewardClaim"(id) ON DELETE RESTRICT,
  "eventKey" text NOT NULL CHECK (length(btrim("eventKey"))>0),
  "recipientId" text NOT NULL REFERENCES "User"(id) ON DELETE RESTRICT,
  kind text NOT NULL CHECK (kind IN ('REQUEST','REPLACE','CANCEL','REVIEW','ELIGIBILITY','APPROVE','WITHDRAW','REJECT','DELIVER')),
  "notificationId" text UNIQUE REFERENCES "Notification"(id) ON DELETE SET NULL,
  "pushState" text NOT NULL DEFAULT 'WAITING' CHECK ("pushState" IN ('WAITING','SENDING','SENT','SKIPPED','FAILED')),
  "nextAttemptAt" timestamptz NOT NULL DEFAULT now(),
  "createdAt" timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY ("claimId","eventKey","recipientId")
);
CREATE INDEX reward_notice_due ON "CourseRewardNotice" ("nextAttemptAt") WHERE "pushState" IN ('WAITING','FAILED','SENDING');


CREATE FUNCTION reward25_guard() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 IF NEW."rowVersion"<>OLD."rowVersion"+1 OR
  (to_jsonb(NEW)-ARRAY['status','rowVersion','resolvedAt','resolvedByUserId','resolutionReason','updatedAt'])
  IS DISTINCT FROM (to_jsonb(OLD)-ARRAY['status','rowVersion','resolvedAt','resolvedByUserId','resolutionReason','updatedAt'])
 THEN RAISE EXCEPTION 'stale version or changed snapshot'; END IF;
 IF NOT ((OLD.status::text='PENDING' AND NEW.status::text IN ('APPROVED','CANCELLED','REJECTED','REPLACED'))
      OR (OLD.status::text='APPROVED' AND NEW.status::text IN ('FULFILLED','PENDING')))
 THEN RAISE EXCEPTION 'invalid reward transition'; END IF;
 RETURN NEW;
END $$;
CREATE TRIGGER reward_z25_transition BEFORE UPDATE ON "CourseRewardClaim"
 FOR EACH ROW EXECUTE FUNCTION reward25_guard();
CREATE FUNCTION reward25_evidence() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 IF NEW.status::text='REPLACED' AND NOT EXISTS (
  SELECT FROM "CourseRewardClaim" c WHERE c."replacesClaimId"=NEW.id
   AND c."enrollmentId"=NEW."enrollmentId" AND c."tierId"<>NEW."tierId"
 ) THEN RAISE EXCEPTION 'replacement missing'; END IF;
 IF NOT EXISTS (SELECT FROM "CourseRewardEvent" e WHERE e."claimId"=NEW.id
   AND e."rowVersion"=NEW."rowVersion" AND e."toStatus"=NEW.status::text)
 THEN RAISE EXCEPTION 'missing reward event'; END IF;
 RETURN NULL;
END $$;
CREATE CONSTRAINT TRIGGER reward25_pair AFTER INSERT OR UPDATE ON "CourseRewardClaim"
 DEFERRABLE INITIALLY DEFERRED FOR EACH ROW WHEN (NEW."rowVersion">0) EXECUTE FUNCTION reward25_evidence();
CREATE TRIGGER reward25_freeze BEFORE UPDATE OR DELETE ON "CourseRewardEvent"
 FOR EACH ROW EXECUTE FUNCTION reward24_guard();
COMMIT;
