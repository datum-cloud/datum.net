// src/data/aiCatalog.ts
//
// ARD (Agentic Resource Discovery, agenticresourcediscovery.org) catalog,
// shared by its two serving paths: the canonical /.well-known/ard.json
// (ARD v0.91) and the legacy /.well-known/ai-catalog.json (the ai-catalog
// data model it builds on). See src/pages/.well-known/ for the routes.
// `specVersion` is the ai-catalog data model's version, not ARD's own.

export const SITE_URL = 'https://www.datum.net';
const HOSTNAME = new URL(SITE_URL).hostname;

// ARD §4.5: only `identity` is required, and its trust domain must match the
// <publisher> segment of each entry's urn:air identifier (the hostname). The
// did:web identifier resolves against this same domain, so a verifying
// registry can check it without any third-party authority.
const trustManifest = {
  identity: `did:web:${HOSTNAME}`,
  trustSchema: {
    identifier: 'did:web',
    governanceUri: 'https://w3c-ccg.github.io/did-method-web/',
  },
} as const;

export const aiCatalog = {
  specVersion: '1.0',
  host: {
    displayName: 'Datum',
    // did:web is the standard DID method for a domain-controlled identifier
    // (w3c-ccg.github.io/did-method-web) — stable and trivially verifiable
    // against this same domain, unlike an arbitrary string.
    identifier: `did:web:${HOSTNAME}`,
  },
  entries: [
    {
      identifier: `urn:air:${HOSTNAME}:mcp:datum-mcp`,
      displayName: 'Datum MCP Server',
      trustManifest,
      type: 'application/mcp-server-card+json',
      url: `${SITE_URL}/mcp/server-card`,
      representativeQueries: [
        'list my Datum Cloud projects',
        'create a DNS record in my Datum Cloud zone',
        'set up an HTTP proxy route for my service',
        "show my organization's gateways",
      ],
    },
    {
      identifier: `urn:air:${HOSTNAME}:api:openapi`,
      displayName: 'datum.net OpenAPI spec',
      trustManifest,
      // application/vnd.oai.openapi+json is the IANA-registered media type
      // for OpenAPI documents.
      type: 'application/vnd.oai.openapi+json',
      url: `${SITE_URL}/openapi.json`,
      representativeQueries: [
        'is the Datum roadmap backlog cache still refreshing',
        "what's Datum's API versioning and deprecation policy",
        "what are the rate limit response headers for Datum's public API",
      ],
    },
  ],
} as const;
