import { afterEach, describe, expect, it, vi } from 'vitest';
import { sosAdapter } from '../src/adapters/browser';

describe('SOS handoff', () => {
  afterEach(() => vi.unstubAllGlobals());

  it.each([
    { device: 'iPhone', platform: 'iPhone', touches: 5, separator: '&' },
    { device: 'Macintosh', platform: 'MacIntel', touches: 5, separator: '&' },
    { device: 'Android', platform: 'Linux armv8l', touches: 5, separator: '?' },
  ])(
    'FR-SOS-04 writes the native SMS body parameter for $device',
    ({ device, platform, touches, separator }) => {
      vi.stubGlobal('navigator', { userAgent: device, platform, maxTouchPoints: touches });
      const body = 'KOHRA SOS: https://maps.google.com/?q=12.34,56.78';
      const href = sosAdapter.buildSmsHref(['+910000000000', '+910000000001'], body);
      expect(href).toBe(
        `sms:+910000000000,+910000000001${separator}body=${encodeURIComponent(body)}`,
      );
      expect(sosAdapter.buildTelHref()).toBe('tel:112');
    },
  );
});
