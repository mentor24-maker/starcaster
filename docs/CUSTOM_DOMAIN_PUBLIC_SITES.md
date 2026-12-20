# Custom Domain Public Sites

**Last updated:** 2026-11-30  
**Status:** Production (e.g. `benvin.org` → Marinoff Builder site)

This document describes how StarCaster maps a custom hostname to a tenant’s published Builder pages and serves them at clean URLs (`https://example.com/`, `https://example.com/about`).

---

## 1. What problem this solves

Each StarCaster **project** can optionally own one public hostname (`app_projects.domain`). Visitors on that hostname should see the project’s **published Builder pages** — not the StarCaster admin SPA (`app-shell.html`).

Requirements:

| Requirement | How it is met |
|-------------|----------------|
| Clean URLs | Edge middleware rewrites internally; browser bar stays `/slug` |
| Multi-tenant on one deployment | Domain → project lookup in Supabase (indexed) |
| StarCaster admin unchanged | System hosts (`starcaster.pro`, `*.vercel.app`, localhost) skip public routing |
| Reliability | Layered fallbacks if middleware or rewrites fail (see §5) |
| No prod filesystem writes | Pages from Supabase; HTML shell read from `public/site.html` |

---

## 2. Architecture diagram

```mermaid
flowchart TB
  subgraph Browser
    U[Visitor: benvin.org/about]
  end

  subgraph VercelEdge["Vercel Edge"]
    MW["middleware.mjs<br/>rewrite → /api/about"]
  end

  subgraph VercelServerless["Vercel Serverless"]
    IDX["api/index.js or api/[...slug].js"]
    DISP["routes/index.js dispatcher"]
    PSP["routes/publicSitePages.js"]
    API["routes/publicSite.js"]
  end

  subgraph Data
    DB[("Supabase<br/>app_projects.domain<br/>develop_pages")]
  end

  subgraph Client["Browser (after HTML)"]
    SITE["public/site.html<br/>+ builder-bundle.js"]
    REACT["BuilderPublicSitePage"]
    PREVIEW["BuilderTemplatePreview"]
  end

  U --> MW
  MW -->|"Host ∉ system hosts"| IDX
  MW -->|"starcaster.pro, etc."| ADMIN["app-shell.html / static"]
  IDX --> DISP
  DISP --> PSP
  PSP -->|"findProjectByDomain(host)"| DB
  PSP -->|"inject __SITE_CONFIG__"| SITE
  SITE --> REACT
  REACT -->|"GET /api/public/pages"| API
  API --> DB
  REACT --> PREVIEW
```

### Request path (happy path)

1. **DNS** — Custom domain is a Vercel alias on the StarCaster project (same deployment as `starcaster.pro`).
2. **Edge middleware** (`middleware.mjs`) — For non-system hosts, rewrites `/` → `/api/index`, `/about` → `/api/about`. URL in the browser does not change.
3. **Serverless** — `api/index.js` or `api/[...slug].js` calls `routes/index.js`.
4. **Page router** (`routes/publicSitePages.js`) — Resolves `Host` / `X-Forwarded-Host` via `getClientHost()`, looks up `app_projects.domain`, serves `public/site.html` with injected `window.__SITE_CONFIG__`.
5. **Client** — `BuilderPublicSitePage` fetches published pages from `/api/public/pages`, picks slug from pathname, renders via `BuilderTemplatePreview` inside `.builder-react-root`.

---

## 3. Key files

