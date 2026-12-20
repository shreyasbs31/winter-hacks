import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { RoadTile, config } from '@kohra/core/contracts';
import { createRoadIndex, decodePolyline6 } from '@kohra/core/match';
import { describe, expect, it } from 'vitest';

describe('team marker snap', () => {
  it('FR-CON-04 snaps a click near a Pune tile road with core match', () => {
    const raw: unknown = JSON.parse(
      readFileSync(
        fileURLToPath(new URL('../../../data/tiles/v1/tek3y.json', import.meta.url)),
        'utf8',
      ),
    );
    const tile = RoadTile.parse(raw);
    const way = tile.ways[0];
    expect(way).toBeDefined();
    if (!way) return;
    const points = decodePolyline6(way.g);
    const mid = points[Math.floor(points.length / 2)];
    expect(mid).toBeDefined();
    if (!mid) return;
    const index = createRoadIndex([tile]);
    const snaps = index.snapPoint(mid, config.match.radiusM * config.match.radiusAccFactor * 4);
    expect(snaps.length).toBeGreaterThan(0);
    expect(snaps[0]?.allowedDirs.length).toBeGreaterThan(0);
  });
});
