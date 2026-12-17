import { leadingIds, type Requirement } from './requirements';
import type { TestTitle } from './tests';

export interface Report {
  /** Titles that do not start with a requirement ID (AGENTS.md: test names start with it). */
  readonly malformed: TestTitle[];
  /** Titles naming an ID the PRD does not define. */
  readonly unknown: { test: TestTitle; id: string }[];
  readonly untestedP0: string[];
  readonly untestedP1: string[];
  readonly tested: number;
}

export function buildReport(requirements: Map<string, Requirement>, titles: TestTitle[]): Report {
  const malformed: TestTitle[] = [];
  const unknown: { test: TestTitle; id: string }[] = [];
  const covered = new Set<string>();
  for (const t of titles) {
    const ids = t.title === null ? [] : leadingIds(t.title);
    if (ids.length === 0) malformed.push(t);
    for (const id of ids) {
      if (requirements.has(id)) covered.add(id);
      else unknown.push({ test: t, id });
    }
  }
  const untested = (tier: string): string[] =>
    [...requirements.values()]
      .filter((r) => r.hasCriterion && r.tier === tier && !covered.has(r.id))
      .map((r) => r.id);
  return {
    malformed,
    unknown,
    untestedP0: untested('P0'),
    untestedP1: untested('P1'),
    tested: [...requirements.values()].filter((r) => r.hasCriterion && covered.has(r.id)).length,
  };
}

/** CI fails on malformed or unknown titles always, and on untested P0 criteria from Gate 4 (BP 4 S-01). */
export function failures(report: Report, enforceP0: boolean): number {
  return (
    report.malformed.length + report.unknown.length + (enforceP0 ? report.untestedP0.length : 0)
  );
}

export function formatReport(report: Report, enforceP0: boolean): string {
  const lines = [
    `Acceptance criteria with a test: ${report.tested}`,
    `Untested P0 criteria (${report.untestedP0.length})${enforceP0 ? ' [enforced]' : ' [reported only until Gate 4]'}:`,
    ...report.untestedP0.map((id) => `  ${id}`),
    `Untested P1 criteria: ${report.untestedP1.length}`,
  ];
  if (report.malformed.length > 0) {
    lines.push('Test titles that do not start with a requirement ID:');
    for (const t of report.malformed)
      lines.push(`  ${t.file}:${t.line} ${t.title ?? '<non-literal title>'}`);
  }
  if (report.unknown.length > 0) {
    lines.push('Test titles naming an ID the PRD does not define:');
    for (const { test, id } of report.unknown) lines.push(`  ${test.file}:${test.line} ${id}`);
  }
  return lines.join('\n');
}
