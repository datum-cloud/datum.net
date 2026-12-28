// Which Datum services run in which network location, for /locations and its region
// pages. src/data/locations.json is the public catalog: only the cities listed there are
// shown, with its names, regions and map pins, so a new location needs a reviewed
// website change before it is published. The platform API (Locations, Services,
// ServiceAvailabilities) says which services run in those cities; locations.json is also
// the fallback when the API cannot be read.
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

export interface NetworkService {
  /** Service.metadata.name in the API, e.g. "compute". */
  id: string;
  label: string;
  /** Name in src/utils/iconMap.ts. */
  icon: string;
}

// The services the website shows, with its labels, in column order. Only these appear:
// the API also publishes services that are not tied to a location (Billing, AI Assistant,
// IP Address Management) and ones not announced on the website yet (Bare Metal,
// Colocation). To show a new service, add it here. The API display names ("Network
// Services") are also used by the portal and invoices, so the website renames here.
const SERVICE_DISPLAY: readonly NetworkService[] = [
  { id: 'networking-datumapis-com', label: 'Networking / ALB', icon: 'network' },
  { id: 'dns-networking-miloapis-com', label: 'DNS', icon: 'globe' },
  { id: 'compute', label: 'Compute', icon: 'computer' },
  { id: 'connect-datumapis-com', label: 'Connect', icon: 'cable' },
];

export interface NetworkLocation {
  regionCode: string;
  city: string;
  /** Region key, e.g. "NA". */
  group: string;
  /** Pin position on the map image, in percent. */
  mapX: number;
  mapY: number;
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
  latitude: number;
  longitude: number;
  /** Hand-placed pin, in percent of the map image. Leave both out to have it computed. */
  mapX?: number;
  mapY?: number;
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

/** The website's services among these ids, in column order. */
function shownServices(ids: ReadonlySet<string>): NetworkService[] {
  return SERVICE_DISPLAY.filter((s) => ids.has(s.id));
}

function byCity(a: NetworkLocation, b: NetworkLocation): number {
  return a.city.localeCompare(b.city);
}

// world-map-dots.png is a Mercator map drawn as a grid of dots. These values are in pixels
// of that image, found by matching its dots to the real coastlines; measure them again if
// the image is replaced.
const MAP_IMAGE = {
  width: 2108,
  height: 1200,
  /** Where latitude 0, longitude 0 falls. */
  originX: 1000.9,
  originY: 782.8,
  pxPerDegree: 5.87,
  /** Center of the top-left grid position, and the distance between dots. */
  gridX: 30.2,
  gridY: 26.7,
  gridStep: 16.38,
};

/**
 * Pin position for a place, in percent of the map image, moved to the nearest grid
 * position so the pin lines up with the dots. The map is stylized: expect the pin within
 * about two dots of where a designer would put it.
 */
export function projectToMap(latitude: number, longitude: number): { mapX: number; mapY: number } {
  const { width, height, originX, originY, pxPerDegree, gridX, gridY, gridStep } = MAP_IMAGE;
  const toDegrees = 180 / Math.PI;
  const mercatorY =
    Math.log(Math.tan(Math.PI / 4 + latitude / toDegrees / 2)) * toDegrees * pxPerDegree;
  const snap = (px: number, start: number): number =>
    start + Math.round((px - start) / gridStep) * gridStep;
  const percent = (px: number, size: number): number => Number(((px / size) * 100).toFixed(2));
  return {
    mapX: percent(snap(originX + longitude * pxPerDegree, gridX), width),
    mapY: percent(snap(originY - mercatorY, gridY), height),
  };
}

/** The hand-placed pin when the entry has one, otherwise the computed one. */
function pinPosition(loc: StaticLocation): { mapX: number; mapY: number } {
  const { mapX, mapY } = loc;
  if (mapX !== undefined && mapY !== undefined) return { mapX, mapY };
  return projectToMap(loc.latitude, loc.longitude);
}

/** The fallback: services are the shown ones the static locations list, in column order. */
export function buildFromStatic(staticLocations: readonly StaticLocation[]): NetworkLocationsData {
  const services = shownServices(new Set(staticLocations.flatMap((loc) => loc.services)));
  const shownIds = new Set(services.map((s) => s.id));
  return {
    services,
    locations: staticLocations
      .map((loc) => ({
        regionCode: loc.regionCode,
        city: loc.metro,
        group: loc.group,
        ...pinPosition(loc),
        services: loc.services.filter((id) => shownIds.has(id)),
      }))
      .sort(byCity),
    source: 'static',
  };
}

/**
 * Join the three API lists. A service shows at a location when the location is Ready
 * and the service has an Available ServiceAvailability there. Only Published services
 * and datum-managed locations in the public catalog (staticLocations) are listed: the
 * API can take a catalog city off the page or change its ticks, but never add a city. The service-catalog operator also checks the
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
  const services = shownServices(
    new Set(
      lists.services
        .filter((s) => s.spec.phase === 'Published' && validName('service', s.metadata.name))
        .map((s) => s.metadata.name)
    )
  );
  const up = new Set(
    lists.availabilities
      .filter((a) => isTrue(a.status?.conditions, 'Available'))
      .map((a) => `${a.spec.serviceRef.name}/${a.spec.locationRef.name}`)
  );
  const catalog = new Map(staticLocations.map((loc) => [loc.regionCode, loc]));
  // Logged so a location that is live but not yet on the website gets noticed.
  const inCatalog = (name: string): boolean => {
    if (catalog.has(name)) return true;
    log(`[networkLocations] ${name} is not in locations.json, so it is not shown`);
    return false;
  };

  const locations = lists.locations
    .filter((l) => l.spec.locationClassRef?.name === 'datum-managed')
    .filter((l) => isTrue(l.status?.conditions, 'Ready'))
    .filter((l) => validName('location', l.metadata.name) && inCatalog(l.metadata.name))
    .map((l): NetworkLocation => {
      const known = catalog.get(l.metadata.name)!;
      return {
        regionCode: known.regionCode,
        city: known.metro,
        group: known.group,
        ...pinPosition(known),
        services: services.map((s) => s.id).filter((id) => up.has(`${id}/${known.regionCode}`)),
      };
    })
    .sort(byCity);

  return {
    services,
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
