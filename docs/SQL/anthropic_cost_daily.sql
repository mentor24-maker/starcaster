-- SC-971
-- FEATURE: without this, the daily Anthropic cost copy has nowhere to be saved, so Phoebe cannot read what is spending the Claude API credit (the nightly job fails loudly and the read address answers "no data").
--
-- One row per day for the whole account (Anthropic's bill is every project's
-- calls plus the Mac Mini's, so it is not tenant-scoped).
--   source = 'bill'  : day x model, cost_usd is what Anthropic billed.
--   source = 'usage' : day x API key x model, tokens plus estimated_usd, a
--                      list-price ESTIMATE (the usage report carries no dollars).
-- api_key_id is '' on 'bill' rows and for keyless usage (Console / Workbench).
-- Written only by the scheduled job (lib/anthropicCostStore.js), read through
-- GET /api/anthropic-cost/daily with a read-only token. No admin key is stored.

create table if not exists public.anthropic_cost_daily (
  day            date        not null,
  source         text        not null,
  model          text        not null default '',
  api_key_id     text        not null default '',
  api_key_name   text        not null default '',
  cost_usd       numeric,
  tokens         bigint      not null default 0,
  estimated_usd  numeric,
  finished       boolean     not null default true,
  read_at        timestamptz not null default now(),
  primary key (day, source, model, api_key_id),
  constraint anthropic_cost_daily_source check (source in ('bill', 'usage'))
);

create index if not exists anthropic_cost_daily_day_idx on public.anthropic_cost_daily (day desc);

-- Server-only table (service key); no browser reads it. RLS on with no policies.
alter table public.anthropic_cost_daily enable row level security;
