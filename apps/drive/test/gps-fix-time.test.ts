import { describe, expect, it } from 'vitest';
import { gpsFixTimeMs } from '../src/adapters/location';

describe('GPS fix timestamps', () => {
  const receivedAtMs = 1_797_728_900_000;

  it('FR-RES-01 keeps a Unix-epoch GPS timestamp', () => {
    expect(gpsFixTimeMs(receivedAtMs - 1500, receivedAtMs)).toBe(receivedAtMs - 1500);
  });

  it('FR-RES-01 replaces a high-res timer stamp with the phone receipt time', () => {
    expect(gpsFixTimeMs(12_345.6, receivedAtMs)).toBe(receivedAtMs);
  });

  it('FR-RES-01 replaces a missing GPS timestamp with the phone receipt time', () => {
    expect(gpsFixTimeMs(0, receivedAtMs)).toBe(receivedAtMs);
  });
});
