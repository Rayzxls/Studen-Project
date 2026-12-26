BEGIN;
SET LOCAL lock_timeout='3s';
CREATE TABLE "GradeLegacyImport" (
 "courseOfferingId" text PRIMARY KEY REFERENCES "CourseOffering"(id) ON DELETE RESTRICT,
 "digest" text NOT NULL, "snapshot" jsonb NOT NULL CHECK(jsonb_typeof(snapshot)='object'),
 "createdAt" timestamptz(3) NOT NULL DEFAULT now()
);
CREATE TABLE "GradeReview" (
 "revisionId" text PRIMARY KEY REFERENCES "GradeRevision"(id) ON DELETE RESTRICT,
 "digest" text NOT NULL, "resolved" text[] NOT NULL,
 "evidenceFor" text REFERENCES "Enrollment"(id) ON DELETE RESTRICT,
 "evidence" bytea,
 CHECK (("evidenceFor" IS NULL)=(evidence IS NULL)),
 CHECK (evidence IS NULL OR (octet_length(evidence) BETWEEN 5 AND 524288 AND "evidenceFor"=ANY(resolved)))
);
ALTER TABLE "GradeRevision" DROP CONSTRAINT "GradeRevision_event_check",
 ADD CONSTRAINT "GradeRevision_event_check" CHECK(event IN ('LEGACY','CONFIGURE','RESTORE','PUBLISH','WITHDRAW','RECALCULATE','JOIN','REVIEW'));
CREATE OR REPLACE FUNCTION grade_guard() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE rev "GradeRevision"%ROWTYPE; prior "GradeRevision"%ROWTYPE; closed boolean;
BEGIN
 IF TG_OP <> 'INSERT' THEN RAISE EXCEPTION 'immutable grade history'; END IF;
 IF TG_TABLE_NAME='GradeRevision' THEN
   NEW."writeTxn" := pg_current_xact_id()::text;
   SELECT "archivedAt" IS NOT NULL INTO closed FROM "CourseOffering" WHERE id=NEW."courseOfferingId" FOR NO KEY UPDATE;
   SELECT * INTO prior FROM "GradeRevision" WHERE "courseOfferingId"=NEW."courseOfferingId" ORDER BY version DESC LIMIT 1;
   IF NEW.version<>coalesce(prior.version,0)+1 THEN RAISE EXCEPTION 'stale grade version'; END IF;
   IF NEW.event='REVIEW' THEN
     IF prior.state IS DISTINCT FROM NEW.state OR NOT EXISTS (
       SELECT FROM "CourseOffering" c JOIN "GradeLegacyImport" i ON i."courseOfferingId"=c.id
       WHERE c.id=NEW."courseOfferingId" AND c."teacherId"=NEW."actorId"
     ) OR length(trim(coalesce(NEW.reason,''))) NOT BETWEEN 5 AND 500 THEN RAISE EXCEPTION 'invalid review'; END IF;
   END IF;
   IF closed AND NEW.event NOT IN ('LEGACY','REVIEW') THEN RAISE EXCEPTION 'archived course'; END IF;
   IF NEW.event IN ('JOIN','WITHDRAW','RECALCULATE') AND prior.state IS DISTINCT FROM 'PUBLISHED' THEN RAISE EXCEPTION 'no current publication'; END IF;
   IF NEW.event IN ('CONFIGURE','RESTORE') AND NEW.state<>coalesce(prior.state,'PENDING') THEN RAISE EXCEPTION 'unexpected transition'; END IF;
   IF NEW.event='CONFIGURE' AND (prior.state='PUBLISHED' OR EXISTS(
     SELECT FROM "ScoreItem" WHERE "courseOfferingId"=NEW."courseOfferingId" AND "publishedAt" IS NOT NULL))
     AND length(trim(coalesce(NEW.reason,''))) NOT BETWEEN 5 AND 500 THEN RAISE EXCEPTION 'reason required'; END IF;
 ELSE
   SELECT * INTO STRICT rev FROM "GradeRevision" WHERE id=NEW."revisionId";
   IF rev.state<>'PUBLISHED' OR NOT EXISTS(SELECT FROM "Enrollment" WHERE id=NEW."enrollmentId" AND "courseOfferingId"=rev."courseOfferingId")
   THEN RAISE EXCEPTION 'invalid result owner or state'; END IF;
   IF rev."writeTxn" <> pg_current_xact_id()::text THEN RAISE EXCEPTION 'sealed revision'; END IF;
 END IF;
 RETURN NEW;
END $$;

CREATE FUNCTION grade_review_check() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE prev text; locked boolean;
BEGIN
 IF NEW.event<>'REVIEW' THEN RETURN NULL; END IF;
 IF NOT EXISTS(SELECT FROM "GradeReview" WHERE "revisionId"=NEW.id) THEN RAISE EXCEPTION 'missing review'; END IF;
 SELECT "archivedAt" IS NOT NULL INTO locked FROM "CourseOffering" WHERE id=NEW."courseOfferingId";
 SELECT id INTO prev FROM "GradeRevision" WHERE "courseOfferingId"=NEW."courseOfferingId" AND version=NEW.version-1;
 IF EXISTS (
  SELECT FROM "Enrollment" e
  LEFT JOIN "GradeResult" a ON a."enrollmentId"=e.id AND a."revisionId"=prev
  LEFT JOIN "GradeResult" b ON b."enrollmentId"=e.id AND b."revisionId"=NEW.id
  WHERE e."courseOfferingId"=NEW."courseOfferingId" AND (locked OR e."removedAt" IS NOT NULL)
   AND (a.grade,a.earned,a.possible,a.marks) IS DISTINCT FROM (b.grade,b.earned,b.possible,b.marks)
   AND NOT (a.grade IS NULL AND b.grade IS NOT NULL AND EXISTS(
     SELECT FROM "GradeLegacyImport" i JOIN "GradeReview" r ON r."revisionId"=NEW.id
     WHERE i."courseOfferingId"=e."courseOfferingId" AND e.id=ANY(r.resolved)
       AND i.snapshot->'conflicts' ? e.id))
 ) THEN RAISE EXCEPTION 'protected grade'; END IF;
 RETURN NULL;
END $$;
CREATE CONSTRAINT TRIGGER grade_review_integrity AFTER INSERT ON "GradeRevision"
 DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION grade_review_check();
CREATE TRIGGER immutable_import BEFORE UPDATE OR DELETE OR TRUNCATE ON "GradeLegacyImport" FOR EACH STATEMENT EXECUTE FUNCTION grade_guard();
CREATE TRIGGER immutable_review BEFORE UPDATE OR DELETE OR TRUNCATE ON "GradeReview" FOR EACH STATEMENT EXECUTE FUNCTION grade_guard();
COMMIT;
