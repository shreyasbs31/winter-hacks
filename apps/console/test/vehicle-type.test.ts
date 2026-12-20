import { describe, expect, it } from 'vitest';
import { clusterVehicleTypeText } from '../src/model/vehicle-type';
import { encodeGh5 } from '../src/adapters/geohash';

describe('console vehicle type', () => {
  it('FR-PRF-03 console shows the vehicle type from beacon profiles', () => {
    const profByHz = new Map([
      ['01JFX7Q8M3K2W9V4T6R1Y5Z0AB', 'HEAVY'] as const,
      ['01JFX7R2B6N1D8F3H5K7M9P0QS', 'CAR'] as const,
    ]);
    expect(clusterVehicleTypeText({ hzs: ['01JFX7Q8M3K2W9V4T6R1Y5Z0AB'] }, profByHz)).toBe('Heavy');
    expect(
      clusterVehicleTypeText(
        { hzs: ['01JFX7Q8M3K2W9V4T6R1Y5Z0AB', '01JFX7R2B6N1D8F3H5K7M9P0QS'] },
        profByHz,
      ),
    ).toBe('Car, Heavy');
    expect(clusterVehicleTypeText({ hzs: ['01JFX7Q8M3K2W9V4T6R1Y5Z0ZZ'] }, profByHz)).toBe(
      'Unknown',
    );
  });

  it('FR-CTX-01 console geohash-5 matches the tile builder on a cell split line', () => {
    expect(encodeGh5(28.125, 77.16796875)).toBe('tsyzg');
  });
});