| File | Role |
|------|------|
| `docs/SQL/app_projects_domain.sql` | DB: `app_projects.domain` column + unique index |
| `lib/projectsStore.js` | `findProjectByDomain()` |
| `lib/publicSiteHosts.js` | `isSystemHost()` — canonical system-host list (Node) |
| `middleware.mjs` | **Primary** clean-URL rewrite (must be `.mjs` / ESM) |
| `vercel.json` | Static assets, `/` → `/api/index`, catch-all → `/api/[...slug]` |
| `api/index.js` | Serverless entry for `/` |
| `api/[...slug].js` | Serverless catch-all |
| `routes/index.js` | Dispatcher; wires `publicSitePages` early for page paths |
| `lib/publicSiteHostBinding.js` | Host ↔ project binding for public APIs |
| `lib/publicSitePageFilter.js` | Excluded admin/editor slugs for public pages API |
| `routes/publicSitePages.js` | HTML routing: public site vs admin shell |
| `lib/publicSiteCrawlFiles.js` | `/robots.txt` and `/sitemap.xml` for client sites (see §11) |
| `routes/publicSite.js` | JSON API: `/api/public/site`, `/api/public/pages` |
| `routes/http.js` | `getClientHost()`, domain path/param helpers |
| `public/site.html` | Public site shell (React mount + styles) |
| `public/app-shell.html` | StarCaster admin SPA (built from `src/layout.html`) |
| `public/index.html` | Minimal fallback redirect to `/api/index` |
| `components/BuilderPublicSitePage.tsx` | Client page resolution + render |
| `builder-react-entry.tsx` | `mountPublicSite()` wraps `.builder-react-root` |
| `server.js` | Local dev: mirrors middleware for custom-domain paths |

---

## 4. Domain configuration

### Database

Apply manually per environment:

```bash
# docs/SQL/app_projects_domain.sql
```

- `app_projects.domain` — hostname without scheme (e.g. `benvin.org`)
- Unique when non-empty (`lower(domain)` index)
- Set via StarCaster project settings UI (saved to Supabase)

### Vercel

**A `<name>.starcaster.pro` address needs neither step 1 nor step 2.** Since
SC-1095 the StarCaster Vercel project holds the wildcard `*.starcaster.pro`, and
the DNS zone is on Vercel with a wildcard ALIAS, so every name directly under
`starcaster.pro` already reaches StarCaster. Setting the project's **Domain** is
all it takes. A name no project holds answers 404 "No published site for this
domain". Before the wildcard, each name had to be registered by hand and
answered Vercel's `DEPLOYMENT_NOT_FOUND` until it was. Names with their own
entry (`app`, `www`, `pressplay` and others) keep it, and it wins over the
wildcard. A wildcard covers one level only: `a.b.starcaster.pro` is not covered.

**New projects get their address automatically (SC-1097).** Creating a project
saves `<name>.starcaster.pro` as its Domain, built from the project NAME with
only letters and digits kept ("Press Play" is `pressplay`, not the slug
`press-play`). A taken or reserved name gets `-2`, `-3`...; a name with no
letters or digits gets `project-<id>`. The rule is `lib/projectSiteAddress.js`.
Its reserved list (`app`, `www`, `send` and the other names the zone uses) also
stops anyone typing one into Custom Domain on an existing project. Existing
projects are not back-filled, and setting the client's own domain replaces the
`starcaster.pro` one (a project holds one Domain).

For a client's own domain:

1. Add the custom domain as a **domain alias** on the StarCaster Vercel project
   (`vercel domains add <host> starcaster --scope dane-of-earth`).
2. Point DNS (A/CNAME) per Vercel instructions.
3. Deploy from `main`; middleware and serverless ship with the app.

### Published pages

- Only pages with `is_published = true` and `is_private = false` are exposed via `/api/public/pages`.
- **Homepage:** slug `""` (empty) or `home` — empty slug takes precedence.
- Admin-only module types are stripped client-side (`blog-post-create`, etc.).

---

## 5. Fallback layers (defense in depth)

If a layer fails, the next one keeps the site reachable (may briefly show internal `/api/*` paths).

