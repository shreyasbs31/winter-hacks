import { describe, expect, it } from 'vitest';
import { buildReport, failures } from './report';
import { leadingIds, parseRequirements } from './requirements';
import { findTestTitles } from './tests';

const PRD = [
  '| ID | Requirement | Tier | Acceptance criterion |',
  '| --- | --- | --- | --- |',
  '| FR-RLY-06 | Path test | P0 | Opposite carriageway stays silent. |',
  '| FR-RLY-09 | Two-way roads | P0 | Only same-direction followers alert. |',
  '| FR-SPD-07 | Fog outlook | P1 | Banner text matches. |',
  '| NFR-07 | Security | TLS 1.2 or later everywhere. |',
  '| EC-12 | Two-way undivided road | Heading sets direction. | FR-RLY-09 | P0 |',
].join('\n');

const SOURCE = `
describe('relevance', () => {
  it('FR-RLY-06 opposite carriageway stays silent', () => {});
  it.each([1, 2])('FR-RLY-06, EC-12 case %i', () => {});
  test.skip('NFR-07 tls', () => {});
  it(\`FR-XYZ-99 \${'unknown'}\`, () => {});
  it('works without an id', () => {});
  it(title, () => {});
  const fixture = "it('not a real test', () => {})";
});
`;

describe('traceability', () => {
  it('NFR-11 reads FR, NFR and EC rows and marks FR rows with a tier as acceptance criteria', () => {
    const reqs = parseRequirements(PRD);
    expect([...reqs.keys()]).toEqual(['FR-RLY-06', 'FR-RLY-09', 'FR-SPD-07', 'NFR-07', 'EC-12']);
    expect(reqs.get('FR-RLY-06')).toEqual({ id: 'FR-RLY-06', tier: 'P0', hasCriterion: true });
    expect(reqs.get('NFR-07')?.hasCriterion).toBe(false);
    expect(reqs.get('EC-12')).toMatchObject({ tier: 'P0', hasCriterion: false });
  });

  it('NFR-11 a title may start with several requirement IDs', () => {
    expect(leadingIds('FR-RLY-06, FR-RLY-09 two-way')).toEqual(['FR-RLY-06', 'FR-RLY-09']);
    expect(leadingIds('NFR-07 EC-12 both')).toEqual(['NFR-07', 'EC-12']);
    expect(leadingIds('opposite FR-RLY-06')).toEqual([]);
  });

  it('NFR-11 finds it, test, skip and each titles but not strings that look like tests', () => {
    const titles = findTestTitles('x.test.ts', SOURCE).map((t) => t.title);
    expect(titles).toEqual([
      'FR-RLY-06 opposite carriageway stays silent',
      'FR-RLY-06, EC-12 case %i',
      'NFR-07 tls',
      'FR-XYZ-99 ',
      'works without an id',
      null,
    ]);
  });

  it('NFR-11 reports malformed and unknown titles and untested P0 criteria', () => {
    const report = buildReport(parseRequirements(PRD), findTestTitles('x.test.ts', SOURCE));
    expect(report.malformed.map((t) => t.title)).toEqual(['works without an id', null]);
    expect(report.unknown.map((u) => u.id)).toEqual(['FR-XYZ-99']);
    expect(report.untestedP0).toEqual(['FR-RLY-09']);
    expect(report.untestedP1).toEqual(['FR-SPD-07']);
    expect(report.tested).toBe(1);
  });

  it('NFR-11 untested P0 criteria fail CI only when enforced (from Gate 4)', () => {
    const reqs = parseRequirements(PRD);
    const clean = findTestTitles('x.test.ts', "it('FR-RLY-06 ok', () => {});");
    const report = buildReport(reqs, clean);
    expect(failures(report, false)).toBe(0);
    expect(failures(report, true)).toBe(1);
  });
});
