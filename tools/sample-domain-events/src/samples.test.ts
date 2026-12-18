import { DOMAIN_EVENT_NAMES, HazardDomainEvent } from '@kohra/core/contracts';
import { describe, expect, it } from 'vitest';
import { buildSamples, toLambdaEvents, toPutEvents } from './samples';

describe('sample-domain-events', () => {
  const samples = buildSamples(1766030400123);

  it('FR-SOS-06 covers every TD 10.6 domain event and each parses as the Lambda receives it', () => {
    expect(new Set(samples.map((s) => s.name))).toEqual(new Set(DOMAIN_EVENT_NAMES));
    for (const event of toLambdaEvents(samples)) HazardDomainEvent.parse(event);
  });

  it('FR-SOS-06 put-events entries target the stage bus with source kohra.hazard', () => {
    const entries = toPutEvents('sbx-muhir', samples);
    expect(entries.length).toBeLessThanOrEqual(10);
    for (const entry of entries) {
      expect(entry).toMatchObject({ Source: 'kohra.hazard', EventBusName: 'kohra-bus-sbx-muhir' });
      expect(entry.Detail).not.toMatch(/"did"/);
    }
  });
});