| Priority | Layer | When it runs |
|----------|-------|----------------|
| 1 | `middleware.mjs` | Production; rewrites without URL change |
| 2 | `vercel.json` `/` → `/api/index` | If request reaches serverless without middleware |
| 3 | `public/index.html` | If static `/index.html` is served |
| 4 | `app-shell.html` inline script | If admin shell HTML is served on a custom domain; redirects to `/api/index` or `/api{path}` |
| 5 | `site.html` `cleanPublicUrl()` | Cleans address bar after fallback redirects |
| 6 | `/api/_site/{domain}?path=` | Legacy/bootstrap URL for debugging; domain encoded in path |

**Important:** `middleware.mjs` must use the **`.mjs`** extension (ESM). A `middleware.js` file with `export default` and no `"type": "module"` in `package.json` is silently ignored by Vercel.

---

## 6. System vs tenant hosts

Canonical definition: `lib/publicSiteHosts.js` (`SYSTEM_HOST_RE`).

System hosts receive the **StarCaster admin app**, not a tenant site:

- `localhost`, `127.*`, `0.0.0.0`
- `*.vercel.app`
- `app.starcaster.pro` — the admin app's address since 2026-10-11 (task 86bcgjq5k)

Everything else is a tenant host, resolved through the project's Domain field.
That includes **`starcaster.pro` itself** (the company's own site, built in the
Builder under the "Starcaster" project; `www.` is normalized away) and every
other `*.starcaster.pro` subdomain (per-client staging hosts such as
`delraytennis.starcaster.pro`).

Three copies of the list exist: `lib/publicSiteHosts.js`, `middleware.mjs`, and
the fallback script in `src/layout.html`. `scripts/builder/publicSiteHosts.test.js`
fails when they drift.

**One exception on the apex.** `/privacy-policy`, `/terms-of-service` and
`/data-deletion` on `starcaster.pro` are served as the platform's static pages
(`X-Site-Handler: platform-page`) whatever the Starcaster site publishes,
because those addresses are registered with Meta and TikTok app review. The
list is `PLATFORM_PAGE_PATHS` in `lib/publicSiteHosts.js`. About and Explore
are not pinned: they live on the admin host, and the company site's own pages
come from the Builder.

**The OAuth callback origin is the admin host too** (since 2026-12-15,
SC-1049). Meta and X have
`https://app.starcaster.pro/api/promote/social/.../oauth/callback` on file, and
`CONNECTIONS_OAUTH_ORIGIN` is `https://app.starcaster.pro` in Vercel
Production. It used to stay on `https://starcaster.pro` on the grounds that
`/api/*` reached the same code on every host. The fence ended that on
2026-11-30 (SC-943): the bare domain redirects to `www`, `www` is a tenant
host, and a callback there is answered `403 CLIENT_DOMAIN_API_FENCED`. Every
Facebook, Instagram and X sign-in failed on the way back for fifteen days.

Any address an outside service calls or returns to must be on a system host.
To move this one again: add the new callback address in each provider's
console first, then change the setting in Vercel and redeploy. The old
`starcaster.pro` addresses are still registered with Meta and X; they are
unused and harmless.

Google Calendar has no sign-in app yet, so it has no address registered
anywhere (SC-1050).

---

## 7. Debugging

### Response headers

| Header | Meaning |
|--------|---------|
| `X-Site-Handler: resolved` | Custom domain → `site.html` served |
| `X-Site-Handler: bootstrap-resolved` | Legacy `/api/_site/...` path worked |
| `X-Site-Handler: domain-miss` | Custom domain, no `app_projects.domain` match |
| `X-Site-Handler: app-shell` | System host → admin SPA |
| `X-Site-Handler: crawl-file` | `/robots.txt` or `/sitemap.xml` answered for a site that was found (the status is still 404 if the project has no domain set, 503 if its page list could not be read — see §11) |
| `X-Site-Handler: crawl-file-lookup-failed` | `/robots.txt` or `/sitemap.xml`, but the database did not answer the site lookup: 503, try again later |

### curl examples

