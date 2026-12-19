import { describe, expect, it } from 'vitest';
import { roadSpeedsView } from '../src/screens/road-speeds';

describe('road speeds on the Drive screen', () => {
  it('FR-SPD-03 safe speed above 80 km/h is hidden (Q15)', () => {
    expect(roadSpeedsView(330, null)).toEqual({ limitKmh: null, safeKmh: null });
  });

  it('FR-SPD-03 safe speed in fog shows beneath the current speed', () => {
    expect(roadSpeedsView(40, null)).toEqual({ limitKmh: null, safeKmh: 40 });
  });

  it('FR-SPD-02 the mapped road limit shows, and a safe speed equal to it is not repeated', () => {
    expect(roadSpeedsView(60, 60)).toEqual({ limitKmh: 60, safeKmh: null });
    expect(roadSpeedsView(30, 60)).toEqual({ limitKmh: 60, safeKmh: 30 });
    expect(roadSpeedsView(100, 100)).toEqual({ limitKmh: 100, safeKmh: null });
  });
});
