import { describe, expect, it } from 'vitest';
import { restorePersistedDriveData } from '../src/adapters/storage';

describe('drive storage restore', () => {
  it('FR-RES-02 fills a missing hazard cache so init can read clusters', () => {
    const restored = restorePersistedDriveData({
      onboarded: true,
      locale: 'en-IN',
      profile: 'CAR',
    });
    expect(restored.hazardCache).toEqual({ clusters: [], fast: [] });
    expect(restored.traces).toEqual([]);
    expect(restored.outbox).toEqual([]);
    expect(restored.onboarded).toBe(true);
  });
});
