import type { Event } from '@kohra/core/contracts';
import type { NomapFix, ReplayResult } from './replay';

export interface ListedEvent {
  readonly type: Event['type'];
  readonly t: number;
  readonly gh5: Event['gh5'];
  readonly pos: Event['pos'];
  readonly road: Event['road'];
  readonly flags: Event['flags'];
}

export function listEvent(event: Event): ListedEvent {
  return {
    type: event.type,
    t: event.t,
    gh5: event.gh5,
    pos: event.pos,
    road: event.road,
    flags: event.flags,
  };
}

function formatCounts(counts: Readonly<Record<string, number>>): string {
  const keys = Object.keys(counts).sort();
  if (keys.length === 0) return '(none)';
  return keys.map((key) => `${key}=${counts[key] ?? 0}`).join(' ');
}

function formatNomap(fix: NomapFix): string {
  return `nomap t=${fix.tMs} gh5=${fix.gh5} lat=${fix.lat} lon=${fix.lon}`;
}

export function formatTraceReport(fileName: string, result: ReplayResult): string {
  const lines: string[] = [`=== ${fileName} ===`];
  for (const fix of result.nomap) {
    lines.push(formatNomap(fix));
  }
  for (const event of result.events) {
    lines.push(JSON.stringify(listEvent(event)));
  }
  lines.push(`summary: ${formatCounts(result.counts)}`);
  lines.push(`STOPPED or HARD_BRAKE: ${result.hadStoppedOrHardBrake ? 'yes' : 'no'}`);
  return lines.join('\n');
}

export function formatOverallSummary(
  fileCount: number,
  events: readonly Event[],
  nomapCount: number,
): string {
  const counts: Record<string, number> = {};
  for (const event of events) {
    counts[event.type] = (counts[event.type] ?? 0) + 1;
  }
  const hadStoppedOrHardBrake = events.some(
    (event) => event.type === 'STOPPED' || event.type === 'HARD_BRAKE',
  );
  return [
    '=== overall ===',
    `files: ${fileCount}`,
    `nomap fixes: ${nomapCount}`,
    `summary: ${formatCounts(counts)}`,
    `STOPPED or HARD_BRAKE: ${hadStoppedOrHardBrake ? 'yes' : 'no'}`,
  ].join('\n');
}
