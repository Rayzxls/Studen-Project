-- Image-only expansion. Null represents the default, including every pre-existing claim.
BEGIN;
SET LOCAL lock_timeout='3s';
ALTER TYPE "FileOwnerType" ADD VALUE 'COURSE_REWARD_TIER';
ALTER TABLE "CourseRewardTier" ADD COLUMN "imageId" text REFERENCES "FileAttachment"(id) ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "CourseRewardTierRevision" ADD COLUMN "imageId" text REFERENCES "FileAttachment"(id) ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "CourseRewardClaim" ADD COLUMN "snapshotImageId" text REFERENCES "FileAttachment"(id) ON DELETE RESTRICT ON UPDATE CASCADE;
CREATE INDEX "CourseRewardClaim_snapshotImageId_idx" ON "CourseRewardClaim" ("snapshotImageId");
CREATE FUNCTION reward_image_snapshot_guard() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NEW."snapshotImageId" IS DISTINCT FROM OLD."snapshotImageId" THEN
    RAISE EXCEPTION 'immutable reward image snapshot';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER reward_image_snapshot BEFORE UPDATE OF "snapshotImageId" ON "CourseRewardClaim"
  FOR EACH ROW EXECUTE FUNCTION reward_image_snapshot_guard();
COMMIT;