```bash
# Project lookup API
curl -s "https://benvin.org/api/public/site?domain=benvin.org"

# Published pages (GET — use -s or -w for status; avoid curl -I which sends HEAD)
curl -s "https://benvin.org/api/public/pages?projectId=proj_..."

# Host binding: wrong projectId should return 403 JSON on GET (HEAD mirrors status, no body)
curl -s -o /dev/null -w "%{http_code}\n" \
  "https://benvin.org/api/public/pages?projectId=proj_other"
# 403

curl -sI "https://benvin.org/api/public/pages?projectId=proj_other" | head -1
# HTTP/2 403

# Public site shell at /
curl -s "https://benvin.org/" | grep -E "siteRoot|__SITE_CONFIG__|mountPublicSite"

# Direct serverless (bypasses middleware URL, tests handler)
curl -sI "https://benvin.org/api/index" | grep -i x-site

# Legacy bootstrap (still supported)
curl -sI "https://benvin.org/api/_site/benvin.org?path=%2F"
```

`GET /api/public/*` and `HEAD /api/public/*` share the same handler logic; HEAD returns the same status code with an empty body.

### Local development

`server.js` routes non-system hosts to `handleRequest()` before static files (same logic as production). Use `/etc/hosts` or similar to test `benvin.org` → `localhost:3000`.

---

## 8. Scale and methodology review

### Is this the right approach at scale?

**Yes, for StarCaster’s current model** (many tenants, one shared deployment, Builder pages in Postgres, frequent publishes):

| Approach | Fit |
|----------|-----|
| **Shared deployment + domain lookup** (current) | ✅ Simple ops; one deploy; indexed DB lookup per HTML request |
| Edge rewrite + serverless HTML | ✅ Clean URLs; no per-tenant static builds |
| Client render from `/api/public/pages` | ✅ Publish is instant; no rebuild per page change |
| Separate Vercel project per tenant | ❌ Ops burden; doesn’t scale to hundreds of domains |
| Pre-rendered static export per site | ❌ Rebuild latency; harder dynamic modules (forms, blog) |
| Wildcard DNS + subdomain only (`*.starcaster.pro`) | ✅ In place alongside this path since SC-1095; custom apex domains still need this path |

### Costs at scale

- **Edge middleware** — O(1) per request; no DB; runs only for non-system hosts.
- **Domain lookup** — One Supabase query per HTML page load; mitigated by unique index on `domain`.
- **Pages API** — One query per client navigation; returns up to 200 published pages; home pages sorted first in app code.
- **Vercel domain aliases** — Practical limit depends on Vercel plan; same project can host many aliases.

### Future optimizations (not required now)

- Short TTL cache of `domain → projectId` at edge (Vercel KV) if lookup volume grows.
- CDN cache for `GET /api/public/pages` keyed by `projectId` + `updated_at` watermark.
- Filter admin slugs (`admin-login`, etc.) server-side before public API returns.

---

## 9. Adding a new custom domain (checklist)

1. Apply `docs/SQL/app_projects_domain.sql` if not already on the environment.
2. In StarCaster: open project → save **Domain** (e.g. `client.com`).
3. Publish Builder pages (empty slug or `home` for homepage).
4. Vercel: add `client.com` as domain alias; configure DNS. (Skip this for a
   `<name>.starcaster.pro` address: the wildcard covers it, see §4.)
5. Deploy latest `main`.
6. Verify: `curl -s -o /dev/null -w '%header{x-site-handler}' https://client.com/` prints `resolved` (`domain-miss` means step 2 was skipped), then look at it in a browser.
7. **One main address.** In Vercel, add the `www.` form too (`www.client.com`)
   and set it to redirect to the bare domain, so the site has one main
   address. Some live sites go the other way (bare → `www.`, e.g.
   brandonmarinoff.com); robots.txt and the sitemap follow whichever one
   serves (§11). Check that the redirect form answers 3xx:
   `curl -s -o /dev/null -w '%{http_code} %{redirect_url}\n' https://www.client.com/`
   prints `301` or `308` and the main address.
