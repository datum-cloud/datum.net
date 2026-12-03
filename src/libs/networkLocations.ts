// Which Datum services run in which network location, for /locations and its region
// pages. The platform API (Locations, Services, ServiceAvailabilities) is the source;
// src/data/locations.json is the fallback and holds what the API does not: map pin
// positions and the city names the website shows.
// No local imports, so node --test can load this file directly.

export interface Region {
  /** Group key used in the data, e.g. "NA". */
  key: string;
  /** URL segment of the region page, e.g. "na". */
  slug: string;
  name: string;
}

// Commercial regions, not strict continents: Mexico belongs in LATAM.
export const REGIONS: readonly Region[] = [
  { key: 'NA', slug: 'na', name: 'North America' },
  { key: 'LATAM', slug: 'latam', name: 'Latin America' },
  { key: 'EU', slug: 'eu', name: 'Europe' },
  { key: 'MEA', slug: 'mea', name: 'Middle East & Africa' },
  { key: 'APAC', slug: 'apac', name: 'Asia Pacific' },
];

/** Country codes beyond today's locations are listed so a new one lands in the right region. */
const REGION_BY_COUNTRY: Record<string, string> = {
  US: 'NA',
  CA: 'NA',
  BR: 'LATAM',
  CL: 'LATAM',
  MX: 'LATAM',
  AR: 'LATAM',
  CO: 'LATAM',
  PE: 'LATAM',
  GB: 'EU',
  DE: 'EU',
  NL: 'EU',
  FR: 'EU',
  IE: 'EU',
  ES: 'EU',
  IT: 'EU',
  SE: 'EU',
  PL: 'EU',
  AE: 'MEA',
  ZA: 'MEA',
  SA: 'MEA',
  IL: 'MEA',
  NG: 'MEA',
  KE: 'MEA',
  EG: 'MEA',
  IN: 'APAC',
  SG: 'APAC',
  JP: 'APAC',
  AU: 'APAC',
  KR: 'APAC',
  HK: 'APAC',
  ID: 'APAC',
  NZ: 'APAC',
};

export interface NetworkService {
  /** Service.metadata.name in the API, e.g. "compute". */
  id: string;
  label: string;
  /** Name in src/utils/iconMap.ts. */
  icon: string;
}

// The website's labels, in column order. The API display names ("Network Services")
// are also used by the portal and invoices, so the website renames here instead.
// A published service missing from this list still shows, after these, with its API name.
const SERVICE_DISPLAY: readonly NetworkService[] = [
  { id: 'networking-datumapis-com', label: 'Networking / ALB', icon: 'network' },
  { id: 'dns-networking-miloapis-com', label: 'DNS', icon: 'globe' },
  { id: 'compute', label: 'Compute', icon: 'computer' },
  { id: 'connect-datumapis-com', label: 'Connect', icon: 'cable' },
];
const DEFAULT_SERVICE_ICON = 'server';

export interface NetworkLocation {
  regionCode: string;
  city: string;
  /** Region key, or "Other" when the country is not in REGION_BY_COUNTRY. */
  group: string;
  /** Pin position on the map image, in percent. Absent when no position is known. */
  mapX?: number;
  mapY?: number;
  /** Ids of the services available here. */
  services: string[];
}

export interface NetworkLocationsData {
  services: NetworkService[];
  locations: NetworkLocation[];
  source: 'api' | 'static';
}

/** One entry of src/data/locations.json. */
export interface StaticLocation {
  regionCode: string;
  metro: string;
  group: string;
  mapX: number;
  mapY: number;
  services: string[];
}

interface Condition {
  type: string;
  status: string;
}

export interface ApiLocation {
  metadata: { name: string };
  spec: {
    locationClassRef?: { name: string };
    topology?: Record<string, string>;
  };
  status?: { conditions?: Condition[] };
}

export interface ApiService {
  metadata: { name: string };
  spec: { displayName?: string; phase?: string };
}

export interface ApiServiceAvailability {
  spec: { serviceRef: { name: string }; locationRef: { name: string } };
  status?: { conditions?: Condition[] };
}

export interface ApiLists {
  locations: ApiLocation[];
  services: ApiService[];
  availabilities: ApiServiceAvailability[];
}

type Log = (message: string) => void;

const K8S_NAME = /^[a-z0-9]([-a-z0-9.]*[a-z0-9])?$/;

const isTrue = (conditions: Condition[] | undefined, type: string): boolean =>
  conditions?.some((c) => c.type === type && c.status === 'True') ?? false;

export function regionBySlug(slug: string): Region | undefined {
  return REGIONS.find((region) => region.slug === slug.toLowerCase());
}

function serviceOrder(id: string): number {
  const index = SERVICE_DISPLAY.findIndex((s) => s.id === id);
  return index === -1 ? SERVICE_DISPLAY.length : index;
}

function sortServices(services: NetworkService[]): NetworkService[] {
  return [...services].sort(
    (a, b) => serviceOrder(a.id) - serviceOrder(b.id) || a.label.localeCompare(b.label)
  );
}

function describeService(id: string, apiName?: string): NetworkService {
  const known = SERVICE_DISPLAY.find((s) => s.id === id);
  return known ?? { id, label: apiName || id, icon: DEFAULT_SERVICE_ICON };
}

function byCity(a: NetworkLocation, b: NetworkLocation): number {
  return a.city.localeCompare(b.city);
}

