-- ADR-0051/0056: the account transaction marks User first, then Student.
-- This does not sweep existing accounts or infer identity from a reward actor.
BEGIN;
SET LOCAL lock_timeout = '3s';

CREATE FUNCTION public.reward_is_anonymized(student_id text) RETURNS boolean
LANGUAGE sql STABLE SET search_path = pg_catalog AS $$
  SELECT EXISTS (
    SELECT FROM public."Student" s JOIN public."User" u ON u.id = s."userId"
    WHERE s."userId" = student_id AND s.anonymized AND u.role = 'STUDENT'
      AND u."accountStatus" = 'ANONYMIZED' AND u."anonymizedAt" IS NOT NULL
      AND NOT u."isActive"
  );
$$;

-- Keep all updates forbidden. Only nested cleanup of the verified owner's
-- evidence may pass; neither a request flag nor the event actor is authority.
CREATE OR REPLACE FUNCTION public.reward24_guard() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog AS $$
BEGIN
  IF TG_OP = 'DELETE' AND pg_trigger_depth() > 1
     AND TG_RELID IN ('public."CourseRewardEvent"'::regclass,
                      'public."CourseRewardLegacyFloor"'::regclass) THEN
    IF EXISTS (
      SELECT FROM public."CourseRewardClaim" c
      JOIN public."Enrollment" e ON e.id = c."enrollmentId"
      WHERE c.id = OLD."claimId" AND public.reward_is_anonymized(e."studentId")
    ) THEN
      RETURN OLD;
    END IF;
  END IF;
  RAISE EXCEPTION 'immutable reward evidence';
END $$;

CREATE FUNCTION public.reward_erase_anonymized_student() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog AS $$
DECLARE
  claim_ids text[];
BEGIN
  IF NOT public.reward_is_anonymized(NEW."userId") THEN
    RETURN NEW;
  END IF;
  SELECT coalesce(array_agg(c.id), ARRAY[]::text[]) INTO claim_ids
  FROM public."CourseRewardClaim" c
  JOIN public."Enrollment" e ON e.id = c."enrollmentId"
  WHERE e."studentId" = NEW."userId";

  -- Legacy self-references cascade. Never follow an invalid link into a peer.
  IF EXISTS (
    SELECT FROM public."CourseRewardClaim" c
    WHERE c."supersededByClaimId" = ANY(claim_ids) AND NOT (c.id = ANY(claim_ids))
  ) OR EXISTS (
    SELECT FROM public."RewardLedgerEntry" reversal
    JOIN public."RewardLedgerEntry" original ON original.id = reversal."reversesEntryId"
    WHERE original."studentId" = NEW."userId" AND reversal."studentId" <> NEW."userId"
  ) THEN
    RAISE EXCEPTION 'cross-student reward reference: review required';
  END IF;

  -- Erasing open claims cancels them without generating another event/push.
  -- Keep academic evidence, AuditLog and teacher-owned tiers/images intact.
  DELETE FROM public."CourseRewardNotice" WHERE "claimId" = ANY(claim_ids);
  DELETE FROM public."Notification"
    WHERE kind = 'COURSE_REWARD' AND "sourceEntityType" = 'COURSE_REWARD_CLAIM'
      AND "sourceEntityId" = ANY(claim_ids);
  DELETE FROM public."CourseRewardEvent" WHERE "claimId" = ANY(claim_ids);
  DELETE FROM public."CourseRewardLegacyFloor" WHERE "claimId" = ANY(claim_ids);
  DELETE FROM public."CourseRewardClaim" WHERE id = ANY(claim_ids);
  DELETE FROM public."RewardLedgerEntry" WHERE "studentId" = NEW."userId";
  RETURN NEW;
END $$;

CREATE TRIGGER reward_erase_on_anonymization
AFTER UPDATE OF anonymized ON public."Student"
FOR EACH ROW WHEN (NOT OLD.anonymized AND NEW.anonymized)
EXECUTE FUNCTION public.reward_erase_anonymized_student();
COMMIT;
