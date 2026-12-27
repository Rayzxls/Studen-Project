-- Disposable PostgreSQL only; run after docs/course-rewards/fixtures.sql and
-- all migrations. The runner supplies the checked temporary data directory.
BEGIN ISOLATION LEVEL SERIALIZABLE;
DO $$
BEGIN
  IF current_user <> 'reward22' OR inet_server_addr() IS DISTINCT FROM '127.0.0.1'::inet
     OR current_setting('data_directory') IS DISTINCT FROM current_setting('qa.reward_directory',true)
     OR (SELECT count(*) FROM "User") <> 2
     OR NOT EXISTS (SELECT FROM "User" WHERE id='s' AND identifier='student' AND "passwordHash"='fixture') THEN
    RAISE EXCEPTION 'isolated reward fixture required';
  END IF;
END $$;

INSERT INTO "User"(id,role,identifier,"passwordHash","updatedAt")
VALUES ('peer','STUDENT','qa-peer','fixture',now());
INSERT INTO "Student"("userId","firstName","lastName") VALUES ('peer','Peer','QA');
INSERT INTO "Enrollment"(id,"studentId","courseOfferingId") VALUES ('peer-e','peer','l'); -- dependency-gate-allow(student-id-symbol-review): internal Enrollment FK to User.id
INSERT INTO "CourseRewardClaim"(id,"tierId","enrollmentId","snapshotTierTitle","snapshotTierRequiredScore",
  "snapshotTierVersion","snapshotScorePercent","snapshotEarnedScore","snapshotPublishedFullScore",
  "requestedAt","updatedAt",basis,"rowVersion")
VALUES ('peer-p','old','peer-e','gold',80,1,80,48,60,now(),now(),'PERCENT_V1',0);
UPDATE "CourseOffering" SET "archivedAt"=NULL WHERE id='a';
INSERT INTO "CourseRewardLegacyFloor"("claimId","pointsFloor","reviewerId",reason)
VALUES ('h',50,'t','verified fixture');
UPDATE "CourseOffering" SET "archivedAt"=now() WHERE id='a';
UPDATE "CourseRewardClaim" SET status='APPROVED',"rowVersion"=1 WHERE id IN ('p','peer-p');
INSERT INTO "CourseRewardEvent"("commandId",action,"requestKey","claimId","rowVersion","actorId",
  "fromStatus","toStatus",earned,possible,eligible)
SELECT id,'APPROVED',id,id,1,'t','PENDING','APPROVED',48,60,true
FROM "CourseRewardClaim" WHERE id IN ('p','peer-p');
SET CONSTRAINTS ALL IMMEDIATE;
INSERT INTO "CourseRewardWatch"("claimId",qualified) VALUES ('p',true),('peer-p',true);
INSERT INTO "Notification"(id,"recipientId",kind,"sourceEntityType","sourceEntityId","payloadJson")
VALUES ('bell-s','s','COURSE_REWARD','COURSE_REWARD_CLAIM','p','{}'),
       ('bell-t','t','COURSE_REWARD','COURSE_REWARD_CLAIM','p','{}'),
       ('bell-peer','t','COURSE_REWARD','COURSE_REWARD_CLAIM','peer-p','{}');
INSERT INTO "CourseRewardNotice"("claimId","eventKey","recipientId",kind,"notificationId")
VALUES ('p','p','s','APPROVE','bell-s'),('p','entered','t','REQUEST','bell-t'),
       ('peer-p','peer','t','REQUEST','bell-peer');
DO $$
BEGIN
  BEGIN
    DELETE FROM "CourseRewardEvent" WHERE "claimId"='p';
    RAISE EXCEPTION 'active event deletion allowed';
  EXCEPTION WHEN raise_exception THEN
    IF SQLERRM <> 'immutable reward evidence' THEN RAISE; END IF;
  END;
  BEGIN
    UPDATE "CourseRewardClaim" SET basis='POINTS_V2' WHERE id='p';
    RAISE EXCEPTION 'snapshot mutation allowed';
  EXCEPTION WHEN raise_exception THEN
    IF SQLERRM <> 'immutable reward evidence' THEN RAISE; END IF;
  END;
  UPDATE "User" SET "accountStatus"='DELETION_PENDING',"isActive"=false WHERE id='s';
  BEGIN
    DELETE FROM "CourseRewardLegacyFloor" WHERE "claimId"='h';
    RAISE EXCEPTION 'pending floor deletion allowed';
  EXCEPTION WHEN raise_exception THEN
    IF SQLERRM <> 'immutable reward evidence' THEN RAISE; END IF;
  END;
  UPDATE "Student" SET anonymized=true WHERE "userId"='s';
  IF (SELECT count(*) FROM "CourseRewardClaim") <> 5 THEN RAISE EXCEPTION 'partial flag erased history'; END IF;
  UPDATE "Student" SET anonymized=false WHERE "userId"='s';
  UPDATE "User" SET "accountStatus"='ANONYMIZED',"anonymizedAt"=now() WHERE id='s';
  UPDATE "Student" SET anonymized=true WHERE "userId"='s';
  IF (SELECT count(*) FROM "CourseRewardClaim") <> 1
     OR NOT EXISTS (SELECT FROM "CourseRewardClaim" WHERE id='peer-p')
     OR EXISTS (SELECT FROM "CourseRewardLegacyFloor")
     OR EXISTS (SELECT FROM "RewardLedgerEntry")
     OR (SELECT count(*) FROM "CourseRewardEvent" WHERE "claimId"='peer-p') <> 1
     OR (SELECT count(*) FROM "CourseRewardWatch" WHERE "claimId"='peer-p') <> 1
     OR (SELECT count(*) FROM "CourseRewardNotice" WHERE "claimId"='peer-p') <> 1
     OR (SELECT count(*) FROM "Notification") <> 1
     OR NOT EXISTS (SELECT FROM "Notification" WHERE id='bell-peer')
     OR (SELECT count(*) FROM "ScoreEntry") <> 3
     OR (SELECT count(*) FROM "GradeResult") <> 1
     OR (SELECT count(*) FROM "CourseRewardTier") <> 4 THEN
    RAISE EXCEPTION 'incomplete or overbroad erasure';
  END IF;
END $$;
ROLLBACK;
