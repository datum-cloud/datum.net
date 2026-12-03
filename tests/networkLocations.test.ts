// /locations tells visitors and their agents which Datum service runs in which city.
// A wrong tick promises a region the portal won't offer, so these tests pin down the
// availability rule (the one the service-catalog operator uses, minus the location-class
// check) and that the page keeps working, from locations.json, when the API can't be read.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  buildFromApi,
  buildFromStatic,
  createNetworkLocationsSource,
  regionBySlug,
  type ApiLists,
  type ApiLocation,
  type NetworkLocationsData,
  type StaticLocation,
} from '../src/libs/networkLocations.ts';

const STATIC: StaticLocation[] = [
  {
    regionCode: 'us-east-1',
    metro: 'Ashburn',
    group: 'NA',
    mapX: 24.75,
    mapY: 44.55,
    services: ['networking-datumapis-com', 'compute'],
  },
  {
    regionCode: 'ae-north-1',
    metro: 'Dubai',
    group: 'MEA',
    mapX: 62.82,
    mapY: 52.74,
    services: ['networking-datumapis-com'],
  },
];

function location(
  name: string,
  country: string,
  overrides: Partial<ApiLocation> = {}
): ApiLocation {
  return {
    metadata: { name },
    spec: {
      locationClassRef: { name: 'datum-managed' },
      topology: {
        'topology.datum.net/city': `City of ${name}`,
        'topology.datum.net/country-code': country,
      },
    },
    status: { conditions: [{ type: 'Ready', status: 'True' }] },
    ...overrides,
  };
}

const available = (service: string, loc: string, status = 'True') => ({
  spec: { serviceRef: { name: service }, locationRef: { name: loc } },
  status: { conditions: [{ type: 'Available', status }] },
});

const published = (name: string, displayName: string, phase = 'Published') => ({
  metadata: { name },
  spec: { displayName, phase },
});

const quiet = () => {};

test('a service is ticked only where its availability record says Available', () => {
  const lists: ApiLists = {
    locations: [location('us-east-1', 'US'), location('ae-north-1', 'AE')],
    services: [published('compute', 'Compute')],
    availabilities: [
      available('compute', 'us-east-1'),
      available('compute', 'ae-north-1', 'False'),
    ],
  };
  const data = buildFromApi(lists, STATIC, quiet);
  const byCode = Object.fromEntries(data.locations.map((l) => [l.regionCode, l.services]));
  assert.deepEqual(byCode['us-east-1'], ['compute']);
  // A record that exists but is not Available must not promise the service.
  assert.deepEqual(byCode['ae-north-1'], []);
});

test('locations that are not Ready or not datum-managed are left out', () => {
  const notReady = location('us-east-2', 'US', {
    status: { conditions: [{ type: 'Ready', status: 'False' }] },
  });
  const customer = location('us-west-9', 'US', {
    spec: { locationClassRef: { name: 'self-managed' }, topology: {} },
  });
  const data = buildFromApi(
    {
      locations: [location('us-east-1', 'US'), notReady, customer],
      services: [],
      availabilities: [],
    },
    STATIC,
    quiet
  );
  assert.deepEqual(
    data.locations.map((l) => l.regionCode),
    ['us-east-1']
  );
});

test('Draft services (Colocation, Metal) stay hidden even where they have records', () => {
  const data = buildFromApi(
    {
      locations: [location('us-east-1', 'US')],
      services: [published('compute', 'Compute'), published('metal', 'Bare Metal', 'Draft')],
      availabilities: [available('compute', 'us-east-1'), available('metal', 'us-east-1')],
    },
    STATIC,
    quiet
  );
  assert.deepEqual(
    data.services.map((s) => s.id),
    ['compute']
  );
  assert.deepEqual(data.locations[0].services, ['compute']);
});

test('only the services the website lists are shown, with its labels, in column order', () => {
  // Production publishes nine services; Billing, AI Assistant and IPAM are not tied to a
  // location, and Bare Metal and Colocation are not announced on the website yet. A
  // Published service with availability records must still stay off a public page until
  // it is added to the website's list.
  const data = buildFromApi(
    {
      locations: [location('us-east-1', 'US')],
      services: [
        published('billing-miloapis-com', 'Billing'),
        published('metal', 'Bare Metal'),
        published('compute', 'Compute'),
        published('networking-datumapis-com', 'Network Services'),
      ],
      availabilities: [
        available('billing-miloapis-com', 'us-east-1'),
        available('metal', 'us-east-1'),
        available('compute', 'us-east-1'),
      ],
    },
    STATIC,
    quiet
  );
  assert.deepEqual(
    data.services.map((s) => s.label),
    ['Networking / ALB', 'Compute']
  );
  assert.deepEqual(data.locations[0].services, ['compute']);
});

