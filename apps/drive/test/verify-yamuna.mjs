import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { config, RoadTile, topics } from '@kohra/core/contracts';
import { fakeStep, ulid } from '../../../tools/fake-hazards/src/scenario.ts';
import { startBroker } from '../../../tools/mock/src/broker.ts';
import { decodePolyline6, segmentBearingDeg, segmentDistanceM } from '../src/adapters/polyline6.ts';

const requirePlaywright = createRequire(
  new URL('../../../node_modules/.kohra-verification/package.json', import.meta.url),
);
const requireMock = createRequire(new URL('../../../tools/mock/package.json', import.meta.url));
const { chromium } = requirePlaywright('playwright');
const { connectAsync } = requireMock('mqtt');

const tile = RoadTile.parse(
  JSON.parse(await readFile(new URL('../../../data/tiles/v1/tszk9.json', import.meta.url), 'utf8')),
);
const way = tile.ways.find(({ id }) => id === 193932122);
assert(way);
assert(way.n === 'Yamuna Expressway');
assert(way.o === 1);
const points = decodePolyline6(way.g);
const start = points[0];
assert(start);
const replayKmh = 80;
const speedMs = replayKmh / 3.6;
const expectedLeadM = speedMs * config.rel.leadS.CAR.RED;
const metresPerFix = (speedMs * config.gps.intervalMs) / 1000;
const hazardDistanceM = expectedLeadM + 12.5 * metresPerFix;

function positionAt(distanceM) {
  let remainingM = distanceM;
  for (let i = 1; i < points.length; i += 1) {
    const from = points[i - 1];
    const to = points[i];
    const spanM = segmentDistanceM(from, to);
    if (remainingM <= spanM && spanM > 0) {
      return {
        lat: from.lat + ((to.lat - from.lat) * remainingM) / spanM,
        lon: from.lon + ((to.lon - from.lon) * remainingM) / spanM,
        hdg: segmentBearingDeg(from, to),
      };
    }
    remainingM -= spanM;
  }
  throw new Error('The Yamuna fixture way is too short for the stop location');
}

const broker = await startBroker({ tcpPort: 0, wsPort: 0 });
let publisher;
let browser;
try {
  publisher = await connectAsync(`mqtt://127.0.0.1:${broker.tcpPort}`);
  const now = Date.now();
  const hazard = fakeStep(
    {
      ...positionAt(hazardDistanceM),
      stage: 'local',
      road: {
        way: way.id,
        dir: 1,
        cls: 'motorway',
        layer: way.l,
        s: hazardDistanceM,
        name: way.n,
      },
    },
    ulid(now),
    1,
    1,
    now,
    now,
  );
  await publisher.publishAsync(topics.state('local', hazard.gh5), JSON.stringify(hazard.state), {
    qos: 1,
    retain: true,
  });

  browser = await chromium.launch({ executablePath: process.env.KOHRA_CHROMIUM });
  const page = await browser.newPage({ viewport: { width: 390, height: 844 } });
  const errors = [];
  page.on('pageerror', (error) => errors.push(error.message));
  await page.addInitScript(
    ({ position, wsPort }) => {
      const NativeSocket = window.WebSocket;
      window.WebSocket = class extends NativeSocket {
        constructor(url, protocols) {
          const target = new URL(url, window.location.href);
          if (target.hostname === 'localhost' && target.port === '9001')
            target.port = String(wsPort);
          super(target, protocols);
        }
      };
      Object.defineProperty(DeviceMotionEvent, 'requestPermission', {
        value: () => Promise.resolve('granted'),
      });
      Object.defineProperties(navigator.geolocation, {
        watchPosition: {
          value: (onFix) => {
            const emit = () =>
              onFix({
                timestamp: Date.now(),
                coords: {
                  latitude: position.lat,
                  longitude: position.lon,
                  accuracy: 5,
                  speed: 0,
                  heading: null,
                },
              });
            setTimeout(emit, 0);
            return setInterval(emit, 1000);
          },
        },
        clearWatch: { value: (id) => clearInterval(id) },
      });
    },
    { position: start, wsPort: broker.wsPort },
  );

  const baseUrl = process.env.KOHRA_DRIVE_URL ?? 'http://127.0.0.1:5173';
  await page.goto(new URL('/?debug=1', baseUrl).href);
  await page.getByRole('button', { name: 'Agree & Continue' }).click();
  await page.getByRole('button', { name: 'Continue', exact: true }).click();
  await page.getByRole('button', { name: 'Start Drive Mode' }).click();
  await page.getByRole('button', { name: 'Report crash', exact: true }).waitFor();
  await page.getByText(/RED STOPPED.*speed</).waitFor();
  await page.getByRole('combobox', { name: 'Matched road' }).selectOption(String(way.id));
  await page.getByRole('spinbutton', { name: 'Speed (km/h)' }).fill(String(replayKmh));
  await page.getByRole('button', { name: 'Start route replay' }).click();
  await page.getByText(`Matched road ${way.id} / 1`).waitFor();
  const red = page
    .getByRole('alert')
    .filter({ has: page.getByRole('heading', { name: 'STOPPED', exact: true }) });
  await red.waitFor();
  const distanceM = Number.parseInt(await red.locator('.distance').innerText(), 10);
  assert(
    distanceM <= Math.ceil(expectedLeadM) && distanceM >= Math.floor(expectedLeadM - metresPerFix),
    `First Yamuna Red alert was ${distanceM} m, expected within one GPS fix of ${Math.round(expectedLeadM)} m`,
  );
  assert.deepEqual(errors, []);
  console.log(
    `FR-SIM-09 Yamuna Red started at ${distanceM} m at ${replayKmh} km/h (target ${Math.round(expectedLeadM)} m).`,
  );
} finally {
  await browser?.close();
  await publisher?.endAsync();
  await broker.close();
}
