import { describe, expect, it } from 'vitest';
import { eachExpiryPage, readExpiryHit } from './expiry';

const HOME = 'ttnfv';
const ID = 'C-01JFX7Q8M3K2W9V4T6R1Y5Z0AB';

describe('expiry index', () => {
  it('NFR-08 an expiry row that fails schema throws without the payload', () => {
    const item = { PK: 'TILE#not-a-tile', SK: `CL#${ID}`, lat: 28.07121, did: 'device-1' };
    expect(() => readExpiryHit(item)).toThrow(/^expiry item failed schema$/);
    try {
      readExpiryHit(item);
    } catch (err) {
      const message = err instanceof Error ? err.message : '';
      expect(message).not.toContain('28.07121');
      expect(message).not.toContain('device-1');
      expect(message).not.toContain('not-a-tile');
    }
  });

  it('FR-TRU-03 the expiry query follows LastEvaluatedKey and keeps home and cluster id', async () => {
    const marker = { exp: 'EXP#202601010001', expSk: `${HOME}#${ID}` };
    const hits = await eachExpiryPage((startKey) => {
      if (startKey === undefined) {
        return Promise.resolve({
          items: [{ PK: `TILE#${HOME}`, SK: `CL#${ID}`, lat: 1 }],
          lastKey: marker,
        });
      }
      expect(startKey).toBe(marker);
      return Promise.resolve({
        items: [{ PK: 'TILE#tdbmz', SK: 'CL#C-01JFX7Q8M3K2W9V4T6R1Y5Z0AC' }],
      });
    });
    expect(hits).toEqual([
      { home: HOME, id: ID },
      { home: 'tdbmz', id: 'C-01JFX7Q8M3K2W9V4T6R1Y5Z0AC' },
    ]);
  });
});