test('the region comes from the country code, and city names and pins from locations.json', () => {
  const warnings: string[] = [];
  const data = buildFromApi(
    {
      locations: [
        location('us-east-1', 'US'),
        location('mx-central-1', 'MX'),
        location('xx-1', 'ZZ'),
      ],
      services: [],
      availabilities: [],
    },
    STATIC,
    (m) => warnings.push(m)
  );
  const byCode = Object.fromEntries(data.locations.map((l) => [l.regionCode, l]));
  assert.equal(byCode['us-east-1'].city, 'Ashburn');
  assert.equal(byCode['us-east-1'].mapX, 24.75);
  // Mexico is North America on a map but LATAM commercially.
  assert.equal(byCode['mx-central-1'].group, 'LATAM');
  assert.equal(byCode['mx-central-1'].city, 'City of mx-central-1');
  assert.equal(byCode['mx-central-1'].mapX, undefined);
  // A new country must be noticed, not silently dropped.
  assert.equal(byCode['xx-1'].group, 'Other');
  assert.ok(warnings.some((w) => w.includes('"ZZ"')));
  assert.ok(warnings.some((w) => w.includes('mx-central-1')));
});

test('the static fallback lists the shown services locations.json mentions, in column order', () => {
  const withUnlisted: StaticLocation[] = [
    { ...STATIC[0], services: [...STATIC[0].services, 'billing-miloapis-com'] },
    STATIC[1],
  ];
  const data = buildFromStatic(withUnlisted);
  assert.equal(data.source, 'static');
  assert.deepEqual(
    data.services.map((s) => s.id),
    ['networking-datumapis-com', 'compute']
  );
  assert.deepEqual(
    data.locations.map((l) => l.city),
    ['Ashburn', 'Dubai']
  );
  // A service the website does not list is dropped from the cities too, not just the picker.
  assert.deepEqual(data.locations[0].services, ['networking-datumapis-com', 'compute']);
});

test('regionBySlug finds a region page and rejects anything else', () => {
  assert.equal(regionBySlug('na')?.key, 'NA');
  assert.equal(regionBySlug('APAC')?.key, 'APAC');
  assert.equal(regionBySlug('mars'), undefined);
});

const fromApi: NetworkLocationsData = { ...buildFromStatic(STATIC), source: 'api' };
const TIMES = { ttlMs: 1000, retryMs: 100, timeoutMs: 50 };

test('the API result is reused until it expires', async () => {
  let now = 0;
  let loads = 0;
  const get = createNetworkLocationsSource({
    load: async () => {
      loads += 1;
      return fromApi;
    },
    fallback: () => buildFromStatic(STATIC),
    ...TIMES,
    now: () => now,
    log: quiet,
  });
  await Promise.all([get(), get()]);
  assert.equal(loads, 1, 'concurrent page views share one load');
  now = 999;
  await get();
  assert.equal(loads, 1);
  now = 1000;
  await get();
  assert.equal(loads, 2);
});

test('when the API fails, the page gets locations.json and the failure is logged', async () => {
  const warnings: string[] = [];
  let now = 0;
  let loads = 0;
  const get = createNetworkLocationsSource({
    load: async () => {
      loads += 1;
      throw new Error('locations is forbidden (403)');
    },
    fallback: () => buildFromStatic(STATIC),
    ...TIMES,
    now: () => now,
    log: (m) => warnings.push(m),
  });
  const data = await get();
  assert.equal(data.source, 'static');
  assert.equal(data.locations.length, 2);
  assert.match(warnings[0], /locations\.json.*403/);
  // A missing permission is not retried on every view, only after retryMs.
  await get();
  assert.equal(loads, 1);
  now = 100;
  await get();
  assert.equal(loads, 2);
});

test('a failure after a good read keeps serving the API data, not the older locations.json', async () => {
  let now = 0;
  let fail = false;
  const get = createNetworkLocationsSource({
    load: async () => {
      if (fail) throw new Error('503');
      return fromApi;
    },
    fallback: () => buildFromStatic(STATIC),
    ...TIMES,
    now: () => now,
    log: quiet,
  });
  assert.equal((await get()).source, 'api');
  fail = true;
  now = 1000;
  assert.equal((await get()).source, 'api');
});

test('an API that never answers falls back instead of hanging every page view', async () => {
  const get = createNetworkLocationsSource({
    load: () => new Promise<NetworkLocationsData>(() => {}),
    fallback: () => buildFromStatic(STATIC),
    ...TIMES,
    log: quiet,
  });
  assert.equal((await get()).source, 'static');
});

test('an API answer with no locations or no services is a failure, not an empty page', async () => {
  for (const empty of [{ locations: [] }, { services: [] }]) {
    const get = createNetworkLocationsSource({
      load: async () => ({ ...fromApi, ...empty }),
      fallback: () => buildFromStatic(STATIC),
      ...TIMES,
      log: quiet,
    });
    assert.equal((await get()).source, 'static');
  }
});

test('names that are not Kubernetes names are dropped, since they end up in page scripts', () => {
  const data = buildFromApi(
    {
      locations: [location('us-east-1', 'US'), location("x');alert(1);//", 'US')],
      services: [published('compute', 'Compute'), published("c'", 'Bad')],
      availabilities: [available('compute', 'us-east-1')],
    },
    STATIC,
    quiet
  );
  assert.deepEqual(
    data.locations.map((l) => l.regionCode),
    ['us-east-1']
  );
  assert.deepEqual(
    data.services.map((s) => s.id),
    ['compute']
  );
});

test('a location whose country is unmapped keeps its region from locations.json', () => {
  const data = buildFromApi(
    { locations: [location('ae-north-1', 'QQ')], services: [], availabilities: [] },
    STATIC,
    quiet
  );
  assert.equal(data.locations[0].group, 'MEA');
});