8. **Search engines.** Check the two files from the main address:
   `curl -s https://client.com/robots.txt` ends with
   `Sitemap: https://client.com/sitemap.xml`, and
   `curl -s -o /dev/null -w '%{http_code} %header{x-site-handler}\n' https://client.com/sitemap.xml`
   prints `200 crawl-file`. Then, once the domain is verified in Google
   Search Console, submit `https://client.com/sitemap.xml` there
   (Sitemaps → Add a new sitemap).

---

## 10. Security & tenant isolation

### What is already enforced

| Safeguard | Effect |
|-----------|--------|
| **Unique `app_projects.domain`** | DB unique index + 409 on save — two projects cannot claim the same hostname |
| **Server-side HTML routing** | `resolvePublicSiteProject()` maps Host → project before injecting `__SITE_CONFIG__`; visitors cannot pick another tenant’s shell by URL alone |
| **System host list** | `starcaster.pro`, `*.vercel.app`, localhost → admin SPA, never tenant site |
| **Edge middleware scope** | Rewrites apply only to non-system hosts |
| **Published-only pages API** | `listPublishedPagesForProject()` filters `is_published` + `is_private = false` |
| **Cookie host isolation** | `app_session` on `starcaster.pro` is not sent to `benvin.org` (browser same-origin policy) |
| **Platform API auth** | Almost all `/api/*` routes require login; public allowlist is small (see below) |

### Public API allowlist (no platform login today)

- `GET /api/public/site`, `GET /api/public/pages`
- `POST /api/contact`, `POST /api/crm/contact-submit`
- `GET /api/crm/forms/:id` (form config for embedded CRM forms)

Everything else returns **401** without a session — but a session obtained **on the custom domain** (e.g. via a published admin-login page) would still work against authenticated routes. Treat unpublished admin slugs as a publishing discipline issue until server-side slug filtering lands.

### Known gaps (ranked)

