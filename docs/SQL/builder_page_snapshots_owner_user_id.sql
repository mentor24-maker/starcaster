-- FEATURE: Page archives (Builder > Pages "take an archive") are shared between clients until this runs: any client can list and delete another client's archives.
--
-- Give page archives their tenant boundary (SC-1030, 2026-12-19).
--
-- WHAT IS WRONG
-- builder_page_snapshots has project_id but no owner_user_id. lib/projectScope.js
-- probes a table for BOTH columns (select=project_id,owner_user_id), so the probe
-- fails, and every scoped call in lib/builderPageSnapshotsStore.js (list, get,
-- exists, delete, insert) quietly runs with no project filter and stamps no
-- project on new rows. CLAUDE.md landmine 12.
--
-- WHAT THIS DOES
--   1. adds owner_user_id, which makes the probe succeed, so the store's existing
--      calls start filtering and stamping with no code change;
--   2. backfills project_id on existing rows whose project_id is blank, from the
--      pages each archive holds: it looks up every page id inside the archive's
--      `pages` column in builder_landing_page and sets the project ONLY when all
--      the pages found belong to ONE project. An archive whose pages are gone, or
--      that span projects, stays blank (with strict project scope on, a blank row
--      is then visible to nobody, which is the safe direction).
--
-- It never overwrites a non-blank project_id. Re-running it is a no-op.

ALTER TABLE public.builder_page_snapshots
  ADD COLUMN IF NOT EXISTS owner_user_id TEXT NOT NULL DEFAULT '';

UPDATE public.builder_page_snapshots AS s
   SET project_id = found.project_id
  FROM (
    SELECT s2.id,
           MIN(p.project_id) AS project_id
      FROM public.builder_page_snapshots AS s2
      CROSS JOIN LATERAL jsonb_array_elements(
             CASE WHEN jsonb_typeof(s2.pages) = 'array' THEN s2.pages ELSE '[]'::jsonb END
           ) AS elem
      JOIN public.builder_landing_page AS p
        ON p.id::text = elem ->> 'id'
       AND COALESCE(p.project_id, '') <> ''
     WHERE COALESCE(s2.project_id, '') = ''
     GROUP BY s2.id
    HAVING COUNT(DISTINCT p.project_id) = 1
  ) AS found
 WHERE s.id = found.id
   AND COALESCE(s.project_id, '') = '';

CREATE INDEX IF NOT EXISTS builder_page_snapshots_owner_user_id_idx
  ON public.builder_page_snapshots (owner_user_id);

COMMENT ON COLUMN public.builder_page_snapshots.owner_user_id IS
  'Present so lib/projectScope.js recognises this as a tenant-scoped table and filters/stamps project_id. Without it, archives are shared between clients.';

-- To check afterwards:
--   SELECT count(*) FILTER (WHERE COALESCE(project_id,'') <> '') AS tenanted,
--          count(*) FILTER (WHERE COALESCE(project_id,'') =  '') AS blank
--     FROM builder_page_snapshots;