/** The fallback: services are the ones the static locations list, in column order. */
export function buildFromStatic(staticLocations: readonly StaticLocation[]): NetworkLocationsData {
  const ids = new Set(staticLocations.flatMap((loc) => loc.services));
  return {
    services: sortServices([...ids].map((id) => describeService(id))),
    locations: staticLocations
      .map((loc) => ({
        regionCode: loc.regionCode,
        city: loc.metro,
        group: loc.group,
        mapX: loc.mapX,
        mapY: loc.mapY,
        services: [...loc.services],
      }))
      .sort(byCity),
    source: 'static',
  };
}

/**
 * Join the three API lists. A service shows at a location when the location is Ready
 * and the service has an Available ServiceAvailability there. Only Published services
 * and datum-managed locations are listed. The service-catalog operator also checks the
 * ServiceConfiguration's location classes; that check is skipped on purpose, because
 * DNS declares none and would show as unavailable everywhere.
 */
export function buildFromApi(
  lists: ApiLists,
  staticLocations: readonly StaticLocation[],
  log: Log = console.warn
): NetworkLocationsData {
  // Names end up inside Alpine expressions on the page, so only Kubernetes names
  // (DNS-1123: lowercase letters, digits, "-" and ".") are let through.
  const validName = (kind: string, name: string): boolean => {
    if (K8S_NAME.test(name)) return true;
    log(`[networkLocations] Skipping ${kind} with an unexpected name: ${JSON.stringify(name)}`);
    return false;
  };
  const published = lists.services.filter(
    (s) => s.spec.phase === 'Published' && validName('service', s.metadata.name)
  );
  const publishedIds = new Set(published.map((s) => s.metadata.name));
  const up = new Set(
    lists.availabilities
      .filter((a) => isTrue(a.status?.conditions, 'Available'))
      .map((a) => `${a.spec.serviceRef.name}/${a.spec.locationRef.name}`)
  );
  const staticByCode = new Map(staticLocations.map((loc) => [loc.regionCode, loc]));

  const locations = lists.locations
    .filter((l) => l.spec.locationClassRef?.name === 'datum-managed')
    .filter((l) => isTrue(l.status?.conditions, 'Ready'))
    .filter((l) => validName('location', l.metadata.name))
    .map((l): NetworkLocation => {
      const regionCode = l.metadata.name;
      const topology = l.spec.topology ?? {};
      const countryCode = topology['topology.datum.net/country-code'] ?? '';
      const known = staticByCode.get(regionCode);
      // "Other" is not one of the page's columns: the location is only on the map and in
      // /locations.md until its country is added to REGION_BY_COUNTRY.
      let group = REGION_BY_COUNTRY[countryCode.toUpperCase()] ?? known?.group;
      if (!group) {
        log(`[networkLocations] ${regionCode}: country code "${countryCode}" has no region`);
        group = 'Other';
      }
      if (!known) {
        log(`[networkLocations] ${regionCode} is not in locations.json, so it has no map pin`);
      }
      return {
        regionCode,
        city: known?.metro ?? topology['topology.datum.net/city'] ?? regionCode,
        group,
        mapX: known?.mapX,
        mapY: known?.mapY,
        services: [...publishedIds].filter((id) => up.has(`${id}/${regionCode}`)),
      };
    })
    .sort(byCity);

  return {
    services: sortServices(
      published.map((s) => describeService(s.metadata.name, s.spec.displayName))
    ),
    locations,
    source: 'api',
  };
}

interface SourceOptions {
  /** Reads the API. Throws when it cannot. */
  load: () => Promise<NetworkLocationsData>;
  fallback: () => NetworkLocationsData;
  ttlMs: number;
  /** How long a failed read is reused before the API is tried again. */
  retryMs: number;
  /** A load that has not finished by then counts as failed, so no page view hangs. */
  timeoutMs: number;
  now?: () => number;
  log?: Log;
}

function withTimeout<T>(promise: Promise<T>, ms: number): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new Error(`no answer within ${ms} ms`)), ms);
  });
  return Promise.race([promise, timeout]).finally(() => clearTimeout(timer));
}

/**
 * Return a function that resolves to the locations data, reusing an API read for ttlMs.
 * When the API fails, the last good API read is served, or the fallback when there is
 * none, and the API is tried again after retryMs; so a missing permission does not cost
 * an API round trip on every page view. Concurrent callers share one load.
 */
export function createNetworkLocationsSource({
  load,
  fallback,
  ttlMs,
  retryMs,
  timeoutMs,
  now = Date.now,
  log = console.warn,
}: SourceOptions): () => Promise<NetworkLocationsData> {
  let cached: { data: NetworkLocationsData; expiresAt: number } | undefined;
  let lastGood: NetworkLocationsData | undefined;
  let pending: Promise<NetworkLocationsData> | undefined;

  const refresh = async (): Promise<NetworkLocationsData> => {
    try {
      const data = await withTimeout(load(), timeoutMs);
      if (data.locations.length === 0) throw new Error('the API returned no locations');
      if (data.services.length === 0) throw new Error('the API returned no published services');
      lastGood = data;
      cached = { data, expiresAt: now() + ttlMs };
      return data;
    } catch (error) {
      const reason = error instanceof Error ? error.message : String(error);
      const data = lastGood ?? fallback();
      const using = lastGood ? 'the last API read' : 'locations.json';
      log(`[networkLocations] Using ${using}, the API could not be read: ${reason}`);
      cached = { data, expiresAt: now() + retryMs };
      return data;
    }
  };

  return () => {
    if (cached && now() < cached.expiresAt) return Promise.resolve(cached.data);
    pending ??= refresh().finally(() => {
      pending = undefined;
    });
    return pending;
  };
}
