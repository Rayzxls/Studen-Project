BEGIN;
SET LOCAL lock_timeout = '3s';
ALTER TYPE "NotificationKind" ADD VALUE 'GRADE_PUBLISHED';
ALTER TYPE "NotificationKind" ADD VALUE 'GRADE_CHANGED';
ALTER TYPE "NotificationKind" ADD VALUE 'GRADE_WITHDRAWN';
ALTER TYPE "NotifEntityType" ADD VALUE 'GRADE_REVISION';

-- Grade order: 0,1,1.5,2,2.5,3,3.5,4
CREATE FUNCTION grade_bounds_valid(b integer[]) RETURNS boolean
LANGUAGE sql IMMUTABLE STRICT AS $$
 SELECT array_ndims(b)=1 AND array_lower(b,1)=1 AND cardinality(b)=8
 AND b[1]=0 AND b[8]<=100 AND NOT EXISTS (
 SELECT 1 FROM generate_series(1,8) i WHERE b[i] IS NULL OR (i>1 AND b[i]<=b[i-1]))
$$;

CREATE TABLE "GradeRevision" (
 "id" text PRIMARY KEY,
 "courseOfferingId" text NOT NULL REFERENCES "CourseOffering"("id") ON DELETE RESTRICT,
 "version" integer NOT NULL CHECK ("version">0),
 "writeTxn" text NOT NULL DEFAULT (pg_current_xact_id()::text),
 "requestId" text NOT NULL UNIQUE,
 "event" text NOT NULL CHECK ("event" IN ('LEGACY','CONFIGURE','RESTORE','PUBLISH','WITHDRAW','RECALCULATE','JOIN')),
 "state" text NOT NULL CHECK ("state" IN ('PENDING','PUBLISHED','WITHDRAWN')),
 "mode" text NOT NULL CHECK ("mode" IN ('STANDARD','CUSTOM')),
 "bounds" integer[] NOT NULL CHECK (grade_bounds_valid("bounds")),
 "rounding" text NOT NULL CHECK ("rounding" IN ('NONE','HALF_UP')),
 "restoredVersion" integer,
 "actorId" text REFERENCES "User"("id") ON DELETE RESTRICT,
 "reason" text,
 "createdAt" timestamptz(3) NOT NULL DEFAULT now(),
 "publishedAt" timestamptz(3),
 "sourceItems" jsonb NOT NULL CHECK (jsonb_typeof("sourceItems")='array'),
 "acknowledgedDrafts" boolean NOT NULL DEFAULT false,
 UNIQUE ("courseOfferingId","version"),
 UNIQUE ("id","courseOfferingId"),
 FOREIGN KEY ("courseOfferingId","restoredVersion") REFERENCES "GradeRevision"("courseOfferingId","version"),
 CHECK (("event"='RESTORE')=("restoredVersion" IS NOT NULL)),
 CHECK ("restoredVersion"<"version"),
 CHECK ("mode"<>'STANDARD' OR "bounds"=ARRAY[0,50,55,60,65,70,75,80]),
 CHECK ("event"='LEGACY' OR "actorId" IS NOT NULL),
 CHECK ("event"<>'LEGACY' OR ("version"=1 AND "publishedAt" IS NULL AND "rounding"='NONE')),
 CHECK ("event" NOT IN ('PUBLISH','JOIN') OR "state"='PUBLISHED'),
 CHECK ("event"<>'WITHDRAW' OR "state"='WITHDRAWN'),
 CHECK ("state"='PUBLISHED' OR "publishedAt" IS NULL),
 CHECK ("state"<>'PUBLISHED' OR ("sourceItems"<>'[]'::jsonb AND ("event"='LEGACY' OR "publishedAt" IS NOT NULL))),
 CHECK ("event" NOT IN ('WITHDRAW','RECALCULATE','RESTORE') OR length(trim(coalesce("reason",''))) BETWEEN 5 AND 500)
);

