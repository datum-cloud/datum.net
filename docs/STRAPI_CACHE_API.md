# Strapi filesystem cache APIs

Operational reference for inspecting and rebuilding the Strapi-backed JSON cache files under `.cache/` (primary) and `.cache/strapi-fallback/` (stale-data mirror).

Caching, GraphQL transport, and webhook handling are owned by [`@datum-cloud/strapi-revalidate`](https://www.npmjs.com/package/@datum-cloud/strapi-revalidate). The shared client and cache manager are constructed once in [`src/libs/strapi/_runtime.ts`](../src/libs/strapi/_runtime.ts) and reused by every Strapi fetcher and route in this codebase.

> **All site content now comes from the Payload CMS, not Strapi:** blog articles, authors/team/cards and `twins-posts`. The fetchers live in [`src/libs/cms/`](../src/libs/cms/) (`articles.ts`, `authors.ts`, `avatarVariants.ts`, `twinsPosts.ts`). Articles keep their cache keys (`strapi-articles`, `strapi-article-<slug>`); the author and twins keys gained a `-v2` suffix (`strapi-authors-v2`, `strapi-team-members-v2`, `strapi-card-members-v2`, `strapi-author-slug-v2-<slug>`, `strapi-twins-posts-v2`) so entries cached from Strapi are never served after the switch. The avatar-variant maps (`strapi-team-avatar-variants-v1`, `strapi-hello-pine-forge-avatars-v2`) are gone: variants are part of the author documents. Changes arrive on [`POST /api/webhooks/payload-content`](../src/pages/api/webhooks/payload-content.ts) (HMAC-signed, see below); the Strapi webhook no longer warms anything. The `strapi-` prefix and the `/api/cache/strapi` name are historical.
>
> | Variable             | Purpose                                                                                                                                                                                                      |
> | -------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
> | `PAYLOAD_URL`        | CMS origin the server calls. On Datum Compute use the CMS instance's private name (`http://<workload>-default-us-central-1-0.instances.datum.internal:3000`): instances cannot reach Datum's own public edge |
> | `PAYLOAD_PUBLIC_URL` | Browser-reachable CMS origin (media links, OG tags, markdown images); defaults to `PAYLOAD_URL`                                                                                                              |
> | `PAYLOAD_API_KEY`    | Read-only CMS API client key, sent as `Authorization: api-clients API-Key <key>`                                                                                                                             |
> | `PAYLOAD_TIMEOUT`    | Per-request timeout in seconds (default 20)                                                                                                                                                                  |
>
> CMS cover images and avatars are served through the same-origin proxy `/cms-media/<file>?w=<width>` (`src/pages/cms-media/[filename].ts`): it fetches over `PAYLOAD_URL`, resizes with sharp (widths limited to a fixed list), and exists because Astro's `<Image>` fetches remote images from the server, which cannot reach the CMS's public address from inside Datum Compute.
>
> See [CMS_NETWORKING.md](./CMS_NETWORKING.md) for why the server must use the private address. Both live in the deploy Secret next to the `STRAPI_*` values (`deploy-datum.yml` refuses to deploy when they are missing). `image.domains` in `astro.config.mjs` must list the CMS host (it is fixed at build time; update the default when the CMS gets its own hostname).
>
> **Payload webhook** (`POST /api/webhooks/payload-content`): headers `X-Datum-Timestamp` (unix seconds) and `X-Datum-Signature: sha256=<hex HMAC-SHA256("<timestamp>.<raw body>")>` keyed with `STRAPI_WEBHOOK_SECRET`; timestamps more than 5 minutes off are rejected. Body `{event, collection, id, slug}` with `collection` of `posts`, `authors` or `categories`. `401` bad/missing signature, `400` invalid body or slug, `503` no secret configured, `502` cache refresh failed (the CMS retries 5xx once). Try it with `STRAPI_WEBHOOK_SECRET=... ./tests/test-cms-webhook.sh`.
>
> **One-time cutover:** clear Strapi-sourced article entries so they are not served: `POST /api/cache/strapi` with `{"names":["strapi-articles","strapi-article-*"]}` (refetches the list, wipes details), then delete `strapi-articles.json` and `strapi-article-*.json` from `.cache/strapi-fallback` (and the matching Redis keys if Redis is used).

## Prerequisites

| Variable                | Purpose                                                                                                |
| ----------------------- | ------------------------------------------------------------------------------------------------------ |
| `STRAPI_URL`            | Strapi GraphQL origin (defaults exist in code; set in production).                                     |
| `STRAPI_TOKEN`          | Bearer token sent on every Strapi request as `Authorization: Bearer …`.                                |
| `STRAPI_WEBHOOK_SECRET` | Shared secret. Used by the inbound webhook **and** the cache admin API (different headers, see below). |
| `STRAPI_CACHE_TTL`      | Primary cache TTL in **seconds** (default `2592000` = 30 days).                                        |
| `STRAPI_TIMEOUT`        | Per-request timeout in **seconds** (default `3`).                                                      |
| `STRAPI_DEBUG`          | `"true"` to log cache hit/miss and GraphQL retry decisions (default off).                              |

> ⚠️ `STRAPI_CACHE_ENABLED` was removed when the cache layer moved to the package — caching is always on. The env var is ignored.

### Two endpoint families, two header conventions

| Endpoint family                                                    | Header expected                                                                      |
| ------------------------------------------------------------------ | ------------------------------------------------------------------------------------ |
| `POST /api/webhooks/strapi-content`                                | `Authorization: Bearer <secret>` (or `X-Strapi-Signature` / `strapi-webhook-secret`) |
| `GET /api/cache`, `GET /api/cache/:name`, `POST /api/cache/strapi` | `X-Webhook-Secret: <secret>`                                                         |

Both check the same `STRAPI_WEBHOOK_SECRET` value byte-for-byte. The split exists because the inbound webhook is verified by the package handler (which accepts the Strapi-conventional headers above), while the admin endpoints are still verified by the in-repo [`src/libs/cacheApiAuth.ts`](../src/libs/cacheApiAuth.ts).

**Strapi Cloud configuration:** the webhook entry in Strapi must be configured to send `Authorization: Bearer <STRAPI_WEBHOOK_SECRET>` — the legacy `X-Webhook-Secret` header is no longer accepted by the inbound webhook handler.

---

## Inspect cache inventory

### `GET /api/cache`

Returns a JSON overview of filesystem cache entries (size, TTL expiry when present), grouped loosely by origin.

**Authentication:** Same as below — header `X-Webhook-Secret: <secret>`.

**Implementation:** [`src/pages/api/cache/index.ts`](../src/pages/api/cache/index.ts), [`src/libs/cacheViewer.ts`](../src/libs/cacheViewer.ts).

**Example:**

```bash
curl -sS "${ORIGIN}/api/cache" -H "X-Webhook-Secret: ${STRAPI_WEBHOOK_SECRET}"
```

Response is pretty-printed JSON with top-level `entries` and `bySource` (`strapi`, `strapi-fallback`, etc.).

---

## Get cache entry by name

### `GET /api/cache/:name`

Returns the **full parsed JSON** for a single cache key (for example `strapi-authors-v2`, `strapi-card-members-v2`, `article-my-slug`).

**Authentication:** Header `X-Webhook-Secret: <secret>` (same as other cache APIs).

**Implementation:** [`src/pages/api/cache/[name].ts`](../src/pages/api/cache/[name].ts), [`src/libs/cacheViewer.ts`](../src/libs/cacheViewer.ts), [`src/libs/cacheApiAuth.ts`](../src/libs/cacheApiAuth.ts).

**Query parameters:**

| Parameter | Values                     | Default | Meaning                           |
| --------- | -------------------------- | ------- | --------------------------------- |
| `source`  | `main`, `fallback`, `auto` | `auto`  | Main `.cache/`, fallback, or both |

**Examples:**

```bash
curl -sS "${ORIGIN}/api/cache/strapi-authors-v2" \
  -H "X-Webhook-Secret: ${STRAPI_WEBHOOK_SECRET}"

curl -sS "${ORIGIN}/api/cache/article-my-post?source=fallback" \
  -H "X-Webhook-Secret: ${STRAPI_WEBHOOK_SECRET}"
```

**Success response (200):**

```json
{
  "success": true,
  "key": "strapi-authors-v2",
  "source": "strapi",
  "expiresAt": "May 28, 2026, 3:45 PM",
  "expired": false,
  "size": "12.4 KB",
  "data": []
}
```

**HTTP status codes:**

| Status  | When                                                     |
| ------- | -------------------------------------------------------- |
| **200** | Entry found and JSON parsed                              |
| **400** | Invalid cache name or invalid `source` query             |
| **401** | Missing or wrong `X-Webhook-Secret`                      |
| **404** | No `.json` file for that key in the searched location(s) |
| **405** | Method other than GET                                    |
| **500** | File exists but JSON is corrupt                          |

**Notes:**

- Reads **raw filesystem** files. Expired TTL entries are returned with `"expired": true` and are **not** deleted (unlike `Cache.get()` used at runtime).
- Cache names must match safe key rules (alphanumeric start; letters, digits, `.`, `_`, `-` only; no path segments).

---

## Regenerate Strapi cache (`POST /api/cache/strapi`)

Rebuilds cache entries using the same Strapi GraphQL helpers as the site (`fetchArticles`, `fetchAuthors`, `getTeamMembers`, `getCardMembers`, `fetchArticleBySlug`). All helpers route through the shared package-backed cache manager in [`src/libs/strapi/_runtime.ts`](../src/libs/strapi/_runtime.ts), so a successful refetch transparently mirrors to the fallback at the same key.

**Implementation:** [`src/pages/api/cache/strapi.ts`](../src/pages/api/cache/strapi.ts), [`src/libs/strapi/regenerateCache.ts`](../src/libs/strapi/regenerateCache.ts), [`src/libs/strapi/_runtime.ts`](../src/libs/strapi/_runtime.ts).

### Authentication

| Header             | Value                                  |
| ------------------ | -------------------------------------- |
| `X-Webhook-Secret` | Exact value of `STRAPI_WEBHOOK_SECRET` |

**401 Unauthorized** — secret missing, wrong length, mismatch, or `STRAPI_WEBHOOK_SECRET` not configured on the server.

### Request parsing

JSON is read only when `Content-Type` includes `application/json`. If you send JSON without that header, the body is ignored.

### Mode A — Fill missing entries (default)

Use when you want **idempotent warmup**: populate Strapi-derived keys **only if** the corresponding `.cache/<key>.json` file does not exist (same behavior as before named force regeneration existed).

**Request:** `POST /api/cache/strapi`  
Body: omit entirely, omit JSON, or JSON **without** a `names` property (see edge cases).

**Behavior (summary):**

1. **`strapi-articles`** — if missing → `fetchArticles()`
2. **`strapi-authors-v2`** — if missing → `fetchAuthors()`
3. **`strapi-roadmaps`** — if missing → `fetchStrapiRoadmaps()`
4. **`strapi-team-members-v2`** — if missing → `getTeamMembers()` (derived from cached/fetched authors + article list semantics in code paths)
5. **`strapi-article-{slug}`** — for each article in the list, if missing → `fetchArticleBySlug(slug)`
6. **`strapi-author-slug-v2-{slug}`** — for eligible authors with articles, if missing → `fetchAuthorBySlug(slug)`

**Important:** **`strapi-roadmaps`** and **`strapi-author-slug-v2-*`** participate in fill-missing but are **not** valid targets for named force regeneration (force list is fixed below + per-article keys only).

### Mode B — Force regeneration by cache name

**Request:** `POST /api/cache/strapi`

**Headers:**

- `Content-Type: application/json`
- `X-Webhook-Secret: <secret>`

**Body:**

```json
{
  "names": [
    "strapi-articles",
    "strapi-authors-v2",
    "strapi-team-members-v2",
    "strapi-card-members-v2",
    "strapi-article-your-blog-post-slug"
  ]
}
```

For each supplied name:

1. The primary cache entry **`{name}`** under **`.cache/`** is **deleted** (`.json` + `.expires` + `.tags` sidecar via `CacheManager.delete`).
2. The matching fetch helper runs to repopulate. On success it writes both the primary entry and a fallback mirror at the same key under `.cache/strapi-fallback/` (the package's `CacheManager.set` handles both writes atomically — see fallback note below).

**De-duplication:** Duplicate strings (after trim) are processed once. Non-string entries in `names` are ignored (validation can still fail if no valid strings remain).

#### Allowed `names`

| Pattern                  | Meaning                                                                                                                            |
| ------------------------ | ---------------------------------------------------------------------------------------------------------------------------------- |
| `strapi-articles`        | Article list slice used across the site; calls `fetchArticles()`                                                                   |
| `strapi-authors-v2`      | Full author list; calls `fetchAuthors()`                                                                                           |
| `strapi-team-members-v2` | Derived list (`isTeam`); calls `getTeamMembers()`                                                                                  |
| `strapi-card-members-v2` | Derived list (`isCard`); calls `getCardMembers()`                                                                                  |
| `strapi-article-*`       | **Clear only** — delete every primary key with prefix `strapi-article-` (does not touch `strapi-articles`, does not refetch posts) |
| `strapi-article-{slug}`  | Single article payload; `{slug}` is the blog slug. Calls `fetchArticleBySlug(slug)`                                                |
| `github-roadmaps`        | **Not Strapi data** — see "GitHub-sourced keys" below                                                                              |
| `github-backlog`         | **Not Strapi data** — see "GitHub-sourced keys" below                                                                              |

The literal key `strapi-article-{slug}` is **not** a real key — substitute your post slug (for example `strapi-article-announcing-datum-platform`).

**Wildcard `strapi-article-*`:** processed **before** any other names in the same request. Matching primary keys are deleted (`CacheManager.delete`; fallback files are left in place). Deleted keys are listed in `details.clearedDetails`. Combine with a specific `strapi-article-{slug}` (or a later fill-missing POST) if you want posts rewritten after the wipe.

**Slug validation** (for article keys):

- Prefix must be **`strapi-article-`**.
- The slug segment must be non-empty (trimmed).
- Must not contain `/`, `\`, or `*`, and must not be `.` or `..`.
- The exact name **`strapi-article-*`** is the wildcard above, not a slug.

#### GitHub-sourced keys (`github-roadmaps`, `github-backlog`) — not actually Strapi data

`github-roadmaps` and `github-backlog` are also accepted by Mode A (fill-missing) and Mode B (force) on this endpoint, even though neither comes from Strapi:

- **`github-roadmaps`** — powers `/roadmap` and `/roadmap/[slug]`. Fetched via GraphQL from GitHub milestones on `datum-cloud/enhancements` (see [`src/libs/githubRoadmap.ts`](../src/libs/githubRoadmap.ts)). Each milestone's `summary` is the milestone description with an auto-generated **"What's included in this milestone"** list appended, built from the milestone's linked issues (`issues(first: 100)` in the GraphQL query) — one line per issue with its title and a link to the issue (opens in a new tab) that jumps straight to GitHub.
- **`github-backlog`** — see [`src/libs/githubBacklog.ts`](../src/libs/githubBacklog.ts).

**Caching mechanism differs from the rest of this doc:**

- If `REDIS_URL` is set, entries are cached in Redis directly (key `${redisKeyPrefix}github:roadmaps` / `...github:backlog`) with a **30 minute TTL** (`CACHE_TTL_SECONDS`) — **not** the filesystem `.cache/` + fallback mirror that every other key on this page uses.
- If `REDIS_URL` is **not** set (e.g. local dev), it falls back to a **module-level in-memory `Map`**, scoped to the running process. This cache is lost on every process/dev-server restart and is never shared across instances.
- `forceRegenerateGitHubRoadmaps()` / `forceRegenerateGitHubBacklog()` clear the Redis key (when present) or the in-memory entry and refetch live from GitHub — they never touch `.cache/` on disk, so `GET /api/cache/:name` will **not** show these keys.

> **TODO:** Pull `github-roadmaps` and `github-backlog` out of `POST /api/cache/strapi` into their own endpoint (e.g. `POST /api/cache/github`). They're grouped here today only because they were bolted onto the existing Strapi force-regen handler (`src/libs/strapi/regenerateCache.ts`) for convenience — the data source, auth needs, and cache backend (Redis/in-memory vs. filesystem) are unrelated to Strapi, and the current naming is misleading to anyone calling this API cold.

#### Derived caches (`strapi-team-members-v2`, `strapi-card-members-v2`)

Team and card caches are rebuilt from **`fetchAuthors()`** (after their own TTL file is cleared). If you need those lists to reflect **author** schema changes (`isTeam` / `isCard`), regenerate **`strapi-authors-v2`** in the **same** or an earlier request. Depending on CMS shape, **`strapi-articles`** author flags may matter too — regenerate both when in doubt.

#### Main cache vs fallback

[`POST /api/webhooks/payload-content`](../src/pages/api/webhooks/payload-content.ts) invalidates **primary** cache entries by tag (`articles`, `authors`, `twins-posts`, plus per-slug tags like `article:<slug>`). **Fallback entries are otherwise intentionally preserved** — they exist to keep the site serving stale data when Strapi is unreachable, and clearing them on every webhook would defeat that purpose.

**Exception — `document.deleted`/`document.unpublished` (`entry.delete`/`entry.unpublish` in the old Strapi webhook):** the fetch layer can't tell "Strapi returned zero rows for this slug" apart from "Strapi is unreachable" — both read as a failure and fall back to the stale fallback copy. A delete/unpublish webhook is an authoritative signal that the entry is really gone, so the webhook additionally purges the fallback entry for that slug (`deleteFallbackCache` in [`_runtime.ts`](../src/libs/strapi/_runtime.ts)) — otherwise the deleted/unpublished article or author would keep being served from fallback indefinitely. A later `entry.publish` re-populates both caches normally.

Named **force regeneration** deletes only the primary entry (`CacheManager.delete` does not touch the fallback). On the next refetch, the package's `CacheManager.set` writes both the primary entry and a fallback mirror at the same key.

- On a **successful** Strapi response, the fallback mirror is overwritten with fresh data.
- If Strapi is **unreachable** during a refetch, the fetcher (e.g. `fetchArticleBySlug`) reads the existing fallback entry via `cache.getFallback(...)` so the request still returns content.

Operators who need to drop stale fallback data for reasons other than delete/unpublish must delete the file(s) manually — for example `rm .cache/strapi-fallback/strapi-article-<slug>.json`. The admin force-regen endpoint doesn't touch the fallback directory.

> **Legacy fallback files:** the pre-package layout stored fallbacks under different keys (e.g. `.cache/strapi-fallback/articles.json` mirrored `.cache/strapi-articles.json`). After the migration to `@datum-cloud/strapi-revalidate`, fallback keys match the primary key. Old files at `articles.json`, `article-<slug>.json`, `roadmaps.json` etc. are orphaned but harmless; delete them at your leisure.

---

## Response payloads

Responses are **`Content-Type: application/json`**.

### Success — fill missing (Mode A)

`success` is always **true** in the happy path handler (individual Strapi failures are reported under `details.errors`).

```json
{
  "success": true,
  "message": "Strapi cache regeneration completed",
  "details": {
    "regenerated": ["strapi-articles"],
    "skipped": ["strapi-authors-v2", "strapi-roadmaps"],
    "errors": [],
    "regeneratedCount": 1,
    "skippedCount": 2
  }
}
```

(`regenerated` / `skipped` entries are cache key names matching `.cache/<key>.json` filenames without the extension.)

### Success — force (Mode B)

HTTP **200**. `success` is **false** when one or more names failed refetch (`details.errors` non-empty).

```json
{
  "success": true,
  "message": "Strapi cache force regeneration completed",
  "details": {
    "mode": "force",
    "regenerated": ["strapi-articles", "strapi-article-acme-announcement"],
    "skipped": [],
    "errors": [],
    "regeneratedCount": 2,
    "skippedCount": 0
  }
}
```

`details.skipped` is currently unused for force regeneration (reserved / always empty arrays).

Partial failure example:

```json
{
  "success": false,
  "message": "Strapi cache force regeneration completed",
  "details": {
    "mode": "force",
    "regenerated": ["strapi-articles"],
    "skipped": [],
    "errors": ["strapi-article-missing-post: Article not found or Strapi unavailable"],
    "regeneratedCount": 1,
    "skippedCount": 0
  }
}
```

### Errors

| Status  | When                                                                                                                                                  |
| ------- | ----------------------------------------------------------------------------------------------------------------------------------------------------- |
| **400** | Invalid JSON body; `names` present but not an array; validation failed (unknown key, invalid article slug rules, empty `names` array after trimming). |
| **401** | Webhook secret check failed.                                                                                                                          |
| **405** | Non-POST (middleware may still normalize).                                                                                                            |
| **500** | Unhandled exception in the handler.                                                                                                                   |

**400 validation** bodies look like:

```json
{
  "success": false,
  "error": "Validation failed",
  "details": ["strapi-roadmaps: Unknown cache name \"strapi-roadmaps\". Expected ..."]
}
```

---

## Curl examples

**Fill missing (no JSON body):**

```bash
curl -sS -X POST "${ORIGIN}/api/cache/strapi" \
  -H "X-Webhook-Secret: ${STRAPI_WEBHOOK_SECRET}"
```

**Force fixed keys + one article:**

```bash
curl -sS -X POST "${ORIGIN}/api/cache/strapi" \
  -H "Content-Type: application/json" \
  -H "X-Webhook-Secret: ${STRAPI_WEBHOOK_SECRET}" \
  -d '{
    "names": [
      "strapi-articles",
      "strapi-authors-v2",
      "strapi-team-members-v2",
      "strapi-card-members-v2",
      "strapi-article-my-post-slug"
    ]
  }'
```

**Clear every per-post cache (`strapi-article-*`):**

```bash
curl -sS -X POST "${ORIGIN}/api/cache/strapi" \
  -H "Content-Type: application/json" \
  -H "X-Webhook-Secret: ${STRAPI_WEBHOOK_SECRET}" \
  -d '{"names": ["strapi-article-*"]}'
```

---

## Programmatic reuse (same repo)

If you invoke this logic from tooling or scripts **inside this codebase**:

| Export                                 | Module                         |
| -------------------------------------- | ------------------------------ |
| `regenerateStrapiCacheIfMissing`       | `@libs/strapi/regenerateCache` |
| `forceRegenerateStrapiCache`           | `@libs/strapi/regenerateCache` |
| `validateStrapiForceRegenerateRequest` | `@libs/strapi/regenerateCache` |
| `validateStrapiForceRegenerateName`    | `@libs/strapi/regenerateCache` |
| `STRAPI_FORCE_REGENERATE_KEYS`         | `@libs/strapi/regenerateCache` |
| `ARTICLE_CACHE_PREFIX`                 | `@libs/strapi/regenerateCache` |
| `ARTICLE_CACHE_WILDCARD`               | `@libs/strapi/regenerateCache` |

---

## Related routes

| Route                                | Role                                                                                                                                 |
| ------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------ |
| `POST /api/webhooks/strapi-content`  | Legacy Strapi webhook: still authenticated, but no site content comes from Strapi any more, so it warms nothing. Remove with Strapi. |
| `POST /api/webhooks/payload-content` | Payload CMS webhook: invalidates primary cache by tag and re-warms articles, authors/team/cards or twins posts                       |
| `GET /api/cache`                     | Inspect cache filenames and TTL metadata                                                                                             |
| `GET /api/cache/:name`               | Full JSON for one cache key (`source` query: main, fallback, auto)                                                                   |
