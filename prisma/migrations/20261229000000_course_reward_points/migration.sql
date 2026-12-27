-- Only units and entitlement evidence. Never reinterpret legacy percentages as points.
BEGIN;
SET LOCAL lock_timeout = '3s';
SET LOCAL statement_timeout = '45s';
-- Keep Prisma's target schema, including the disposable baseline schema.
SELECT pg_catalog.set_config('search_path', quote_ident(current_schema()) || ', pg_temp', true);
LOCK TABLE "CourseRewardTier", "CourseRewardTierRevision", "CourseRewardClaim"
  IN ACCESS EXCLUSIVE MODE;
DO $$
BEGIN
  IF to_regclass('"GradeReview"') IS NULL THEN RAISE EXCEPTION 'wrong baseline'; END IF;
  IF EXISTS (
    SELECT FROM "CourseRewardClaim" c JOIN "Enrollment" e ON e.id=c."enrollmentId"
    JOIN "CourseRewardTier" t ON t.id=c."tierId"
    WHERE e."courseOfferingId"<>t."courseOfferingId"
  ) THEN RAISE EXCEPTION 'cross-course legacy claim: review first'; END IF;
  IF EXISTS (
    SELECT FROM "CourseRewardClaim" c WHERE NOT EXISTS (
      SELECT FROM "CourseRewardTierRevision" r WHERE r."tierId"=c."tierId" AND r.version=c."snapshotTierVersion"
    )
  ) OR EXISTS (
    SELECT FROM "CourseRewardTier" t WHERE NOT EXISTS (
      SELECT FROM "CourseRewardTierRevision" r WHERE r."tierId"=t.id AND r.version=t.version
    )
  ) THEN RAISE EXCEPTION 'missing reward revision: review first'; END IF;
  IF EXISTS (
    SELECT FROM "CourseRewardClaim" WHERE status='FULFILLED'
    GROUP BY "enrollmentId","tierId" HAVING count(*)>1
  ) THEN RAISE EXCEPTION 'duplicate reward delivery: review first'; END IF;
END $$;

ALTER TABLE "CourseRewardTier"
  ADD COLUMN basis text NOT NULL DEFAULT 'PERCENT_V1',
  ADD CHECK (basis='PERCENT_V1' OR (basis='POINTS_V2' AND "requiredScore" BETWEEN 1 AND 100));
ALTER TABLE "CourseRewardTier" ALTER COLUMN basis DROP DEFAULT;
ALTER TABLE "CourseRewardTierRevision"
  ADD COLUMN basis text NOT NULL DEFAULT 'PERCENT_V1',
  ADD CHECK (basis='PERCENT_V1' OR (basis='POINTS_V2' AND "requiredScore" BETWEEN 1 AND 100));
ALTER TABLE "CourseRewardTierRevision" ALTER COLUMN basis DROP DEFAULT;
ALTER TABLE "CourseRewardClaim"
  ADD COLUMN basis text NOT NULL DEFAULT 'PERCENT_V1',
  ADD CHECK (basis='PERCENT_V1' OR (basis='POINTS_V2' AND "snapshotTierRequiredScore" BETWEEN 1 AND 100));
ALTER TABLE "CourseRewardClaim" ALTER COLUMN basis DROP DEFAULT;
CREATE UNIQUE INDEX "reward_active_threshold" ON "CourseRewardTier" ("courseOfferingId",basis,"requiredScore")
  WHERE "archivedAt" IS NULL;
-- This is a standalone index, not a constraint. Only its uniqueness rule changes.
DROP INDEX "CourseRewardTier_courseOfferingId_requiredScore_key";
CREATE UNIQUE INDEX "reward_deliver_once" ON "CourseRewardClaim" ("enrollmentId","tierId") WHERE status='FULFILLED';


CREATE TABLE "CourseRewardLegacyFloor" (
  "claimId" text PRIMARY KEY REFERENCES "CourseRewardClaim"(id) ON DELETE RESTRICT,
  "pointsFloor" integer NOT NULL CHECK ("pointsFloor" BETWEEN 1 AND 100),
  "reviewerId" text NOT NULL REFERENCES "User"(id) ON DELETE RESTRICT,
  reason text NOT NULL CHECK (length(btrim(reason)) BETWEEN 5 AND 500),
  "reviewedAt" timestamptz NOT NULL DEFAULT now()
);


CREATE FUNCTION reward24_review() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NOT EXISTS (
    SELECT FROM "CourseRewardClaim" c JOIN "CourseRewardTier" t ON t.id=c."tierId"
    JOIN "CourseOffering" o ON o.id=t."courseOfferingId"
    WHERE c.id=NEW."claimId" AND c.basis='PERCENT_V1' AND c.status='FULFILLED'
      AND o."teacherId"=NEW."reviewerId" AND o."archivedAt" IS NULL
  ) THEN RAISE EXCEPTION 'invalid legacy review'; END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER reward24_review_insert BEFORE INSERT ON "CourseRewardLegacyFloor"
  FOR EACH ROW EXECUTE FUNCTION reward24_review();


CREATE FUNCTION reward24_guard() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION 'immutable reward evidence';
END $$;
CREATE TRIGGER reward24_review_freeze BEFORE UPDATE OR DELETE ON "CourseRewardLegacyFloor"
  FOR EACH ROW EXECUTE FUNCTION reward24_guard();
CREATE TRIGGER reward24_freeze_unit BEFORE UPDATE OF basis,"snapshotTierRequiredScore","tierId","enrollmentId"
  ON "CourseRewardClaim" FOR EACH ROW EXECUTE FUNCTION reward24_guard();
COMMIT;
