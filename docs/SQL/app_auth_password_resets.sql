-- FEATURE: "Forgot password" on the StarCaster sign-in screen. Without this table nobody can reset a StarCaster password (the screen says so); signing in with a known password is unaffected
--
-- app_auth_password_resets.sql
-- SC-1054, 2026-12-15. Emailed one-time codes for StarCaster password resets.
--
-- Its own table on purpose. Reset codes used to be parked in
-- app_auth_sessions, and a row there IS a sign-in. This is the same design
-- docs/SQL/project_admin_password_resets.sql gave client site admins.
--
-- Codes are stored as scrypt hashes (the same helper as password_hash), are
-- single-use (used_at), expire after 15 minutes, and stop working after 5
-- wrong guesses. See lib/authPasswordReset.js.
--
-- Safe to run more than once.

create table if not exists public.app_auth_password_resets (
  id          text        primary key,
  user_id     text        not null references public.app_auth_users(id) on delete cascade,
  email       text        not null,
  code_hash   text        not null,
  attempts    integer     not null default 0,
  created_at  timestamptz not null default now(),
  expires_at  timestamptz not null,
  used_at     timestamptz
);

-- Lookup path used by both steps: the codes issued for one email, newest first.
create index if not exists idx_app_auth_password_resets_email
  on public.app_auth_password_resets (email, created_at desc);

create index if not exists idx_app_auth_password_resets_user_id
  on public.app_auth_password_resets (user_id);

-- Server-only, like every other auth table (docs/SQL/enable_rls_lockdown.sql):
-- row level security on, and no policy, so the public key can read nothing.
alter table public.app_auth_password_resets enable row level security;

-- Clear out any reset codes the old flow left in the sessions table.
delete from public.app_auth_sessions where token like 'OTP:%';

-- Optional housekeeping: spent and long-expired codes carry no value.
-- delete from public.app_auth_password_resets
--   where expires_at < now() - interval '7 days';
