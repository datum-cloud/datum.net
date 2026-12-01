# Reaching the Payload CMS from Datum Compute

The blog reads its articles from the Payload CMS (`src/libs/cms/`). On Datum Compute an instance **cannot reach Datum's own public edge**, so the CMS must be called over the private network. Findings from 2026-12-01; the longer write-up, with the probes, is in the CMS repository (`datum.net-payload`, `docs/datum-compute-networking.md`).

## What works from inside an instance

| Target                                                                                        | Result                      |
| --------------------------------------------------------------------------------------------- | --------------------------- |
| Internet hosts with IPv6 (Cloudflare, so Strapi)                                              | works                       |
| IPv4-only hosts by name (DNS64 + NAT64)                                                       | works; IPv4 literals do not |
| `*.datumproxy.net`, `www.datum.net`, the edge addresses `2607:ed40:10::1` / `2607:ed40:20::1` | **connection timeout**      |
| Another workload's private name `<instance>.instances.datum.internal`                         | works                       |

The same public URL is reachable from outside Datum (a laptop, GitHub Actions). Symptom of using the public CMS URL on Datum: `[cms] GET /api/posts failed: fetch failed UND_ERR_CONNECT_TIMEOUT`, an empty blog list, and `502` from `/api/webhooks/payload-content`.

## Configuration

| Variable             | Value on Datum                                                                                                     |
| -------------------- | ------------------------------------------------------------------------------------------------------------------ |
| `PAYLOAD_URL`        | `http://datum-net-payload-default-us-central-1-0.instances.datum.internal:3000` (private name of the CMS instance) |
| `PAYLOAD_PUBLIC_URL` | the CMS's public address; used only for what browsers load (media links, OG tags, markdown images)                 |
| `PAYLOAD_API_KEY`    | read-only API client key                                                                                           |
| `PAYLOAD_TIMEOUT`    | optional, seconds; default 20 (a cold CMS instance needs about 6 s for its first request)                          |

Instance names are `<workload>-<network>-<location>-<index>`; workload-level names do not resolve, and the numeric `fd20:` address is allocated per instance, so do not hard-code it.

## Consequences in this codebase

- CMS covers and avatars are served through the same-origin proxy `src/pages/cms-media/[filename].ts` (`/cms-media/<file>?w=<width>`), because Astro's `<Image>` fetches remote images from the server, which would hit the hairpin. Widths are limited to a fixed list.
- The CMS webhook must also use the private path: set `DATUM_NET_WEBHOOK_URL` on the CMS to `http://<this app's instance>.instances.datum.internal:4321/api/webhooks/payload-content`. No Basic Auth applies there. Verified on the preview: the CMS (a unikernel) resolves the private name and its webhook reaches this app.
- `Strapi unavailable — checking persistent fallback cache` in the log is also printed when Strapi returns zero rows (numeric pagination slugs such as `2`), so it is not proof of an outage.

## Probing from inside an instance

`datumctl compute exec <instance> --project datum-cloud -- <command>` works on `general-purpose` instances (previews and production). For example, the TCP connect test and DNS checks are in the CMS repository doc linked above.
