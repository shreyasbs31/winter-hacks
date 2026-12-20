import { Event, HzPayload, TileState } from '@kohra/core/contracts';
import ngeohash from 'ngeohash';
import { describe, expect, it } from 'vitest';
import { DEFAULT_PLACE } from './run';
import { CYCLE_LENGTH, fakeStep, ulid } from './scenario';

describe('fake-hazards', () => {
  const opts = { ...DEFAULT_PLACE, stage: 'local' };
  const hz = ulid(1766030400123, () => 0.5);

  it('FR-DET-08 every step is a valid hz payload with flags.sim and a valid tile state', () => {
    const steps = Array.from({ length: CYCLE_LENGTH }, (_, i) =>
      fakeStep(opts, hz, i, i + 1, 1766030400123 + i, 1766030400123),
    );
    expect(steps.map((s) => s.label)).toEqual([
      'HARD_BRAKE (AMBER)',
      'STOPPED (RED)',
      'CRASH (RED_PLUS)',
      'RESUMED (cluster cleared)',
    ]);
    for (const step of steps) {
      expect(step.gh5).toBe(ngeohash.encode(DEFAULT_PLACE.lat, DEFAULT_PLACE.lon, 5));
      expect(HzPayload.parse(step.hz)).toMatchObject({ sts: 1766030400123 + steps.indexOf(step) });
      const { sts: _sts, ...event } = step.hz;
      void _sts;
      expect(Event.parse(event).flags.sim).toBe(true);
      TileState.parse(step.state);
    }
    expect(steps[3]?.state.clusters).toEqual([]);
    expect(steps[3]?.state.cleared).toEqual([`C-${hz}`]);
    expect(DEFAULT_PLACE.road.cls).toBe('trunk');
    expect(steps[1]?.hz).toMatchObject({ road: { cls: 'trunk' } });
  });

  it('FR-DET-08 ulid gives 26 Crockford characters, time first', () => {
    expect(hz).toMatch(/^[0-9A-HJKMNP-TV-Z]{26}$/);
    expect(ulid(0, () => 0)).toBe('0'.repeat(26));
  });
});
