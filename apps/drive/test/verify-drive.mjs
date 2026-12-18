import assert from 'node:assert/strict';
import { createRequire } from 'node:module';

const require = createRequire(
  new URL('../../../node_modules/.kohra-verification/package.json', import.meta.url),
);
const { chromium } = require('playwright');
const baseUrl = process.env.KOHRA_DRIVE_URL ?? 'http://127.0.0.1:5173';
const browser = await chromium.launch({ executablePath: process.env.KOHRA_CHROMIUM });
const page = await browser.newPage({ viewport: { width: 390, height: 844 } });

try {
  const errors = [];
  const outgoing = [];
  page.on('websocket', (socket) => {
    socket.on('framesent', ({ payload }) => outgoing.push(payload.toString()));
  });
  page.on('pageerror', (error) => errors.push(error.message));
  page.on('console', (message) => {
    if (message.type() === 'error' && !message.text().startsWith('Failed to load resource:')) {
      errors.push(message.text());
    }
  });
  await page.addInitScript(() => {
    window.kohraTestSpeed = 0;
    window.kohraTestGpsEnabled = false;
    Object.defineProperty(DeviceMotionEvent, 'requestPermission', {
      value: () => Promise.resolve('granted'),
    });
    Object.defineProperty(navigator, 'share', {
      value: async (data) => {
        window.kohraTestShare = data;
      },
    });
    const sample = (callback) => {
      if (!window.kohraTestGpsEnabled) return;
      callback({
        timestamp: Date.now(),
        coords: {
          latitude: 28.07265,
          longitude: 77.03454,
          accuracy: 5,
          speed: window.kohraTestSpeed,
          heading: 180,
        },
      });
    };
    Object.defineProperties(navigator.geolocation, {
      watchPosition: {
        value: (callback) => {
          setTimeout(() => sample(callback), 0);
          return setInterval(() => sample(callback), 1000);
        },
      },
      clearWatch: { value: (id) => clearInterval(id) },
    });
  });
  await page.goto(new URL('/test/mock-drive.html?debug=1', baseUrl).href);
  await page.getByRole('button', { name: 'Agree & Continue' }).click();
  await page.getByRole('heading', { name: 'Language & Vehicle' }).waitFor();
  await page.getByRole('button', { name: 'Continue', exact: true }).click();
  await page.getByRole('button', { name: 'Start Drive Mode' }).click();
  await page.getByRole('heading', { name: 'Mount Check' }).waitFor();
  const report = page.getByRole('button', { name: 'Report crash', exact: true });
  await report.waitFor();
  await page.getByText('Live', { exact: true }).waitFor();
  await page.getByText('GPS weak', { exact: true }).waitFor();
  await page.getByText('No GPS', { exact: true }).waitFor();
  await report.click();
  await page
    .getByText('A GPS location is required for a crash alert. Emergency calling is available.')
    .waitFor();
  await page.getByRole('button', { name: 'Confirm crash' }).click();
  await page.getByRole('button', { name: 'Get help', exact: true }).click();
  assert(await page.getByRole('button', { name: 'Call 112', exact: true }).isEnabled());
  assert(await page.getByRole('button', { name: 'Send location to family' }).isDisabled());
  assert(await page.getByRole('button', { name: 'Share location' }).isDisabled());
  await page.getByRole('button', { name: 'Return to Drive Mode' }).click();
  assert(!outgoing.some((frame) => /"type":"(?:CRASH|SOS_HELP)"/.test(frame)));
  console.log(
    'Verified emergency calling is available before the first GPS fix, with no crash or SOS event published.',
  );
  await page.evaluate(() => {
    window.kohraTestGpsEnabled = true;
  });
  await page.getByText('No GPS', { exact: true }).waitFor({ state: 'hidden' });
  await page.evaluate(() => {
    window.kohraTestSpeed = 22;
  });
  await page.getByText('Touch locked above 10 km/h').waitFor();
  assert.equal(await page.getByRole('button', { name: 'Report crash', exact: true }).count(), 0);
  assert(await page.getByRole('button', { name: 'Settings', exact: true }).isDisabled());
  for (const label of ['BRAKING', 'STOPPED', 'CRASH', 'CLEAR']) {
    await page.getByRole('heading', { name: label, exact: true }).waitFor({ timeout: 55_000 });
    console.log(`Verified mock alert: ${label}`);
  }
  await page.evaluate(() => {
    window.kohraTestSpeed = 0;
  });
  await page.getByRole('button', { name: 'Record trace', exact: true }).click();
  await page.getByRole('combobox', { name: 'Matched road' }).selectOption('1334567960001');
  await page.getByRole('spinbutton', { name: 'Speed (km/h)' }).fill('80');
  await page.getByRole('button', { name: 'Start route replay' }).click();
  await page.getByText('SIMULATED', { exact: true }).waitFor();
  await page.getByText('Touch locked above 10 km/h').waitFor();
  assert(await page.getByRole('button', { name: 'Stop route replay' }).isDisabled());
  await page.getByRole('button', { name: 'Stop route replay' }).click({ timeout: 35_000 });
  await page.getByText('SIMULATED', { exact: true }).waitFor({ state: 'hidden' });
  await page.getByRole('button', { name: 'Stop trace', exact: true }).click();
  const samples = page.getByText(/Recorded samples [1-9]\d*/);
  await samples.waitFor();
  console.log('Verified 80 km/h route replay, speed lock, endpoint stop, and trace capture.');

  await report.click({ timeout: 30_000 });
  await page
    .getByText('Report a crash now? Nearby followers and responders will be alerted.')
    .waitFor();
  await page.getByRole('button', { name: 'Confirm crash' }).click();
  const ok = page.getByRole('button', { name: "I'm OK", exact: true });
  await ok.waitFor();
  await page.evaluate(() => {
    window.kohraTestSpeed = 22;
  });
  await page.getByRole('button', { name: 'Get help', exact: true }).evaluate((button) => {
    return new Promise((resolve, reject) => {
      if (button.disabled) return resolve();
      const observer = new MutationObserver(() => {
        if (button.disabled) {
          observer.disconnect();
          resolve();
        }
      });
      observer.observe(button, { attributes: true, attributeFilter: ['disabled'] });
      setTimeout(() => {
        observer.disconnect();
        reject(new Error('Get help stayed enabled above the speed lock'));
      }, 10_000);
    });
  });
  assert(await ok.isEnabled());
  await ok.click();

  await page.evaluate(() => {
    window.kohraTestSpeed = 0;
  });
  await report.click();
  await page.getByRole('button', { name: 'Confirm crash' }).click();
  await ok.waitFor();
  await page.getByRole('heading', { name: 'Emergency SOS' }).waitFor({ timeout: 20_000 });
  await page.getByRole('button', { name: 'Share location' }).click();
  const shared = await page.evaluate(() => window.kohraTestShare);
  assert.match(shared.url, /^https:\/\/maps\.google\.com\/\?q=/);
  await page.getByRole('button', { name: 'Return to Drive Mode' }).click();
  await page.reload();
  await page.getByRole('button', { name: 'Resume Drive Mode' }).waitFor();
  await samples.waitFor();
  assert.deepEqual(errors, []);
  console.log(
    'Verified onboarding, mount check, GPS recovery, crash cancellation, SOS countdown, location share, and Resume with zero browser runtime errors.',
  );
} catch (error) {
  console.error(
    await page
      .locator('main')
      .innerText()
      .catch(() => 'Drive page unavailable'),
  );
  throw error;
} finally {
  await browser.close();
}
