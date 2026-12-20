import { describe, expect, it } from 'vitest';
import { encodeGh5, neighbors9 } from '../src/geo';

describe('simulator tiles', () => {
  it('FR-SIM-03 a virtual device loads the current gh5 and its 8 neighbours', () => {
    const gh5 = encodeGh5(28.07121, 77.03452);
    const cells = neighbors9(gh5);
    expect(cells).toHaveLength(9);
    expect(cells[0]).toBe(gh5);
    expect(new Set(cells).size).toBe(9);
  });
});
