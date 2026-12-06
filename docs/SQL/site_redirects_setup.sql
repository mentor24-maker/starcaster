-- FEATURE: a client site's old-address redirects can only be changed by a code change and a deploy, and cannot be edited from Project Settings
--
-- SC-957: each project's "old address -> new page" redirects live in this
-- table instead of the table in lib/siteRedirects.mjs. server.js looks the
-- host's project up and answers 301 from these rows; a save shows up on the
-- live site within about a minute, with no deploy.
--
--   site_redirects   one row per old address of one project.
--                    from_path is stored lowercase with no trailing slash
--                    (the site lowercases addresses, so matching is
--                    case-insensitive); to_path is a path on the same site
--                    and may carry a query, e.g. /blog-post?post=<slug>.
--
-- BOTH tenant columns (CLAUDE.md landmine 12). project_id is text, never uuid
-- (DOCTRINE 5.13). Uniqueness is per project: two projects may each redirect
-- the same old address.
--
-- RLS on, no policies, matching every table since the 2026-08-17 lockdown.
-- All access goes through the Node server with the service key.
--
-- Until this file runs, the live site keeps answering from the code table in
-- lib/siteRedirects.mjs, exactly as it does today; the Project Settings API
-- says the table is missing.
--
-- Safe to run twice: every statement is create-if-missing.

create table if not exists public.site_redirects (
  id              uuid        primary key default gen_random_uuid(),
  project_id      text        not null,
  owner_user_id   text,
  from_path       text        not null,
  to_path         text        not null,
  created_at      timestamptz not null default now(),
  updated_at      timestamptz not null default now()
);

create unique index if not exists site_redirects_project_from_key
  on public.site_redirects (project_id, from_path);

alter table public.site_redirects enable row level security;
