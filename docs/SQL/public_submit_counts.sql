-- public_submit_counts.sql
-- FEATURE: the speed limit on public website forms (5 a minute from one internet address, emails stopped after 60 an hour per form, and the caps on confirmation emails) is counted in one shared place; without it, form submissions are not limited at all and the email caps are only counted per server copy.
--
-- SC-963. A counter, not tenant data: no project_id. The subject (an internet
-- address, an email address, a form id) is stored only as a hash.
--
-- Safe to run more than once.

CREATE TABLE IF NOT EXISTS public.public_submit_counts (
  bucket        TEXT        NOT NULL,
  subject       TEXT        NOT NULL,
  hits          INTEGER     NOT NULL DEFAULT 0,
  expires_at    TIMESTAMPTZ NOT NULL,
  PRIMARY KEY (bucket, subject)
);

CREATE INDEX IF NOT EXISTS idx_public_submit_counts_expires
  ON public.public_submit_counts(expires_at);

ALTER TABLE public.public_submit_counts ENABLE ROW LEVEL SECURITY;

-- Add one to a counter and return the new total, in a single statement, so two
-- submissions at the same moment cannot both read the old number. A window
-- starts at the first hit and is timed by the database's clock. Rows whose
-- window has passed are deleted as new hits arrive (a few at a time), so the
-- table does not grow forever.
CREATE OR REPLACE FUNCTION public.count_public_submit(p_bucket TEXT, p_subject TEXT, p_window_seconds INTEGER)
RETURNS INTEGER
LANGUAGE plpgsql
SET search_path = public
AS $$
DECLARE
  total INTEGER;
BEGIN
  DELETE FROM public.public_submit_counts
   WHERE (bucket, subject) IN (
     SELECT c.bucket, c.subject FROM public.public_submit_counts c
      WHERE c.expires_at <= now() AND (c.bucket, c.subject) <> (p_bucket, p_subject)
      LIMIT 100
      FOR UPDATE SKIP LOCKED
   );

  INSERT INTO public.public_submit_counts AS c (bucket, subject, hits, expires_at)
  VALUES (p_bucket, p_subject, 1, now() + make_interval(secs => p_window_seconds))
  ON CONFLICT (bucket, subject) DO UPDATE SET
    hits       = CASE WHEN c.expires_at <= now() THEN 1 ELSE c.hits + 1 END,
    expires_at = CASE WHEN c.expires_at <= now() THEN excluded.expires_at ELSE c.expires_at END
  RETURNING c.hits INTO total;

  RETURN total;
END;
$$;

-- Server only: nobody holding the public key may count (and so use up) a limit.
REVOKE ALL ON FUNCTION public.count_public_submit(TEXT, TEXT, INTEGER) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.count_public_submit(TEXT, TEXT, INTEGER) TO service_role;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.public_submit_counts TO service_role;

NOTIFY pgrst, 'reload schema';