CREATE TABLE "GradeResult" (
 "revisionId" text NOT NULL,
 "courseOfferingId" text NOT NULL,
 "enrollmentId" text NOT NULL REFERENCES "Enrollment"("id") ON DELETE RESTRICT,
 "earned" bigint NOT NULL,
 "possible" bigint NOT NULL CHECK ("possible">0),
 "grade" numeric(2,1) NOT NULL CHECK ("grade" IN (0,1,1.5,2,2.5,3,3.5,4)),
 "marks" jsonb NOT NULL CHECK (jsonb_typeof("marks")='object'),
 PRIMARY KEY ("revisionId","enrollmentId"),
 FOREIGN KEY ("revisionId","courseOfferingId") REFERENCES "GradeRevision"("id","courseOfferingId"),
 CHECK ("earned" BETWEEN 0 AND "possible")
);
CREATE INDEX "GradeResult_history" ON "GradeResult"("enrollmentId","revisionId");
CREATE TABLE "GradeNoticeOutbox" (
 "revisionId" text NOT NULL REFERENCES "GradeRevision"("id") ON DELETE RESTRICT,
 "recipientId" text NOT NULL REFERENCES "User"("id") ON DELETE RESTRICT,
 "kind" text NOT NULL CHECK ("kind" IN ('GRADE_PUBLISHED','GRADE_CHANGED','GRADE_WITHDRAWN')),
 "processedAt" timestamptz(3),
 PRIMARY KEY ("revisionId","recipientId")
);
CREATE INDEX "GradeNotice_pending" ON "GradeNoticeOutbox"("processedAt","revisionId");

CREATE FUNCTION grade_guard() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE rev "GradeRevision"%ROWTYPE; prior "GradeRevision"%ROWTYPE; closed boolean;
BEGIN
 IF TG_OP <> 'INSERT' THEN RAISE EXCEPTION 'immutable grade history'; END IF;
 IF TG_TABLE_NAME='GradeRevision' THEN
   NEW."writeTxn" := pg_current_xact_id()::text;
   SELECT "archivedAt" IS NOT NULL INTO closed FROM "CourseOffering" WHERE id=NEW."courseOfferingId" FOR UPDATE;
   SELECT * INTO prior FROM "GradeRevision" WHERE "courseOfferingId"=NEW."courseOfferingId" ORDER BY version DESC LIMIT 1;
   IF NEW.version<>coalesce(prior.version,0)+1 THEN RAISE EXCEPTION 'stale grade version'; END IF;
   IF closed AND NEW.event<>'LEGACY' THEN RAISE EXCEPTION 'archived course'; END IF;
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
CREATE TRIGGER grade_revision_guard BEFORE INSERT OR UPDATE OR DELETE ON "GradeRevision" FOR EACH ROW EXECUTE FUNCTION grade_guard();
CREATE TRIGGER grade_result_guard BEFORE INSERT OR UPDATE OR DELETE ON "GradeResult" FOR EACH ROW EXECUTE FUNCTION grade_guard();
CREATE FUNCTION grade_protect() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 IF TG_OP='TRUNCATE' THEN RAISE EXCEPTION 'immutable grade history'; END IF;
 IF NEW."courseOfferingId"<>OLD."courseOfferingId" OR NEW."studentId"<>OLD."studentId" THEN
   IF EXISTS(SELECT FROM "GradeResult" WHERE "enrollmentId"=OLD.id) THEN RAISE EXCEPTION 'immutable result owner'; END IF;
 END IF;
 RETURN NEW;
END $$;
CREATE TRIGGER grade_owner_guard BEFORE UPDATE OF "courseOfferingId","studentId" ON "Enrollment" FOR EACH ROW EXECUTE FUNCTION grade_protect();
CREATE TRIGGER grade_revision_truncate BEFORE TRUNCATE ON "GradeRevision" FOR EACH STATEMENT EXECUTE FUNCTION grade_protect();
CREATE TRIGGER grade_result_truncate BEFORE TRUNCATE ON "GradeResult" FOR EACH STATEMENT EXECUTE FUNCTION grade_protect();
COMMIT;
