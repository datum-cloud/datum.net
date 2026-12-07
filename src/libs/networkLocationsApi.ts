// Server-only: reads the network locations from the Datum platform API, signed in as
// the website's service account, and falls back to src/data/locations.json.
// The account needs platform-wide view on locations.miloapis.com Location and
// services.miloapis.com Service / ServiceAvailability; until it has them every read is
// a 403 and the page shows the fallback (logged once a minute).
import staticLocations from '@data/locations.json';
import { createTokenSource, parseCredentials } from '@libs/datumServiceAccount';
import {
  buildFromApi,
  buildFromStatic,
  createNetworkLocationsSource,
  type ApiLists,
  type NetworkLocationsData,
  type StaticLocation,
} from '@libs/networkLocations';

// The data changes only when a region or service ships.
const CACHE_TTL_MS = 10 * 60 * 1000;
// After a failed read, try the API again this much later.
const RETRY_MS = 60 * 1000;
// The page is rendered per request, so a slow API (token exchange included) must not
// hold it up for long.
const LOAD_TIMEOUT_MS = 5000;

const LOCATIONS_PATH = '/apis/locations.miloapis.com/v1alpha1/locations';
const SERVICES_PATH = '/apis/services.miloapis.com/v1alpha1/services';
const AVAILABILITIES_PATH = '/apis/services.miloapis.com/v1alpha1/serviceavailabilities';

const STATIC = staticLocations as StaticLocation[];

let tokenSource: { apiEndpoint: string; getToken: () => Promise<string> } | undefined;

// The same service account the newsletter form signs in with (datum-net-miloapis-sa).
function getTokenSource(): { apiEndpoint: string; getToken: () => Promise<string> } {
  if (tokenSource) return tokenSource;
  const raw = process.env.NEWSLETTER_SA_CREDENTIALS || import.meta.env.NEWSLETTER_SA_CREDENTIALS;
  if (!raw) throw new Error('NEWSLETTER_SA_CREDENTIALS is not set');
  const creds = parseCredentials(raw, {
    apiEndpoint: process.env.API_URL || import.meta.env.API_URL,
  });
  tokenSource = {
    apiEndpoint: creds.api_endpoint.replace(/\/$/, ''),
    getToken: createTokenSource(creds),
  };
  return tokenSource;
}

async function list<T>(apiEndpoint: string, token: string, path: string): Promise<T[]> {
  const response = await fetch(`${apiEndpoint}${path}`, {
    headers: { Authorization: `Bearer ${token}`, Accept: 'application/json' },
    signal: AbortSignal.timeout(LOAD_TIMEOUT_MS),
  });
  if (!response.ok) throw new Error(`GET ${path} answered ${response.status}`);
  const body = (await response.json()) as { items?: unknown };
  if (!Array.isArray(body.items)) throw new Error(`GET ${path} returned no items list`);
  return body.items as T[];
}

async function loadFromApi(): Promise<NetworkLocationsData> {
  const { apiEndpoint, getToken } = getTokenSource();
  // One token for the three calls; on a cold cache each would otherwise mint its own.
  const token = await getToken();
  const [locations, services, availabilities] = await Promise.all([
    list<ApiLists['locations'][number]>(apiEndpoint, token, LOCATIONS_PATH),
    list<ApiLists['services'][number]>(apiEndpoint, token, SERVICES_PATH),
    list<ApiLists['availabilities'][number]>(apiEndpoint, token, AVAILABILITIES_PATH),
  ]);
  return buildFromApi({ locations, services, availabilities }, STATIC);
}

export const getNetworkLocations = createNetworkLocationsSource({
  load: loadFromApi,
  fallback: () => buildFromStatic(STATIC),
  ttlMs: CACHE_TTL_MS,
  retryMs: RETRY_MS,
  timeoutMs: LOAD_TIMEOUT_MS,
});