| Priority | Gap | Risk | Status |
|----------|-----|------|--------|
| **High** | `GET /api/public/pages?projectId=` accepts any project ID | Cross-tenant **read** of published page JSON | **Fixed** — `lib/publicSiteHostBinding.js` |
| **High** | `POST /api/contact` and `/api/crm/contact-submit` trust client `projectId` | Cross-tenant **write** | **Fixed** — same host binding |
| **Medium** | Authenticated `/api/*` reachable from tenant hostname | Admin login on public site + session | Deferred — custom-domain API allowlist (#2) |
| **Medium** | Admin slugs (`admin-login`, etc.) can be published | Public exposure of admin UI | **Fixed** — `lib/publicSitePageFilter.js` |
| **Low** | Legacy `/api/_site/{domain}?path=` bootstrap | Domain probing | Keep for ops |
| **Low** | No CSP on `site.html` | XSS on tenant site | Future |

### Hardening modules

| Module | Role |
|--------|------|
| `lib/publicSiteHostBinding.js` | On custom domains, `projectId` / `domain` query must match `findProjectByDomain(host)` |
| `lib/publicSitePageFilter.js` | Drops `admin-*`, editor, and CRM admin slugs from `/api/public/pages` |

System hosts (`starcaster.pro`, localhost, …) skip host binding so Builder preview and local dev keep working.

### Recommended hardening roadmap

1. ~~**Host-bind public reads/writes**~~ — done (see modules above).
2. **Custom-domain API fence** — early in `routes/index.js`: if `!isSystemHost(host)` and path is not in the public allowlist → **403** (even with valid session). Planned after more public-module audit.
3. ~~**Filter admin pages server-side**~~ — done via `publicSitePageFilter`.
4. **Rate limits** — per-IP limits on `/api/public/*` and form POST endpoints (reuse `lib/rateLimiter.js`).
5. **Operational** — one Vercel project per environment; domain aliases only for verified tenants.

### What “no bleed” means in practice

- **Wrong site HTML on wrong domain** — already prevented by host → project lookup for page routing.
- **StarCaster admin on client domain** — prevented by middleware + system host list + fallbacks that check `#siteRoot`.
- **Client A data on Client B domain** — host-binding on public APIs and form POSTs is enforced; API allowlist (#2) still deferred.

---

## 11. Search engines: robots.txt and sitemap.xml

Every client site answers the two files a search engine asks for first:
`/robots.txt` (which addresses it may crawl, and where the sitemap is) and
`/sitemap.xml` (the list of the site's pages). Both are built on request, per
site, by `lib/publicSiteCrawlFiles.js`. Until PR #1125 (SC-936, 2026-11-29)
both answered Vercel's plain 404 on every client site.

### How they reach the app

`middleware.mjs` skips any address with a file extension (`.css`, `.png`, …),
so those are served as static files and never reach the app. `/robots.txt` and
`/sitemap.xml` have extensions too, so the middleware lets exactly those two
through: the `CRAWL_FILE_PATHS` set, plus two entries in its `matcher` list.
`routes/publicSitePages.js` then looks the site up by domain as usual and, for
these two addresses, hands the request to `serveCrawlFile()` instead of serving
the page shell. Every other file address still never reaches the app on a
client domain.

**The list lives in two places and they must agree:** `CRAWL_FILE_PATHS` and
the `matcher` in `middleware.mjs`, and `ROBOTS_PATH` / `SITEMAP_PATH` in
`lib/publicSiteCrawlFiles.js`. Adding a third file (say `/llms.txt`) means
changing both, or it 404s exactly as these two did.

### Which address they use

The project's stored domain (the **Domain** field) is kept without `www.`. A
site's main address can be either form: brandonmarinoff.com lives on
`www.brandonmarinoff.com`, while other sites redirect `www.` to the bare
domain. Vercel's domain redirect runs before the app does, so the address a
request arrives on is already the site's main one. So the files use:

- the address the request came in on, **when** it is the stored domain or
  `www.` plus the stored domain;
- the stored domain for any other host (a preview address, a made-up `Host`
  header), so the files can never name somebody else's site.

Every address in the sitemap uses that same form. That matters: Google reports
a sitemap address that redirects as "Page with redirect" and does not index it.

A project with no stored domain has no address to put in either file, so both
answer **404 "This site has no domain set."**

### What robots.txt says

Crawl everything (`Allow: /`) except the private addresses: `/admin`, every
`/admin-…` address, and the private editor slugs (`PRIVATE_SITE_SLUGS_EXACT`),
each matched exactly. Then a `Sitemap:` line with the full sitemap address.

### What the sitemap lists

The site's **published, public** pages (the same read as `/api/public/pages`,
`listPublishedPagesForProject`, which reads at most 200 pages), one entry per
address, the home page as `/`, home first and the rest alphabetical, each with
the date it was last updated. It leaves out:

- private and unpublished pages;
- the site's own **Page Not Found** page (`page-not-found`);
- anything robots.txt blocks (so the public sign-in page `admin-login` is not
  listed — listing a blocked page is an error Search Console reports).

### The 503 rule

If the database could not be read — the page list, or the domain lookup itself
— these two addresses answer **503** ("try again later") with
`Retry-After: 300`, **never** a 404 and never an empty sitemap. A 404 or an
empty list tells Google the site or its pages are gone, and Google acts on it;
a 503 only means "not now". (A domain that simply matches no project is a real
miss and still answers `domain-miss`.)

### Caching

A normal answer is cached for an hour
(`Cache-Control: public, max-age=3600, s-maxage=3600`), so a newly published
page can take up to an hour to appear in the sitemap. The 503 answer is
`Cache-Control: no-store`, so an outage is never cached and served after the
site has recovered.

---

## 12. Related docs

- `docs/Markdown Files/AI_AGENT_HANDOFF.md` — project overview
- `docs/builder-port.md` — Builder React / CSS scoping (`.builder-react-root`)
- `docs/SQL/app_projects_domain.sql` — schema migration
