import { ResponderEvent, config } from '@kohra/core/contracts';
import { describe, expect, it } from 'vitest';
import { buildTeamOff, buildTeamOn, teamUntilMs } from '../src/model/team';

const road = {
  way: 123456789,
  dir: 1 as const,
  cls: 'motorway' as const,
  layer: 0,
  s: 1534.2,
  name: 'Delhi-Mumbai Expressway',
};

describe('emergency team marker', () => {
  it('FR-CON-04 TEAM_ON until is now plus teamDefaultMin and matches ResponderEvent', () => {
    const nowMs = 1_766_030_400_123;
    const event = buildTeamOn({
      nowMs,
      pos: { lat: 28.07121, lon: 77.03452 },
      road,
      id: '01JFX7Q8M3K2W9V4T6R1Y5Z0AB',
    });
    expect(ResponderEvent.parse(event)).toEqual(event);
    expect(event.type).toBe('TEAM_ON');
    expect(event.home).toBe(event.gh5);
    expect(event.until).toBe(teamUntilMs(nowMs));
    expect(event.until).toBe(nowMs + config.ttl.teamDefaultMin * 60_000);
    expect(event).not.toHaveProperty('did');
    expect(event.pos).toEqual({ lat: 28.07121, lon: 77.03452 });
  });

  it('FR-CON-04 TEAM_OFF clears until and keeps the marker id', () => {
    const on = buildTeamOn({
      nowMs: 1_766_030_400_123,
      pos: { lat: 28.07121, lon: 77.03452 },
      road,
      id: '01JFX7Q8M3K2W9V4T6R1Y5Z0AB',
    });
    const off = buildTeamOff({
      nowMs: 1_766_030_500_000,
      id: on.id,
      pos: on.pos,
      road: on.road,
      gh5: on.gh5,
    });
    expect(off.type).toBe('TEAM_OFF');
    expect(off.id).toBe(on.id);
    expect(off.until).toBeNull();
    expect(ResponderEvent.parse(off).type).toBe('TEAM_OFF');
  });
});
